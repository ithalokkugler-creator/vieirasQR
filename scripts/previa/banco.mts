import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { MIGRATIONS_DIR, SEED_PATH, SHIM_PATH } from "./config.mts";

/**
 * Banco da prévia: Postgres de verdade (PGlite) com TODAS as migrações, RLS, gatilhos e a semente.
 *
 * - Com `dir`, o banco é guardado em disco (e sobrevive entre uma execução e outra); sem `dir`, fica
 *   só na memória (usado nos testes).
 * - O que o Supabase gerenciaria (papéis, schemas auth e realtime, auth.uid()...) vem do mesmo
 *   `supabase/tests/shim.sql` que os testes de banco já usam.
 * - A parte da prévia (marcadores de "já apliquei") fica no schema `previa`, que nenhum papel da
 *   API enxerga.
 * - Todas as operações passam por UMA fila: o PGlite tem uma conexão só, e "restaurar" troca o banco
 *   inteiro sem pegar ninguém no meio de uma consulta.
 */

export type Ator =
  | { papel: "postgres" }
  | { papel: "anon" }
  | { papel: "service_role" }
  | { papel: "authenticated"; claims: Record<string, unknown> };

/** O pedaço da transação que os módulos usam. */
export type Consulta = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
};

export type OpcoesBanco = {
  /** Pasta do banco em disco. Sem ela, memória. */
  dir?: string;
  /** Mensagens de andamento ("aplicando migração..."). */
  aviso?: (texto: string) => void;
};

export function arquivosDeMigracao(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => path.join(MIGRATIONS_DIR, f));
}

export class BancoPrevia {
  private pg!: PGlite;
  private fila: Promise<unknown> = Promise.resolve();
  /**
   * Chamado depois de cada transação confirmada de quem NÃO é o administrador (REST, rpc, login).
   * É o gancho do tempo real: o gatilho do banco grava o aviso em realtime.messages e o servidor
   * o repassa na hora. As leituras do próprio gancho usam o administrador, então não se repete.
   */
  aoEscrever: (() => void) | undefined;

  private constructor(private readonly opcoes: OpcoesBanco) {}

  static async abrir(opcoes: OpcoesBanco = {}): Promise<BancoPrevia> {
    const banco = new BancoPrevia(opcoes);
    await banco.iniciar();
    return banco;
  }

  private avisar(texto: string) {
    this.opcoes.aviso?.(texto);
  }

  private async abrirPg(): Promise<PGlite> {
    const extensions = { pgcrypto };
    const pg = this.opcoes.dir
      ? new PGlite(this.opcoes.dir, { extensions })
      : new PGlite({ extensions });
    await pg.waitReady;
    return pg;
  }

  private async iniciar() {
    this.pg = await this.abrirPg();
    const existe = await this.pg.query<{ ok: boolean }>(
      "select to_regclass('previa.estado') is not null as ok",
    );
    const pronto =
      existe.rows[0].ok &&
      (await this.pg.query("select 1 from previa.estado where chave = 'pronto'")).rows.length > 0;
    if (!pronto) {
      // Banco novo, ou um que ficou pela metade (a execução anterior foi interrompida): refaz do zero.
      const tabelas = await this.pg.query<{ n: number }>(
        "select count(*)::int as n from pg_class c join pg_namespace s on s.oid = c.relnamespace " +
          "where c.relkind = 'r' and s.nspname in ('public', 'auth', 'previa')",
      );
      if (tabelas.rows[0].n > 0) {
        this.avisar("O banco da prévia estava incompleto. Recriando do zero...");
        await this.recriarVazio();
      }
      await this.aplicarTudo();
    } else {
      await this.aplicarMigracoesNovas();
    }
  }

  private async recriarVazio() {
    await this.pg.close();
    if (this.opcoes.dir) rmSync(this.opcoes.dir, { recursive: true, force: true });
    this.pg = await this.abrirPg();
  }

  private async aplicarTudo() {
    const pg = this.pg;
    this.avisar("Criando o banco da prévia (leva alguns segundos)...");
    await pg.exec(readFileSync(SHIM_PATH, "utf8"));
    await pg.exec(`
      create schema previa;
      create table previa.migracoes (nome text primary key, aplicada_em timestamptz not null default now());
      create table previa.estado (chave text primary key, valor text not null default '');
    `);
    await this.aplicarMigracoesNovas();
    this.avisar("Carregando a semente (cardápio, mesas e contas de teste)...");
    try {
      await pg.exec(readFileSync(SEED_PATH, "utf8"));
    } catch (error) {
      throw new Error(`Falha ao aplicar seed.sql: ${(error as Error).message}`, { cause: error });
    }
    await pg.exec("insert into previa.estado (chave) values ('pronto')");
  }

  private async aplicarMigracoesNovas() {
    const feitas = new Set(
      (await this.pg.query<{ nome: string }>("select nome from previa.migracoes")).rows.map(
        (r) => r.nome,
      ),
    );
    for (const arquivo of arquivosDeMigracao()) {
      const nome = path.basename(arquivo);
      if (feitas.has(nome)) continue;
      this.avisar(`Aplicando ${nome}`);
      try {
        await this.pg.exec(readFileSync(arquivo, "utf8"));
      } catch (error) {
        throw new Error(`Falha ao aplicar ${nome}: ${(error as Error).message}`, { cause: error });
      }
      await this.pg.query("insert into previa.migracoes (nome) values ($1)", [nome]);
    }
  }

  /** Enfileira `tarefa`: uma por vez, na ordem em que chegam. */
  private enfileirar<T>(tarefa: () => Promise<T>): Promise<T> {
    const execucao = this.fila.then(tarefa);
    this.fila = execucao.catch(() => undefined);
    return execucao;
  }

  /**
   * Roda `fn` numa transação como `ator`: troca o papel do Postgres e põe os claims do JWT onde o
   * PostgREST os poria (`request.jwt.claims`), então GRANTs e RLS valem como no Supabase.
   * Se `fn` lançar, a transação é desfeita.
   */
  comoAtor<T>(ator: Ator, fn: (consulta: Consulta) => Promise<T>): Promise<T> {
    return this.enfileirar(async () => {
      const resultado = await this.pg.transaction(async (tx) => {
        if (ator.papel !== "postgres") {
          // `papel` vem de uma lista fechada (o tipo), nunca de texto da requisição.
          await tx.exec(`set local role ${ator.papel}`);
          const claims = ator.papel === "authenticated" ? ator.claims : { role: ator.papel };
          await tx.query("select set_config('request.jwt.claims', $1, true)", [
            JSON.stringify(claims),
          ]);
        }
        return fn(tx as unknown as Consulta);
      });
      if (ator.papel !== "postgres") this.aoEscrever?.();
      return resultado;
    });
  }

  /** Atalho: como administrador do banco (sem RLS). */
  admin<T>(fn: (consulta: Consulta) => Promise<T>): Promise<T> {
    return this.comoAtor({ papel: "postgres" }, fn);
  }

  /** Apaga o banco e recria pelas migrações e pela semente. */
  restaurar(): Promise<void> {
    return this.enfileirar(async () => {
      this.avisar("Restaurando os dados da prévia...");
      await this.recriarVazio();
      await this.aplicarTudo();
    });
  }

  fechar(): Promise<void> {
    return this.enfileirar(async () => {
      await this.pg.close();
    });
  }

  get emDisco(): boolean {
    return Boolean(this.opcoes.dir) && existsSync(this.opcoes.dir!);
  }
}
