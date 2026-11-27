import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

/**
 * Banco de teste sem Docker: Postgres embutido (PGlite) + shim do Supabase + migrações + seed.
 * Veja supabase/tests/shim.sql para o que é imitado, e o README para as limitações.
 */

export const SUPABASE_DIR = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
export const SHIM_PATH = path.join(SUPABASE_DIR, "tests", "shim.sql");
export const MIGRATIONS_DIR = path.join(SUPABASE_DIR, "migrations");
export const SEED_PATH = path.join(SUPABASE_DIR, "seed.sql");

/** Migrações em ordem (o nome começa com o timestamp, então a ordem alfabética é a ordem de aplicação). */
export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => path.join(MIGRATIONS_DIR, f));
}

export type DbError = Error & { code?: string; detail?: string; constraint?: string };

/** Quem faz a consulta, como o PostgREST faria: troca de papel + claims do JWT. */
export type Actor =
  | { role: "postgres" }
  | { role: "anon" }
  | { role: "service_role" }
  | { role: "authenticated"; userId: string };

export type Session = {
  /** Executa e devolve as linhas. */
  rows<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Executa e devolve a primeira linha (ou undefined). */
  first<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Executa sem devolver nada (várias instruções permitidas quando sem parâmetros). */
  exec(sql: string): Promise<void>;
  /** Espera que a instrução falhe; devolve o erro do Postgres e desfaz só essa instrução. */
  fails(sql: string, params?: unknown[]): Promise<DbError>;
  /** Quantas linhas a instrução afetou (UPDATE/DELETE/INSERT). */
  affected(sql: string, params?: unknown[]): Promise<number>;
};

export type TestDb = {
  pg: PGlite;
  /** Como o superusuário (migrações, seed, preparação dos testes). Confirma (commit) o que faz. */
  admin: Session;
  /**
   * Roda `fn` como `actor`, dentro de uma transação que SEMPRE é desfeita no fim: um teste nunca
   * contamina o seguinte. Quem quer gravar de verdade usa `admin`.
   */
  as<T>(actor: Actor, fn: (s: Session) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

function makeSession(pg: Pick<PGlite, "query" | "exec">): Session {
  let savepoint = 0;
  const rows = async <T>(sql: string, params?: unknown[]) =>
    (await pg.query<T>(sql, params)).rows as T[];

  return {
    rows,
    first: async <T>(sql: string, params?: unknown[]) => (await rows<T>(sql, params))[0],
    exec: async (sql) => {
      await pg.exec(sql);
    },
    affected: async (sql, params) => (await pg.query(sql, params)).affectedRows ?? 0,
    fails: async (sql, params) => {
      const name = `sp_${savepoint++}`;
      await pg.exec(`savepoint ${name}`);
      try {
        await pg.query(sql, params);
      } catch (error) {
        await pg.exec(`rollback to savepoint ${name}`);
        return error as DbError;
      }
      await pg.exec(`rollback to savepoint ${name}`);
      throw new Error(`A instrução deveria falhar, mas passou: ${sql}`);
    },
  };
}

export async function createDb(options: { seed?: boolean } = {}): Promise<TestDb> {
  const { seed = true } = options;
  const pg = new PGlite({ extensions: { pgcrypto } });
  await pg.waitReady;

  await pg.exec(readFileSync(SHIM_PATH, "utf8"));
  for (const file of migrationFiles()) {
    try {
      await pg.exec(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`Falha ao aplicar ${path.basename(file)}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
  if (seed) {
    try {
      await pg.exec(readFileSync(SEED_PATH, "utf8"));
    } catch (error) {
      throw new Error(`Falha ao aplicar seed.sql: ${(error as Error).message}`, { cause: error });
    }
  }

  const admin = makeSession(pg);

  async function as<T>(actor: Actor, fn: (s: Session) => Promise<T>): Promise<T> {
    await pg.exec("begin");
    try {
      if (actor.role !== "postgres") {
        await pg.exec(`set local role ${actor.role}`);
        const claims =
          actor.role === "authenticated"
            ? { sub: actor.userId, role: "authenticated" }
            : { role: actor.role };
        await pg.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claims),
        ]);
      }
      return await fn(makeSession(pg));
    } finally {
      await pg.exec("rollback");
    }
  }

  return { pg, admin, as, close: () => pg.close() };
}
