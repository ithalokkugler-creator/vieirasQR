import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Autenticacao, ehErroAuth, type ErroAuth, erroAuth } from "./auth.mts";
import type { Ator, BancoPrevia } from "./banco.mts";
import { ACESSO_LOCAL, tratarControle, type AcessoControle } from "./controle.mts";
import { anexarRealtime, type RealtimeSimulado } from "./realtime.mts";
import { HOST, ROTA_CONTROLE } from "./config.mts";
import { executarRest, type PedidoRest } from "./postgrest.mts";
import { ArmazenamentoSimulado } from "./storage.mts";

/**
 * O "Supabase simulado" da prévia: um servidor HTTP local que responde ao que o app usa do Supabase.
 *
 *   /rest/v1/...      PostgREST: tabelas e funções (rpc), executadas no PGlite com o papel e o JWT certos
 *   /auth/v1/...      GoTrue: entrar com senha, renovar sessão, sair, usuário atual e, com a chave secreta,
 *                     criar, buscar, atualizar e apagar usuários (admin)
 *   /storage/v1/...   Storage: envio, leitura pública, apagar e listar fotos, com as policies de storage.objects
 *                     (veja storage.mts)
 *   /realtime/v1/websocket  Realtime (WebSocket): avisos do balcão em tempo real
 *   /__previa/...     página de controle (entrar com um clique, restaurar dados)
 *
 * Escuta só em 127.0.0.1 (ou, com --rede, no IP da rede local). Dados fictícios.
 */

export type OpcoesServidor = {
  banco: BancoPrevia;
  /** Segredo que assina os JWTs. */
  segredoJwt: string;
  chavePublicavel: string;
  chaveSecreta: string;
  /** 0 = qualquer porta livre. */
  porta?: number;
  /** Onde escutar. Padrão 127.0.0.1; com --rede, o IP do computador na rede local. */
  host?: string;
  /** Quem pode usar a página de controle (padrão: só o computador local). */
  acessoControle?: AcessoControle;
  /** Endereço do app Next (redirecionamentos e links da página de controle). */
  urlApp?: string;
  /** Pasta onde o Storage guarda os arquivos (<pasta>/storage). Sem ela, na memória (testes). */
  pastaDeDados?: string;
  log?: (linha: string) => void;
};

export type ServidorSimulado = {
  url: string;
  porta: number;
  auth: Autenticacao;
  realtime: RealtimeSimulado;
  definirUrlApp(url: string): void;
  fechar(): Promise<void>;
};

const LIMITE_CORPO = 2 * 1024 * 1024;

const CORS_BASE = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "Content-Range, X-Supabase-Api-Version",
  "access-control-max-age": "86400",
};

function json(
  res: ServerResponse,
  status: number,
  corpo?: unknown,
  extra: Record<string, string> = {},
) {
  const cabecalhos: Record<string, string> = { ...extra };
  let texto: string | undefined;
  if (corpo !== undefined && status !== 204) {
    texto = JSON.stringify(corpo);
    cabecalhos["content-type"] = "application/json; charset=utf-8";
  }
  res.writeHead(status, cabecalhos);
  res.end(texto);
}

/** Arquivos de foto: até o limite global do Storage (50 MiB, como o config.toml) mais o envelope do multipart. */
const LIMITE_STORAGE = 50 * 1024 * 1024 + 64 * 1024;
async function lerCorpoDoStorage(req: IncomingMessage): Promise<Buffer> {
  const pedacos: Buffer[] = [];
  let total = 0;
  for await (const pedaco of req) {
    total += (pedaco as Buffer).length;
    if (total > LIMITE_STORAGE) {
      throw Object.assign(new Error("Arquivo grande demais"), { status: 413 });
    }
    pedacos.push(pedaco as Buffer);
  }
  return Buffer.concat(pedacos);
}

async function lerCorpo(req: IncomingMessage): Promise<Buffer> {
  const pedacos: Buffer[] = [];
  let total = 0;
  for await (const pedaco of req) {
    total += (pedaco as Buffer).length;
    if (total > LIMITE_CORPO)
      throw Object.assign(new Error("Corpo grande demais"), { status: 413 });
    pedacos.push(pedaco as Buffer);
  }
  return Buffer.concat(pedacos);
}

function lerJson(corpo: Buffer): unknown {
  if (corpo.length === 0) return undefined;
  try {
    return JSON.parse(corpo.toString("utf8"));
  } catch {
    throw Object.assign(new Error("JSON inválido"), { status: 400 });
  }
}

const cabecalho = (req: IncomingMessage, nome: string) => {
  const v = req.headers[nome];
  return Array.isArray(v) ? v[0] : v;
};

export async function iniciarServidorSimulado(opcoes: OpcoesServidor): Promise<ServidorSimulado> {
  const { banco, chavePublicavel, chaveSecreta } = opcoes;
  const log = opcoes.log ?? (() => undefined);
  const host = opcoes.host ?? HOST;
  let urlApp = opcoes.urlApp ?? "http://127.0.0.1:3000";
  const armazenamento = new ArmazenamentoSimulado({ banco, dir: opcoes.pastaDeDados, log });
  const auth = new Autenticacao(banco, opcoes.segredoJwt, () => `${urlPropria}/auth/v1`);
  let urlPropria = "";

  // ---- quem está chamando ----------------------------------------------------------------------

  type Resolvido = { ator: Ator } | { erro: { status: number; corpo: unknown } };

  function resolverAtor(req: IncomingMessage, url: URL): Resolvido {
    const apikey = cabecalho(req, "apikey") ?? url.searchParams.get("apikey") ?? undefined;
    const bearer = cabecalho(req, "authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim();
    const papelDaChave = (chave?: string): "anon" | "service_role" | null =>
      chave === chaveSecreta ? "service_role" : chave === chavePublicavel ? "anon" : null;

    const daChave = papelDaChave(apikey) ?? papelDaChave(bearer);
    if (!daChave) {
      return {
        erro: {
          status: 401,
          corpo:
            apikey || bearer
              ? {
                  message: "Invalid API key",
                  hint: "Use as chaves que a prévia local imprime ao subir.",
                }
              : {
                  message: "No API key found in request",
                  hint: "No `apikey` request header or url param was found.",
                },
        },
      };
    }
    // A chave secreta vale por si só (o gateway do Supabase a troca pelo papel service_role).
    if (daChave === "service_role") return { ator: { papel: "service_role" } };
    // Com a chave publicável, um JWT de usuário no Authorization vira "authenticated".
    if (bearer && papelDaChave(bearer) === null) {
      const resultado = auth.verificarJwt(bearer);
      if (!resultado.ok) {
        return {
          erro: {
            status: 401,
            corpo: {
              code: resultado.motivo === "JWT expirado" ? "PGRST303" : "PGRST301",
              details: null,
              hint: null,
              message: resultado.motivo === "JWT expirado" ? "JWT expired" : resultado.motivo,
            },
          },
        };
      }
      return { ator: { papel: "authenticated", claims: resultado.claims } };
    }
    return { ator: { papel: "anon" } };
  }

  // ---- rest/v1 ---------------------------------------------------------------------------------

  async function tratarRest(req: IncomingMessage, res: ServerResponse, url: URL) {
    const quem = resolverAtor(req, url);
    if ("erro" in quem) return json(res, quem.erro.status, quem.erro.corpo);

    const resto = url.pathname.slice("/rest/v1".length).replace(/^\/+|\/+$/g, "");
    const metodo = req.method ?? "GET";
    if (resto === "") {
      // A raiz do PostgREST devolve o OpenAPI; basta dizer que está no ar.
      return json(res, 200, {
        swagger: "2.0",
        info: { title: "VieirasQR prévia local" },
        paths: {},
      });
    }
    const rpc = /^rpc\/([A-Za-z0-9_]+)$/.exec(resto);
    const tabela = /^[A-Za-z0-9_]+$/.test(resto) ? resto : null;
    if (!rpc && !tabela) {
      return json(res, 404, {
        code: "PGRST125",
        details: null,
        hint: null,
        message: `Invalid path specified in request URL`,
      });
    }

    const corpo = metodo === "GET" || metodo === "HEAD" ? undefined : lerJson(await lerCorpo(req));
    const pedido: PedidoRest = {
      metodo,
      alvo: rpc ? { tipo: "rpc", nome: rpc[1] } : { tipo: "tabela", nome: tabela! },
      consulta: url.searchParams,
      accept: cabecalho(req, "accept"),
      prefer: cabecalho(req, "prefer"),
      corpo,
    };
    const resposta = await executarRest(banco, quem.ator, pedido);
    if (resposta.status >= 500)
      log(
        `[rest] ${metodo} ${url.pathname} -> ${resposta.status} ${JSON.stringify(resposta.corpo)}`,
      );
    return json(res, resposta.status, resposta.corpo, resposta.cabecalhos);
  }

  // ---- storage/v1 ------------------------------------------------------------------------------

  async function tratarStorage(req: IncomingMessage, res: ServerResponse, url: URL) {
    const metodo = req.method ?? "GET";
    // Leitura pública não pede chave nem sessão (como o Storage de verdade): é o que o <img> do cardápio usa.
    let ator: Ator = { papel: "anon" };
    if (!armazenamento.ehLeituraPublica(url, metodo)) {
      const quem = resolverAtor(req, url);
      if ("erro" in quem) {
        const corpo = quem.erro.corpo as { message?: string };
        return json(res, quem.erro.status, {
          statusCode: String(quem.erro.status),
          error: "Unauthorized",
          message: corpo.message ?? "Unauthorized",
        });
      }
      ator = quem.ator;
    }
    return armazenamento.tratar(req, res, url, ator, () => lerCorpoDoStorage(req));
  }

  // ---- auth/v1 ---------------------------------------------------------------------------------

  const falhaAuth = (res: ServerResponse, erro: ErroAuth) => json(res, erro.status, erro.corpo);

  async function tratarAuth(req: IncomingMessage, res: ServerResponse, url: URL) {
    const rota = url.pathname.slice("/auth/v1".length).replace(/\/+$/, "");
    const metodo = req.method ?? "GET";
    const bearer =
      cabecalho(req, "authorization")
        ?.replace(/^Bearer\s+/i, "")
        .trim() ?? "";

    if (rota === "/token" && metodo === "POST") {
      const corpo = (lerJson(await lerCorpo(req)) ?? {}) as Record<string, unknown>;
      const tipo = url.searchParams.get("grant_type");
      if (tipo === "password") {
        const email = typeof corpo.email === "string" ? corpo.email.trim() : "";
        const senha = typeof corpo.password === "string" ? corpo.password : "";
        if (!email || !senha) {
          return falhaAuth(res, erroAuth(400, "validation_failed", "Invalid login credentials"));
        }
        const sessao = await auth.entrarComSenha(email, senha);
        return ehErroAuth(sessao) ? falhaAuth(res, sessao) : json(res, 200, sessao);
      }
      if (tipo === "refresh_token") {
        const token = typeof corpo.refresh_token === "string" ? corpo.refresh_token : "";
        const sessao = await auth.renovar(token);
        return ehErroAuth(sessao) ? falhaAuth(res, sessao) : json(res, 200, sessao);
      }
      return falhaAuth(res, erroAuth(400, "validation_failed", "unsupported_grant_type"));
    }

    if (rota === "/user" && metodo === "GET") {
      const usuario = await auth.usuarioDoToken(bearer);
      return ehErroAuth(usuario) ? falhaAuth(res, usuario) : json(res, 200, usuario);
    }

    if (rota === "/logout" && metodo === "POST") {
      await lerCorpo(req);
      const lido = auth.verificarJwt(bearer, { ignorarPrazo: true });
      if (!lido.ok) return falhaAuth(res, erroAuth(401, "bad_jwt", `invalid JWT: ${lido.motivo}`));
      auth.encerrarSessao(lido.claims.session_id);
      return json(res, 204);
    }

    // Admin (supabase.auth.admin): só com a chave SECRETA, como o GoTrue (que exige o papel service_role).
    const admin = /^\/admin\/users(?:\/([^/]+))?$/.exec(rota);
    if (admin) {
      const quem = resolverAtor(req, url);
      if ("erro" in quem) {
        return falhaAuth(res, erroAuth(quem.erro.status, "no_authorization", "No API key found"));
      }
      if (quem.ator.papel !== "service_role") {
        return falhaAuth(res, erroAuth(403, "not_admin", "User not allowed"));
      }
      const id = admin[1];
      if (!id && metodo === "POST") {
        const corpo = (lerJson(await lerCorpo(req)) ?? {}) as Record<string, unknown>;
        const usuario = await auth.criarUsuario(corpo);
        return ehErroAuth(usuario) ? falhaAuth(res, usuario) : json(res, 200, usuario);
      }
      if (id && metodo === "GET") {
        const usuario = await auth.buscarUsuario(id);
        return ehErroAuth(usuario) ? falhaAuth(res, usuario) : json(res, 200, usuario);
      }
      if (id && metodo === "PUT") {
        const corpo = (lerJson(await lerCorpo(req)) ?? {}) as Record<string, unknown>;
        const usuario = await auth.atualizarUsuario(id, corpo);
        return ehErroAuth(usuario) ? falhaAuth(res, usuario) : json(res, 200, usuario);
      }
      if (id && metodo === "DELETE") {
        await lerCorpo(req);
        const erro = await auth.apagarUsuario(id);
        return erro ? falhaAuth(res, erro) : json(res, 200, {});
      }
    }

    if (rota === "/settings" && metodo === "GET") {
      return json(res, 200, {
        external: { email: true, phone: false },
        disable_signup: true,
        mailer_autoconfirm: true,
        phone_autoconfirm: false,
        sms_provider: "",
      });
    }
    if (rota === "/.well-known/jwks.json" && metodo === "GET") return json(res, 200, { keys: [] });
    if (rota === "/health" && metodo === "GET") return json(res, 200, { name: "previa-local" });

    return falhaAuth(
      res,
      erroAuth(404, "not_found", `A prévia local não implementa ${metodo} /auth/v1${rota}`),
    );
  }

  // ---- servidor --------------------------------------------------------------------------------

  let geracaoRestauracao = 0;

  const servidor: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://local");
      for (const [k, v] of Object.entries(CORS_BASE)) res.setHeader(k, v);
      const pedidos = cabecalho(req, "access-control-request-headers");
      res.setHeader(
        "access-control-allow-headers",
        pedidos ?? "authorization, apikey, content-type",
      );

      try {
        if (req.method === "OPTIONS") return json(res, 204);
        if (
          await tratarControle(req, res, {
            banco,
            auth,
            urlSupabase: urlPropria,
            chavePublicavel,
            urlApp: () => urlApp,
            acesso: opcoes.acessoControle ?? ACESSO_LOCAL,
            aoRestaurar: () => {
              geracaoRestauracao += 1;
              armazenamento.limpar(); // o banco voltou ao seed: sem objetos, sem arquivos
              return realtime?.reiniciar();
            },
          })
        )
          return;

        if (url.pathname === "/rest/v1" || url.pathname.startsWith("/rest/v1/"))
          return await tratarRest(req, res, url);
        if (url.pathname.startsWith("/auth/v1/") || url.pathname === "/auth/v1")
          return await tratarAuth(req, res, url);
        if (url.pathname === "/storage/v1" || url.pathname.startsWith("/storage/v1/")) {
          return await tratarStorage(req, res, url);
        }
        if (url.pathname === "/health") {
          return json(res, 200, { status: "ok", epoch: geracaoRestauracao });
        }
        if (url.pathname === "/") {
          res.writeHead(302, { location: ROTA_CONTROLE });
          return void res.end();
        }
        return json(res, 404, { message: "Não encontrado na prévia local" });
      } catch (erro) {
        const status = (erro as { status?: number }).status ?? 500;
        if (status >= 500)
          log(`[servidor] ${req.method} ${url.pathname}: ${(erro as Error).stack ?? erro}`);
        if (!res.headersSent)
          json(res, status, {
            message: status >= 500 ? "Erro interno da prévia local" : (erro as Error).message,
          });
        else res.end();
      }
    })();
  });

  // Realtime (WebSocket em /realtime/v1/websocket): veja realtime.mts.
  const realtime: RealtimeSimulado = await anexarRealtime(servidor, {
    banco,
    auth,
    chaves: [chavePublicavel, chaveSecreta],
    log,
  });

  await new Promise<void>((resolver, rejeitar) => {
    servidor.once("error", rejeitar);
    servidor.listen(opcoes.porta ?? 0, host, () => {
      servidor.off("error", rejeitar);
      resolver();
    });
  });

  const porta = (servidor.address() as AddressInfo).port;
  urlPropria = `http://${host}:${porta}`;

  return {
    url: urlPropria,
    porta,
    auth,
    realtime,
    definirUrlApp: (url) => {
      urlApp = url.replace(/\/+$/, "");
    },
    fechar: async () => {
      await realtime.fechar();
      await new Promise<void>((resolver) => {
        servidor.closeAllConnections();
        servidor.close(() => resolver());
      });
    },
  };
}
