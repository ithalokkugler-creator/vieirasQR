import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Ator, BancoPrevia } from "./banco.mts";

/**
 * O Storage simulado da prévia (/storage/v1): o que a gestão de fotos usa do Supabase Storage.
 *
 * O QUE FAZ (e como o Supabase de verdade faz)
 *   POST|PUT /object/<balde>/<caminho>        envia (multipart do navegador ou corpo cru). Como no Storage de
 *                                             verdade, a linha de `storage.objects` é gravada COMO O USUÁRIO
 *                                             (papel authenticated + JWT), então as POLICIES do banco decidem
 *                                             quem pode (403 se negarem, igual ao real). O balde confere o tipo
 *                                             (allowed_mime_types) e o tamanho (file_size_limit). Sem upsert,
 *                                             caminho repetido dá 409.
 *   GET|HEAD /object/public/<balde>/<caminho> leitura pública (só balde público), com content-type,
 *                                             cache-control e ETag do envio; If-None-Match devolve 304.
 *   GET /object/authenticated/<balde>/...  e  GET /object/<balde>/...   leitura com a sessão (policy de SELECT).
 *   DELETE /object/<balde>   {prefixes}       apaga pelos caminhos, só os que a policy de DELETE deixa.
 *   POST /object/list/<balde> {prefix,...}    lista uma pasta (policy de SELECT).
 *   GET /bucket e /bucket/<id>                só leitura dos baldes (chave secret).
 *
 * ONDE FICAM OS BYTES: em disco, em <pasta da prévia>/storage/<id do objeto> (sem usar o caminho do
 * usuário como nome de arquivo: nada de ../), ou na memória quando a pasta não é informada (testes).
 * "Restaurar dados" da página de controle apaga os arquivos junto com o banco.
 *
 * O QUE NÃO FAZ: URLs assinadas, upload retomável (TUS), S3, transformação de imagem, mover/copiar,
 * criação de baldes pela API (baldes vêm das migrações). Pedir isso devolve 501 em português.
 */

const LIMITE_GLOBAL = 50 * 1024 * 1024; // storage.file_size_limit do supabase/config.toml (50MiB)
const CACHE_PADRAO = "max-age=3600";

/** `status` é o código que vai no CORPO (statusCode); o HTTP é sempre 400, como no Storage de verdade. */
type ErroStorage = { status: number; erro: string; mensagem: string };

/** O campo "code" do corpo de erro do Storage de verdade. */
const CODIGOS: Record<number, string> = {
  400: "InvalidRequest",
  403: "AccessDenied",
  404: "NoSuchKey",
  409: "KeyAlreadyExists",
  413: "EntityTooLarge",
  415: "InvalidMimeType",
};

export type OpcoesArmazenamento = {
  banco: BancoPrevia;
  /** Pasta dos arquivos. Sem ela, na memória. */
  dir?: string;
  log?: (linha: string) => void;
};

type LinhaBalde = {
  id: string;
  public: boolean;
  file_size_limit: string | number | null;
  allowed_mime_types: string[] | null;
};

type Metadados = {
  eTag: string;
  size: number;
  mimetype: string;
  cacheControl: string;
  lastModified: string;
  contentLength: number;
  httpStatusCode: number;
};

export class ArmazenamentoSimulado {
  private readonly memoria = new Map<string, Buffer>();
  private readonly banco: BancoPrevia;
  private readonly dir: string | undefined;
  private readonly log: (linha: string) => void;

  constructor(opcoes: OpcoesArmazenamento) {
    this.banco = opcoes.banco;
    this.dir = opcoes.dir ? path.join(opcoes.dir, "storage") : undefined;
    this.log = opcoes.log ?? (() => undefined);
  }

  // ---- bytes ---------------------------------------------------------------------------------

  private gravar(id: string, bytes: Buffer) {
    if (this.dir) {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(path.join(this.dir, id), bytes);
    } else this.memoria.set(id, bytes);
  }

  private ler(id: string): Buffer | null {
    if (!this.dir) return this.memoria.get(id) ?? null;
    try {
      return readFileSync(path.join(this.dir, id));
    } catch {
      return null;
    }
  }

  private apagar(id: string) {
    if (this.dir) rmSync(path.join(this.dir, id), { force: true });
    else this.memoria.delete(id);
  }

  /** Apaga todos os arquivos (usado por "Restaurar dados": o banco volta ao seed, sem objetos). */
  limpar() {
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
    this.memoria.clear();
  }

  // ---- roteamento ----------------------------------------------------------------------------

  /** A rota é de leitura pública (não exige chave nem sessão, como no Storage de verdade)? */
  ehLeituraPublica(url: URL, metodo: string): boolean {
    return (
      (metodo === "GET" || metodo === "HEAD") &&
      url.pathname.startsWith("/storage/v1/object/public/")
    );
  }

  /**
   * Trata uma requisição /storage/v1/... `corpo` já vem lido (até o limite do servidor). `ator` é
   * quem chama (resolvido pelo servidor); nas leituras públicas pode ser anônimo.
   */
  async tratar(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    ator: Ator,
    lerCorpo: () => Promise<Buffer>,
  ): Promise<void> {
    const metodo = req.method ?? "GET";
    try {
      const resto = url.pathname.slice("/storage/v1".length).replace(/\/+$/, "");

      if (resto === "/bucket" && metodo === "GET") return await this.listarBaldes(res, ator);
      const balde = /^\/bucket\/([^/]+)$/.exec(resto);
      if (balde && metodo === "GET")
        return await this.umBalde(res, ator, decodeURIComponent(balde[1]));

      if (resto.startsWith("/object/")) {
        const objeto = resto.slice("/object".length); // começa com "/"
        if ((metodo === "GET" || metodo === "HEAD") && objeto.startsWith("/public/")) {
          return await this.lerObjeto(
            req,
            res,
            { tipo: "publico", ator },
            objeto.slice("/public/".length),
          );
        }
        if ((metodo === "GET" || metodo === "HEAD") && objeto.startsWith("/authenticated/")) {
          return await this.lerObjeto(
            req,
            res,
            { tipo: "sessao", ator },
            objeto.slice("/authenticated/".length),
          );
        }
        if (metodo === "POST" && objeto.startsWith("/list/")) {
          return await this.listar(
            req,
            res,
            ator,
            decodeURIComponent(objeto.slice("/list/".length)),
            await lerCorpo(),
          );
        }
        if (metodo === "DELETE") {
          return await this.remover(
            res,
            ator,
            decodeURIComponent(objeto.slice(1)),
            await lerCorpo(),
          );
        }
        if (
          (metodo === "POST" || metodo === "PUT") &&
          !/^\/(sign|upload|move|copy|info)\b/.test(objeto)
        ) {
          return await this.enviar(
            req,
            res,
            ator,
            objeto.slice(1),
            metodo === "PUT",
            await lerCorpo(),
          );
        }
        if ((metodo === "GET" || metodo === "HEAD") && !/^\/(sign|info|list)\b/.test(objeto)) {
          return await this.lerObjeto(req, res, { tipo: "sessao", ator }, objeto.slice(1));
        }
      }
      return responder(res, 501, {
        statusCode: "501",
        error: "not_implemented",
        message: `A prévia local não implementa ${metodo} /storage/v1${resto}. Veja a seção "Rodar sem Docker" do README.`,
      });
    } catch (e) {
      if (e instanceof ErroDeStorage) return responderErro(res, e.dados);
      this.log(`[storage] ${metodo} ${url.pathname}: ${(e as Error).stack ?? e}`);
      return responderErro(res, {
        status: 500,
        erro: "Internal",
        mensagem: "Erro interno do storage da prévia",
      });
    }
  }

  // ---- baldes --------------------------------------------------------------------------------

  /**
   * O balde é lido SEMPRE como administrador, fora da transação de quem chama: o Storage de verdade
   * lê storage.buckets com a própria conexão (a RLS da tabela não decide nada aqui; as policies que
   * valem para o usuário são as de storage.objects).
   */
  private async acharBalde(id: string): Promise<LinhaBalde> {
    const { rows } = await this.banco.admin((q) =>
      q.query<LinhaBalde>(
        "select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = $1",
        [id],
      ),
    );
    if (!rows[0]) throw new ErroDeStorage(404, "Bucket not found", "Bucket not found");
    return rows[0];
  }

  private async listarBaldes(res: ServerResponse, ator: Ator) {
    if (ator.papel !== "service_role") {
      throw new ErroDeStorage(403, "Unauthorized", "new row violates row-level security policy");
    }
    const { rows } = await this.banco.admin((q) =>
      q.query(
        "select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by id",
      ),
    );
    responder(res, 200, rows);
  }

  private async umBalde(res: ServerResponse, ator: Ator, id: string) {
    if (ator.papel !== "service_role") {
      throw new ErroDeStorage(403, "Unauthorized", "new row violates row-level security policy");
    }
    responder(res, 200, await this.acharBalde(id));
  }

  // ---- enviar --------------------------------------------------------------------------------

  private async enviar(
    req: IncomingMessage,
    res: ServerResponse,
    ator: Ator,
    alvo: string,
    atualizar: boolean,
    corpo: Buffer,
  ) {
    const { balde, nome } = separarCaminho(alvo);
    const upsert = atualizar || cabecalho(req, "x-upsert") === "true";

    // arquivo, tipo e cache-control: multipart do navegador (FormData) ou corpo cru
    let bytes: Buffer;
    let mimetype: string;
    let cache = CACHE_PADRAO;
    const tipoDoCorpo = cabecalho(req, "content-type") ?? "";
    if (/^multipart\/form-data/i.test(tipoDoCorpo)) {
      let form: FormData;
      try {
        form = await new Response(new Uint8Array(corpo), {
          headers: { "content-type": tipoDoCorpo },
        }).formData();
      } catch {
        throw new ErroDeStorage(400, "invalid_request", "Corpo multipart inválido");
      }
      const arquivo = [...form.values()].find((v): v is File => typeof v !== "string");
      if (!arquivo) throw new ErroDeStorage(400, "invalid_request", "Nenhum arquivo no envio");
      bytes = Buffer.from(await arquivo.arrayBuffer());
      mimetype = arquivo.type || "application/octet-stream";
      const cc = form.get("cacheControl");
      if (typeof cc === "string" && cc !== "") cache = `max-age=${cc}`;
    } else {
      bytes = corpo;
      mimetype = tipoDoCorpo.split(";")[0].trim() || "application/octet-stream";
      cache = cabecalho(req, "cache-control") ?? CACHE_PADRAO;
    }

    const owner = ator.papel === "authenticated" ? String(ator.claims.sub ?? "") || null : null;
    const id = randomUUID();
    const agora = new Date().toISOString();
    const metadata: Metadados = {
      eTag: `"${createHash("md5").update(bytes).digest("hex")}"`,
      size: bytes.length,
      mimetype,
      cacheControl: cache,
      lastModified: agora,
      contentLength: bytes.length,
      httpStatusCode: 200,
    };

    const b = await this.acharBalde(balde);
    const limite = b.file_size_limit === null ? LIMITE_GLOBAL : Number(b.file_size_limit);
    if (bytes.length > Math.min(limite, LIMITE_GLOBAL)) {
      throw new ErroDeStorage(
        413,
        "Payload too large",
        "The object exceeded the maximum allowed size",
      );
    }
    if (
      b.allowed_mime_types &&
      b.allowed_mime_types.length > 0 &&
      !tipoPermitido(mimetype, b.allowed_mime_types)
    ) {
      throw new ErroDeStorage(415, "invalid_mime_type", `mime type ${mimetype} is not supported`);
    }

    const objeto = await this.banco
      .comoAtor(ator, async (q) => {
        // Como o Storage de verdade: o INSERT roda com o papel e o JWT de quem enviou, então as policies decidem.
        const sql = upsert
          ? `insert into storage.objects (id, bucket_id, name, owner, owner_id, metadata)
             values ($1, $2, $3, $4::uuid, $4, $5::jsonb)
             on conflict (bucket_id, name) do update
               set metadata = excluded.metadata, updated_at = now(), owner = excluded.owner, owner_id = excluded.owner_id
             returning id`
          : `insert into storage.objects (id, bucket_id, name, owner, owner_id, metadata)
             values ($1, $2, $3, $4::uuid, $4, $5::jsonb) returning id`;
        const { rows } = await q.query<{ id: string }>(sql, [
          id,
          balde,
          nome,
          owner,
          JSON.stringify(metadata),
        ]);
        const idFinal = rows[0].id;
        this.gravar(idFinal, bytes); // se falhar, a transação desfaz a linha
        return idFinal;
      })
      .catch((e: unknown) => {
        throw traduzirErroDoBanco(e);
      });

    responder(res, 200, { Id: objeto, Key: `${balde}/${nome}` });
  }

  // ---- ler -----------------------------------------------------------------------------------

  private async lerObjeto(
    req: IncomingMessage,
    res: ServerResponse,
    como: { tipo: "publico" | "sessao"; ator: Ator },
    alvo: string,
  ) {
    const { balde, nome } = separarCaminho(alvo);
    const ator: Ator = como.tipo === "publico" ? { papel: "postgres" } : como.ator;
    const b = await this.acharBalde(balde);
    // balde privado pela rota pública: o Storage de verdade também diz "não encontrado"
    const linha = await this.banco
      .comoAtor(ator, async (q) => {
        if (como.tipo === "publico" && !b.public) return null;
        const { rows } = await q.query<{ id: string; metadata: Metadados | null }>(
          "select id, metadata from storage.objects where bucket_id = $1 and name = $2",
          [balde, nome],
        );
        return rows[0] ?? null;
      })
      .catch((e: unknown) => {
        throw traduzirErroDoBanco(e);
      });
    const bytes = linha ? this.ler(linha.id) : null;
    if (!linha || !bytes) throw new ErroDeStorage(404, "not_found", "Object not found");

    const meta = linha.metadata;
    const etag = meta?.eTag ?? `"${createHash("md5").update(bytes).digest("hex")}"`;
    const cabecalhos: Record<string, string> = {
      "content-type": meta?.mimetype ?? "application/octet-stream",
      "cache-control": meta?.cacheControl ?? CACHE_PADRAO,
      etag,
      "last-modified": new Date(meta?.lastModified ?? Date.now()).toUTCString(),
      "x-content-type-options": "nosniff",
    };
    if (cabecalho(req, "if-none-match") === etag) {
      res.writeHead(304, cabecalhos);
      return void res.end();
    }
    res.writeHead(200, { ...cabecalhos, "content-length": String(bytes.length) });
    res.end(req.method === "HEAD" ? undefined : bytes);
  }

  // ---- apagar e listar -----------------------------------------------------------------------

  private async remover(res: ServerResponse, ator: Ator, balde: string, corpo: Buffer) {
    const entrada = lerJsonDoCorpo(corpo) as { prefixes?: unknown };
    const caminhos = Array.isArray(entrada.prefixes)
      ? entrada.prefixes.filter((p): p is string => typeof p === "string")
      : null;
    if (!caminhos)
      throw new ErroDeStorage(400, "invalid_request", "prefixes precisa ser uma lista de caminhos");

    await this.acharBalde(balde);
    const apagados = await this.banco
      .comoAtor(ator, async (q) => {
        const { rows } = await q.query<{
          id: string;
          name: string;
          bucket_id: string;
          metadata: unknown;
        }>(
          "delete from storage.objects where bucket_id = $1 and name = any($2::text[]) returning id, name, bucket_id, metadata",
          [balde, caminhos],
        );
        return rows;
      })
      .catch((e: unknown) => {
        throw traduzirErroDoBanco(e);
      });
    for (const o of apagados) this.apagar(o.id);
    responder(
      res,
      200,
      apagados.map((o) => ({
        id: o.id,
        name: o.name,
        bucket_id: o.bucket_id,
        metadata: o.metadata,
      })),
    );
  }

  private async listar(
    _req: IncomingMessage,
    res: ServerResponse,
    ator: Ator,
    balde: string,
    corpo: Buffer,
  ) {
    const entrada = lerJsonDoCorpo(corpo) as {
      prefix?: unknown;
      limit?: unknown;
      offset?: unknown;
    };
    const prefixo =
      typeof entrada.prefix === "string" ? entrada.prefix.replace(/^\/+|\/+$/g, "") : "";
    const limite =
      typeof entrada.limit === "number" ? Math.min(Math.max(entrada.limit, 1), 1000) : 100;
    const deslocamento = typeof entrada.offset === "number" ? Math.max(entrada.offset, 0) : 0;

    await this.acharBalde(balde);
    const linhas = await this.banco
      .comoAtor(ator, async (q) => {
        const { rows } = await q.query<{
          name: string;
          id: string;
          created_at: string;
          updated_at: string;
          metadata: unknown;
        }>(
          "select name, id, created_at, updated_at, metadata from storage.objects where bucket_id = $1 order by name",
          [balde],
        );
        return rows;
      })
      .catch((e: unknown) => {
        throw traduzirErroDoBanco(e);
      });

    const base = prefixo === "" ? "" : `${prefixo}/`;
    const itens = new Map<string, Record<string, unknown>>();
    for (const o of linhas) {
      if (!o.name.startsWith(base)) continue;
      const relativo = o.name.slice(base.length);
      const barra = relativo.indexOf("/");
      if (barra === -1) {
        itens.set(relativo, {
          name: relativo,
          id: o.id,
          created_at: o.created_at,
          updated_at: o.updated_at,
          metadata: o.metadata,
        });
      } else {
        const pasta = relativo.slice(0, barra);
        if (!itens.has(pasta))
          itens.set(pasta, {
            name: pasta,
            id: null,
            created_at: null,
            updated_at: null,
            metadata: null,
          });
      }
    }
    responder(res, 200, [...itens.values()].slice(deslocamento, deslocamento + limite));
  }
}

// ---- apoio ---------------------------------------------------------------------------------------

class ErroDeStorage extends Error {
  constructor(status: number, erro: string, mensagem: string) {
    super(mensagem);
    this.dados = { status, erro, mensagem };
  }
  readonly dados: ErroStorage;
}

/** `<balde>/<caminho>` (já decodificado e conferido: nada de "..", barra no começo ou caractere de controle). */
function separarCaminho(alvo: string): { balde: string; nome: string } {
  let decodificado: string;
  try {
    decodificado = alvo.split("/").map(decodeURIComponent).join("/");
  } catch {
    throw new ErroDeStorage(400, "invalid_request", "Caminho inválido");
  }
  const partes = decodificado.split("/");
  const balde = partes.shift() ?? "";
  const nome = partes.join("/");
  const invalido =
    balde === "" ||
    nome === "" ||
    /[\u0000-\u001f\\]/.test(decodificado) ||
    partes.some((p) => p === "" || p === "." || p === "..");
  if (invalido) throw new ErroDeStorage(400, "invalid_request", "Caminho inválido");
  return { balde, nome };
}

function tipoPermitido(tipo: string, permitidos: string[]): boolean {
  const t = tipo.split(";")[0].trim().toLowerCase();
  return permitidos.some((p) => {
    const m = p.trim().toLowerCase();
    return m === t || (m.endsWith("/*") && t.startsWith(m.slice(0, -1)));
  });
}

type ErroPg = { code?: string; message?: string };

/** Erro do Postgres -> erro de Storage (RLS = 403, duplicado = 409), como o Storage de verdade. */
function traduzirErroDoBanco(e: unknown): unknown {
  if (e instanceof ErroDeStorage) return e;
  const pg = e as ErroPg;
  if (pg && typeof pg.code === "string") {
    if (pg.code === "42501") {
      return new ErroDeStorage(403, "Unauthorized", "new row violates row-level security policy");
    }
    if (pg.code === "23505")
      return new ErroDeStorage(409, "Duplicate", "The resource already exists");
  }
  return e;
}

function lerJsonDoCorpo(corpo: Buffer): unknown {
  if (corpo.length === 0) return {};
  try {
    const valor = JSON.parse(corpo.toString("utf8")) as unknown;
    return typeof valor === "object" && valor !== null ? valor : {};
  } catch {
    throw new ErroDeStorage(400, "invalid_request", "JSON inválido");
  }
}

const cabecalho = (req: IncomingMessage, nome: string) => {
  const v = req.headers[nome];
  return Array.isArray(v) ? v[0] : v;
};

function responder(res: ServerResponse, status: number, corpo: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(corpo));
}

/**
 * Igual ao Storage de verdade (conferido no Supabase local): erro de cliente sai com HTTP 400 e o código
 * de verdade no corpo (statusCode "403", "404", "409", "413", "415"); o supabase-js lê o do corpo.
 */
function responderErro(res: ServerResponse, e: ErroStorage) {
  const codigo =
    e.erro === "Bucket not found" ? "NoSuchBucket" : (CODIGOS[e.status] ?? "InternalError");
  responder(res, e.status >= 500 ? e.status : 400, {
    statusCode: String(e.status),
    error: e.erro,
    message: e.mensagem,
    code: codigo,
  });
}
