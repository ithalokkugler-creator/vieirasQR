import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import { ehErroAuth, type Autenticacao } from "./auth.mts";
import type { BancoPrevia } from "./banco.mts";
import { ROTA_CONTROLE } from "./config.mts";
import { DIAS_DE_EXEMPLO, gerarPedidosDeExemplo } from "./exemplo.mts";

/**
 * Página de controle da prévia (`/__previa`): entrar com um clique, abrir o cardápio de algumas
 * mesas, atalhos e "Restaurar dados". Só existe no servidor simulado (que só a prévia sobe), nunca
 * no app. Pelo app ela aparece em `/__previa` quando a variável `PREVIA_CONTROLE_URL` aponta para
 * cá (next.config.ts), o que só o script da prévia faz.
 */

export type ContextoControle = {
  banco: BancoPrevia;
  auth: Autenticacao;
  /** Endereço do próprio servidor simulado (o `NEXT_PUBLIC_SUPABASE_URL` do app). */
  urlSupabase: string;
  chavePublicavel: string;
  /** Endereço do app Next (para onde vão os redirecionamentos e os links). */
  urlApp: () => string;
  acesso: AcessoControle;
  /** Chamado depois de restaurar o banco (o tempo real esquece os avisos antigos). */
  aoRestaurar?: () => void;
};

const escapar = (texto: unknown) =>
  String(texto)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const HOSTS_LOCAIS = ["127.0.0.1", "localhost", "[::1]"];

/** Quem pode usar a página de controle. */
export type AcessoControle = {
  /** Nomes de host aceitos (sem porta). Só o computador local, mais o IP da rede com `--rede`. */
  hosts: string[];
  /**
   * Com `--rede` o app e o servidor ficam visíveis na rede de casa; a página de controle (entrar
   * como dono com um clique, restaurar dados) não pode ficar. Com `chave`, ela só abre para quem
   * veio pelo endereço impresso no terminal (`?chave=...`), que grava um cookie.
   */
  chave?: string;
};

export const ACESSO_LOCAL: AcessoControle = { hosts: HOSTS_LOCAIS };

const nomeDoHost = (host: string | undefined) => (host ?? "").replace(/:\d+$/, "").toLowerCase();

function iguaisTexto(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const COOKIE_CHAVE = "previa-chave";

/**
 * Defesa contra outro site mandando o navegador do dono apertar "Restaurar dados" (confere Host e
 * Origem) e, com `--rede`, contra outro aparelho da rede (confere a chave). `definirCookie` diz que
 * a chave veio na URL e deve virar cookie.
 */
export function autorizarControle(
  req: IncomingMessage,
  acesso: AcessoControle,
  url: URL,
): { ok: true; definirCookie: boolean } | { ok: false; motivo: "host" | "chave" } {
  if (!acesso.hosts.includes(nomeDoHost(req.headers.host))) return { ok: false, motivo: "host" };
  const origem = req.headers.origin;
  if (origem !== undefined) {
    try {
      if (!acesso.hosts.includes(new URL(origem).hostname)) return { ok: false, motivo: "host" };
    } catch {
      return { ok: false, motivo: "host" };
    }
  }
  if (!acesso.chave) return { ok: true, definirCookie: false };
  const doCookie = parseCookieHeader(req.headers.cookie ?? "").find((c) => c.name === COOKIE_CHAVE);
  if (doCookie?.value && iguaisTexto(doCookie.value, acesso.chave)) {
    return { ok: true, definirCookie: false };
  }
  const daUrl = url.searchParams.get("chave");
  if (daUrl && iguaisTexto(daUrl, acesso.chave)) return { ok: true, definirCookie: true };
  return { ok: false, motivo: "chave" };
}

/** Só dígitos (vem do endereço): qualquer outra coisa vira nada. */
const apenasNumero = (valor: string | null) => (valor && /^\d{1,6}$/.test(valor) ? valor : null);

type Resumo = {
  mesas: { number: number; qr_token: string }[];
  pedidos: number;
  abertos: number;
  restaurante: string;
};

async function lerResumo(banco: BancoPrevia): Promise<Resumo> {
  return banco.admin(async (q) => {
    const mesas = await q.query<{ number: number; qr_token: string }>(
      "select number, qr_token from public.tables where active order by number limit 3",
    );
    const contagem = await q.query<{ pedidos: number; abertos: number }>(
      `select count(*)::int as pedidos,
              count(*) filter (where status in ('pending', 'preparing'))::int as abertos
         from public.orders`,
    );
    const nome = await q.query<{ name: string }>("select name from public.restaurants limit 1");
    return {
      mesas: mesas.rows,
      pedidos: contagem.rows[0].pedidos,
      abertos: contagem.rows[0].abertos,
      restaurante: nome.rows[0]?.name ?? "",
    };
  });
}

const CSS = `
  :root { color-scheme: light dark; --fundo:#f6f4ef; --cartao:#fff; --texto:#1e1b16; --suave:#6b645a;
    --linha:#e2ddd2; --destaque:#8a1f1f; --aviso:#fff3c4; --aviso-texto:#5c4600; }
  @media (prefers-color-scheme: dark) { :root { --fundo:#16130f; --cartao:#201c16; --texto:#f1ede4;
    --suave:#b3aa9a; --linha:#373127; --destaque:#e58a8a; --aviso:#3a2f0b; --aviso-texto:#ffe9a6; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--fundo); color:var(--texto);
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 640px; margin: 0 auto; padding: 16px; }
  .faixa { background:var(--aviso); color:var(--aviso-texto); padding:10px 16px; text-align:center;
    font-weight:700; letter-spacing:.02em; }
  h1 { font-size:1.4rem; margin:20px 0 4px; }
  h2 { font-size:1.05rem; margin:0 0 8px; }
  p { margin:0 0 8px; color:var(--suave); }
  section { background:var(--cartao); border:1px solid var(--linha); border-radius:14px; padding:16px;
    margin:14px 0; }
  .linha { display:flex; flex-wrap:wrap; gap:10px; }
  button, .botao { font:inherit; font-weight:700; min-height:48px; padding:10px 18px; border-radius:10px;
    border:1px solid var(--linha); background:var(--cartao); color:var(--texto); cursor:pointer;
    text-decoration:none; display:inline-flex; align-items:center; }
  button.principal { background:var(--destaque); color:#fff; border-color:var(--destaque); }
  @media (prefers-color-scheme: dark) { button.principal { color:#16130f; } }
  a { color:var(--destaque); }
  ul { margin:0; padding-left:20px; } li { margin:4px 0; }
  .ok { background:#e3f4e3; color:#1c4a1c; padding:10px 14px; border-radius:10px; margin:14px 0; font-weight:600; }
  @media (prefers-color-scheme: dark) { .ok { background:#17331a; color:#bde5bd; } }
  small { color:var(--suave); }
`;

function pagina(
  resumo: Resumo,
  ctx: ContextoControle,
  mensagem: string | null,
  detalhe: { pedidos: string | null; dias: string | null } = { pedidos: null, dias: null },
): string {
  const app = ctx.urlApp();
  const mesas = resumo.mesas
    .map(
      (m) =>
        `<li><a href="${escapar(`${app}/m/${m.qr_token}`)}" target="_blank" rel="noopener">Mesa ${escapar(m.number)}</a>` +
        ` <small>(o link do QR da mesa)</small></li>`,
    )
    .join("");
  const aviso =
    mensagem === "restaurado"
      ? `<div class="ok" role="status">Pronto: os dados voltaram ao estado da semente. As mesas ganharam novos códigos de QR (os links abaixo já são os novos).</div>`
      : mensagem === "exemplo"
        ? `<div class="ok" role="status" data-testid="aviso-exemplo">Pronto: ${escapar(detalhe.pedidos ?? "?")} pedidos de exemplo em ${escapar(detalhe.dias ?? "?")} dias foram gravados. Abra a <a href="${escapar(`${app}/dono`)}">área do dono</a> para ver as estatísticas.</div>`
        : mensagem === "saiu"
          ? `<div class="ok" role="status">Sessão encerrada neste navegador.</div>`
          : "";
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Prévia local · VieirasQR</title>
<style>${CSS}</style>
</head>
<body>
<div class="faixa" role="note">Prévia local · dados fictícios</div>
<main>
  <h1>VieirasQR · prévia local</h1>
  <p>Funciona sem Docker e sem internet. Nada daqui vai para a nuvem. ${escapar(resumo.restaurante)}.</p>
  ${aviso}

  <section aria-labelledby="entrar">
    <h2 id="entrar">Entrar com um clique</h2>
    <p>Sem digitar senha. O login normal em <a href="${escapar(`${app}/entrar`)}">/entrar</a> também funciona com as contas do seed.</p>
    <div class="linha">
      <form method="post" action="${ROTA_CONTROLE}/entrar/dono"><button class="principal" type="submit">Entrar como dono</button></form>
      <form method="post" action="${ROTA_CONTROLE}/entrar/balcao"><button class="principal" type="submit">Entrar como balcão</button></form>
      <form method="post" action="${ROTA_CONTROLE}/sair"><button type="submit">Sair</button></form>
    </div>
  </section>

  <section aria-labelledby="mesas">
    <h2 id="mesas">Cardápio no celular</h2>
    <p>Abra no celular (ou no computador, com a tela estreita). São as mesas 1 a 3; o restaurante tem 14.</p>
    <ul>${mesas}</ul>
  </section>

  <section aria-labelledby="atalhos">
    <h2 id="atalhos">Atalhos</h2>
    <div class="linha">
      <a class="botao" href="${escapar(`${app}/balcao`)}">Painel do balcão</a>
      <a class="botao" href="${escapar(`${app}/dono`)}">Área do dono</a>
      <a class="botao" href="${escapar(`${app}/dev/design`)}">Design system</a>
    </div>
  </section>

  <section aria-labelledby="dados">
    <h2 id="dados">Dados</h2>
    <p>Pedidos no banco: <strong data-testid="total-pedidos">${resumo.pedidos}</strong> (abertos: <strong data-testid="pedidos-abertos">${resumo.abertos}</strong>).</p>
    <form method="post" action="${ROTA_CONTROLE}/restaurar" onsubmit="return confirm('Apagar todos os pedidos e voltar aos dados da semente?')">
      <button type="submit">Restaurar dados</button>
    </form>
    <p><small>Apaga o banco da prévia e recria pela semente. É a forma de começar de novo.</small></p>
    <form method="post" action="${ROTA_CONTROLE}/exemplo" style="margin-top:14px">
      <button type="submit" data-testid="gerar-exemplo">Gerar ${DIAS_DE_EXEMPLO} dias de pedidos de exemplo</button>
    </form>
    <p><small>Grava um histórico de ${DIAS_DE_EXEMPLO} dias (entregues, cancelados, de teste e chamados) para ver as estatísticas cheias em /dono. Pode apertar de novo: troca o exemplo anterior, sem duplicar. Os pedidos que você mesmo fez não são apagados.</small></p>
  </section>

  <section aria-labelledby="diferencas">
    <h2 id="diferencas">O que é diferente do Supabase de verdade</h2>
    <ul>
      <li>O tempo real é uma imitação feita para este computador: avisos chegam na hora, mas não há as garantias do serviço de verdade (reconexão, escala, limites).</li>
      <li>As fotos das bebidas ficam num Storage imitado (envio, leitura pública e apagar, com as regras de acesso do banco); não há URL assinada nem transformação de imagem.</li>
      <li>E-mails, recuperação de senha e tarefas agendadas não existem aqui.</li>
    </ul>
  </section>
  <p><small>Servidor simulado em ${escapar(ctx.urlSupabase)}</small></p>
</main>
</body>
</html>`;
}

function html(res: ServerResponse, status: number, corpo: string, cookie?: string) {
  const cabecalhos: Record<string, string> = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  };
  if (cookie) cabecalhos["set-cookie"] = cookie;
  res.writeHead(status, cabecalhos);
  res.end(corpo);
}

function redirecionar(res: ServerResponse, destino: string, cookies: string[] = []) {
  const cabecalhos: Record<string, string | string[]> = {
    location: destino,
    "cache-control": "no-store",
  };
  if (cookies.length) cabecalhos["set-cookie"] = cookies;
  res.writeHead(303, cabecalhos);
  res.end();
}

type Quem = "dono" | "balcao";
const PAPEL_DE: Record<Quem, "owner" | "staff"> = { dono: "owner", balcao: "staff" };
const DESTINO_DE: Record<Quem, string> = { dono: "/dono", balcao: "/balcao" };

/**
 * Usa o createServerClient de verdade (o mesmo do app) para gravar a sessão: assim o nome, o formato
 * e o fatiamento dos cookies são exatamente os que o app espera. Devolve os Set-Cookie.
 */
async function cookiesDeSessao(
  ctx: ContextoControle,
  req: IncomingMessage,
  acao: (cliente: ReturnType<typeof createServerClient>) => Promise<void>,
): Promise<string[]> {
  const saida = new Map<string, string>();
  const cliente = createServerClient(ctx.urlSupabase, ctx.chavePublicavel, {
    cookies: {
      getAll: () =>
        parseCookieHeader(req.headers.cookie ?? "").map((c) => ({
          name: c.name,
          value: c.value ?? "",
        })),
      setAll: (lista) => {
        for (const { name, value, options } of lista) {
          saida.set(name, serializeCookieHeader(name, value, options));
        }
      },
    },
  });
  await acao(cliente);
  return [...saida.values()];
}

async function lerFormulario(req: IncomingMessage): Promise<void> {
  // Os formulários desta página não têm campos: só consumimos o corpo.
  for await (const _ of req) void _;
}

/** Trata as rotas `/__previa...`. Devolve false se o caminho não é do controle. */
export async function tratarControle(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ContextoControle,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://local");
  const caminho = url.pathname.replace(/\/+$/, "");
  if (caminho !== ROTA_CONTROLE && !caminho.startsWith(`${ROTA_CONTROLE}/`)) return false;

  const acesso = autorizarControle(req, ctx.acesso, url);
  if (!acesso.ok) {
    html(
      res,
      403,
      acesso.motivo === "chave"
        ? "<h1>Acesso negado</h1><p>Com a opção --rede, a página de controle só abre pelo endereço completo (com ?chave=...) que aparece no terminal do computador onde a prévia está rodando.</p>"
        : "<h1>Acesso negado</h1><p>A página de controle só atende este computador.</p>",
    );
    return true;
  }
  const cookieDaChave = acesso.definirCookie
    ? serializeCookieHeader(COOKIE_CHAVE, ctx.acesso.chave ?? "", {
        path: ROTA_CONTROLE,
        httpOnly: true,
        sameSite: "strict",
        maxAge: 86400,
      })
    : undefined;

  const metodo = req.method ?? "GET";
  if (metodo === "GET" && caminho === ROTA_CONTROLE) {
    html(
      res,
      200,
      pagina(await lerResumo(ctx.banco), ctx, url.searchParams.get("msg"), {
        pedidos: apenasNumero(url.searchParams.get("pedidos")),
        dias: apenasNumero(url.searchParams.get("dias")),
      }),
      cookieDaChave,
    );
    return true;
  }
  if (metodo !== "POST") {
    html(res, 405, "<h1>Método não permitido</h1>");
    return true;
  }
  await lerFormulario(req);
  const voltar = `${ctx.urlApp()}${ROTA_CONTROLE}`;

  const entrar = /^\/__previa\/entrar\/(dono|balcao)$/.exec(caminho);
  if (entrar) {
    const quem = entrar[1] as Quem;
    const usuario = await ctx.banco.admin(async (q) => {
      const { rows } = await q.query<{ id: string }>(
        "select id from public.profiles where role = $1 and active order by created_at, id limit 1",
        [PAPEL_DE[quem]],
      );
      return rows[0]?.id ?? null;
    });
    if (!usuario) {
      html(
        res,
        404,
        `<h1>Conta não encontrada</h1><p>O seed não tem uma conta de ${quem}. Use "Restaurar dados".</p>`,
      );
      return true;
    }
    const sessao = await ctx.auth.emitirSessao(usuario);
    if (ehErroAuth(sessao)) {
      html(res, 500, `<h1>Não foi possível entrar</h1><p>${escapar(sessao.corpo.msg)}</p>`);
      return true;
    }
    const cookies = await cookiesDeSessao(ctx, req, async (cliente) => {
      const { error } = await cliente.auth.setSession({
        access_token: sessao.access_token,
        refresh_token: sessao.refresh_token,
      });
      if (error) throw error;
    });
    redirecionar(res, `${ctx.urlApp()}${DESTINO_DE[quem]}`, cookies);
    return true;
  }

  if (caminho === `${ROTA_CONTROLE}/sair`) {
    const cookies = await cookiesDeSessao(ctx, req, async (cliente) => {
      await cliente.auth.signOut({ scope: "local" });
    });
    redirecionar(res, `${voltar}?msg=saiu`, cookies);
    return true;
  }

  if (caminho === `${ROTA_CONTROLE}/exemplo`) {
    try {
      const resumo = await gerarPedidosDeExemplo(ctx.banco);
      redirecionar(res, `${voltar}?msg=exemplo&pedidos=${resumo.pedidos}&dias=${resumo.dias}`);
    } catch (erro) {
      html(
        res,
        500,
        `<h1>Não foi possível gerar o exemplo</h1><p>${escapar(erro instanceof Error ? erro.message : String(erro))}</p>`,
      );
    }
    return true;
  }

  if (caminho === `${ROTA_CONTROLE}/restaurar`) {
    await ctx.banco.restaurar();
    ctx.aoRestaurar?.();
    redirecionar(res, `${voltar}?msg=restaurado`);
    return true;
  }

  html(res, 404, "<h1>Não encontrado</h1>");
  return true;
}
