import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { obterSegredo } from "./auth.mts";
import { BancoPrevia } from "./banco.mts";
import {
  CHAVE_PUBLICAVEL,
  CHAVE_SECRETA,
  HOST,
  PORTA_APP_PADRAO,
  PORTA_SUPABASE_PADRAO,
  RAIZ,
  ROTA_CONTROLE,
  pastaDeDados,
} from "./config.mts";
import { ACESSO_LOCAL, type AcessoControle } from "./controle.mts";
import {
  abrirNavegador,
  apagarRegistro,
  encerrarPreviaAnterior,
  gravarRegistro,
  matarArvore,
} from "./processos.mts";
import { descobrirIpRede } from "./rede.mts";
import { iniciarServidorSimulado } from "./servidor.mts";

/**
 * `npm run previa`: sobe TUDO sem Docker.
 *
 *   1. banco PGlite em disco (.local/previa/banco), com migrações e semente na primeira vez;
 *   2. "Supabase simulado" (rest, auth, realtime) em http://127.0.0.1:54329;
 *   3. o app (next dev) apontando para ele, SEM mexer no .env.local;
 *   4. imprime os endereços e abre o navegador na página de controle.
 *
 * Opções: `--restaurar` apaga o banco antes de subir; `--sem-navegador` não abre o navegador;
 * `--rede` escuta no IP da rede local (celular de verdade no mesmo Wi-Fi). Ctrl+C encerra tudo.
 * Variáveis (usadas pelos testes): PREVIA_DADOS, PREVIA_PORTA_APP, PREVIA_PORTA_SUPABASE,
 * PREVIA_IP_REDE, PREVIA_CHAVE_CONTROLE.
 */

const falar = (texto = "") => console.log(texto);

function portaLivre(porta: number, host: string): Promise<boolean> {
  return new Promise((resolver) => {
    const teste = net.createServer();
    teste.once("error", () => resolver(false));
    teste.listen(porta, host, () => teste.close(() => resolver(true)));
  });
}

/** Porta pedida por variável: tem de estar livre. Sem pedido: a primeira livre a partir da padrão. */
async function escolherPorta(variavel: string, padrao: number, host: string): Promise<number> {
  const pedida = process.env[variavel]?.trim();
  if (pedida) {
    const porta = Number(pedida);
    if (!Number.isInteger(porta) || !(await portaLivre(porta, host))) {
      throw new Error(
        `A porta ${pedida} (${variavel}) não está livre. Se for uma prévia antiga desta pasta, rode \`npm run previa:parar\`.`,
      );
    }
    return porta;
  }
  for (let porta = padrao; porta < padrao + 40; porta++) {
    if (await portaLivre(porta, host)) return porta;
  }
  throw new Error(`Não achei porta livre a partir de ${padrao}.`);
}

async function esperarResposta(url: string, vivo: () => boolean, limiteMs: number): Promise<void> {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (!vivo()) throw new Error("O app (next dev) encerrou antes de ficar pronto.");
    try {
      const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
      if (r.status < 500) return;
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`O app não respondeu em ${url} dentro de ${Math.round(limiteMs / 1000)} s.`);
}

function ultimasLinhas(arquivo: string, n = 25): string {
  try {
    return readFileSync(arquivo, "utf8").split(/\r?\n/).slice(-n).join("\n");
  } catch {
    return "(sem log)";
  }
}

async function principal() {
  const rede = process.argv.includes("--rede");
  const semNavegador =
    process.argv.includes("--sem-navegador") || process.env.PREVIA_SEM_NAVEGADOR === "1";
  const pasta = pastaDeDados();
  const pastaBanco = path.join(pasta, "banco");
  mkdirSync(pasta, { recursive: true });

  falar("VieirasQR · prévia local (sem Docker)");

  // Rede local (opcional): o celular de verdade precisa abrir o app e o Supabase simulado pelo IP.
  let host = HOST;
  if (rede) {
    const ip = descobrirIpRede();
    if (!ip) {
      throw new Error(
        "Não achei o endereço do computador na rede (Wi-Fi ou cabo). Conecte-se à rede e tente de novo, " +
          "ou informe o endereço com a variável PREVIA_IP_REDE.",
      );
    }
    host = ip;
  }

  // Uma prévia antiga desta pasta que ficou pendurada (janela fechada, terminal morto) trava o Next
  // e segura o banco: derruba antes de tudo.
  const antiga = encerrarPreviaAnterior([process.pid]);
  if (antiga.achou) {
    falar(
      `Havia uma prévia antiga desta pasta ainda aberta (processos ${antiga.pids.join(", ")}). Encerrei para subir de novo.`,
    );
  }
  if (antiga.duvida.length > 0) {
    falar(
      `Aviso: o processo ${antiga.duvida.join(", ")} (de uma prévia anterior) não pôde ser conferido e continua aberto. ` +
        "Se der erro de porta ou de banco, feche-o ou rode `npm run previa:parar`.",
    );
  }

  if (process.argv.includes("--restaurar")) {
    rmSync(pastaBanco, { recursive: true, force: true });
    rmSync(path.join(pasta, "storage"), { recursive: true, force: true }); // fotos enviadas
    falar("Banco e fotos da prévia apagados (--restaurar). Vai ser recriado pela semente.");
  }

  falar("Preparando o banco...");
  let banco: BancoPrevia;
  try {
    banco = await BancoPrevia.abrir({ dir: pastaBanco, aviso: (t) => falar(`  ${t}`) });
  } catch (erro) {
    throw new Error(
      `Não consegui abrir o banco da prévia: ${(erro as Error).message}\n` +
        "Se o problema continuar, rode `npm run previa -- --restaurar` para recriá-lo.",
      { cause: erro },
    );
  }

  const portaSupabase = await escolherPorta("PREVIA_PORTA_SUPABASE", PORTA_SUPABASE_PADRAO, host);
  const portaApp = await escolherPorta("PREVIA_PORTA_APP", PORTA_APP_PADRAO, host);
  const urlApp = `http://${host}:${portaApp}`;

  // Com --rede as chaves são sorteadas a cada subida (as fixas estão no código do projeto) e a página
  // de controle só abre com a chave que aparece no terminal.
  const sufixo = randomBytes(12).toString("hex");
  const chavePublicavel = rede ? `sb_publishable_previa_${sufixo}` : CHAVE_PUBLICAVEL;
  const chaveSecreta = rede ? `sb_secret_previa_${randomBytes(12).toString("hex")}` : CHAVE_SECRETA;
  const chaveControle = rede
    ? (process.env.PREVIA_CHAVE_CONTROLE?.trim() ?? randomBytes(16).toString("hex"))
    : undefined;
  const acessoControle: AcessoControle = rede
    ? { hosts: [...ACESSO_LOCAL.hosts, host], chave: chaveControle }
    : ACESSO_LOCAL;

  const servidor = await iniciarServidorSimulado({
    banco,
    segredoJwt: obterSegredo(pasta),
    chavePublicavel,
    chaveSecreta,
    porta: portaSupabase,
    host,
    urlApp,
    acessoControle,
    pastaDeDados: pasta,
    log: (linha) => console.error(linha),
  });

  const arquivoLog = path.join(pasta, "next.log");
  const fdLog = openSync(arquivoLog, "w");
  const proximoBin = path.join(RAIZ, "node_modules", "next", "dist", "bin", "next");
  const app: ChildProcess = spawn(
    process.execPath,
    [proximoBin, "dev", "-p", String(portaApp), "-H", host],
    {
      cwd: RAIZ,
      env: {
        ...process.env,
        // Só o processo do app vê isto: o .env.local (modo Docker) não é tocado.
        NEXT_PUBLIC_SUPABASE_URL: servidor.url,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: chavePublicavel,
        SUPABASE_SECRET_KEY: chaveSecreta,
        // Liga a rota /__previa do app (next.config.ts) para a página de controle deste servidor.
        PREVIA_CONTROLE_URL: servidor.url,
        // Com --rede, o Next dev aceita pedidos vindos desse endereço (allowedDevOrigins).
        ...(rede ? { PREVIA_REDE_IP: host } : {}),
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: ["ignore", fdLog, fdLog],
      windowsHide: true,
      detached: process.platform !== "win32",
    },
  );
  closeSync(fdLog);
  gravarRegistro({
    orquestrador: process.pid,
    app: app.pid ?? null,
    iniciadoEm: new Date().toISOString(),
  });

  let encerrando = false;
  const limpar = () => {
    matarArvore(app.pid);
    apagarRegistro(process.pid);
  };
  const encerrar = async (codigo: number) => {
    if (encerrando) return;
    encerrando = true;
    falar("\nEncerrando a prévia...");
    limpar();
    await servidor.fechar().catch(() => undefined);
    await banco.fechar().catch(() => undefined);
    process.exit(codigo);
  };
  // Ctrl+C, fechar a janela (SIGHUP/SIGBREAK no Windows) e término normal: nada de `next dev` órfão.
  for (const sinal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.on(sinal, () => void encerrar(0));
  }
  process.on("exit", () => {
    if (!encerrando) limpar();
  });
  app.on("exit", (codigo) => {
    if (!encerrando) {
      console.error(
        `\nO app (next dev) parou (código ${codigo}). Últimas linhas de ${arquivoLog}:`,
      );
      console.error(ultimasLinhas(arquivoLog));
      void encerrar(1);
    }
  });

  falar("Subindo o app (a primeira vez demora; o Next compila as páginas na hora)...");
  try {
    await esperarResposta(`${urlApp}/entrar`, () => app.exitCode === null, 240_000);
  } catch (erro) {
    console.error(`\n${(erro as Error).message}`);
    const log = ultimasLinhas(arquivoLog);
    console.error(log);
    if (/already running|outro.*next dev/i.test(log)) {
      console.error(
        "\nJá existe um `next dev` aberto nesta pasta (talvez `npm run dev`). Feche-o, ou rode `npm run previa:parar`, e tente de novo.",
      );
    }
    await encerrar(1);
    return;
  }

  // Dados para o quadro final (e aquece a página de controle e o cardápio para o primeiro clique).
  const mesas = await banco.admin(async (q) => {
    const { rows } = await q.query<{ number: number; qr_token: string }>(
      "select number, qr_token from public.tables where active order by number limit 3",
    );
    return rows;
  });
  const urlControle = `${urlApp}${ROTA_CONTROLE}${chaveControle ? `?chave=${chaveControle}` : ""}`;
  for (const alvo of [urlControle, ...mesas.slice(0, 1).map((m) => `${urlApp}/m/${m.qr_token}`)]) {
    await fetch(alvo, { redirect: "manual", signal: AbortSignal.timeout(120_000) }).catch(
      () => undefined,
    );
  }

  const quadro = [
    "",
    "  ============================================================",
    `   VieirasQR · PRÉVIA LOCAL · dados fictícios · sem Docker${rede ? " · REDE" : ""}`,
    "  ============================================================",
    `   App ................ ${urlApp}`,
    `   Página de controle . ${urlControle}`,
    ...mesas.map((m) => `   Mesa ${m.number} (cardápio) . ${urlApp}/m/${m.qr_token}`),
    "",
    `   Banco em disco ..... ${path.relative(RAIZ, pastaBanco)}   (apagar = recomeçar)`,
    `   Supabase simulado .. ${servidor.url}   (rest, login, tempo real e fotos)`,
    `   Fotos das bebidas .. Storage imitado em /storage/v1   (${path.relative(RAIZ, path.join(pasta, "storage"))})`,
    ...(rede
      ? [
          "",
          "   REDE LOCAL LIGADA (--rede): o celular na mesma rede Wi-Fi abre os endereços das mesas acima.",
          "   Use só na rede de casa, para teste. Qualquer aparelho dessa rede alcança o app (dados de mentira).",
          "   A página de controle só abre com o endereço acima (tem a chave). Não compartilhe.",
          "   Se o Windows perguntar sobre o firewall, permita o Node.js em redes PRIVADAS.",
        ]
      : []),
    "",
    "   Para parar: Ctrl+C (ou `npm run previa:parar`)",
    "",
  ];
  falar(quadro.join("\n"));

  if (!semNavegador) abrirNavegador(urlControle);
}

principal().catch((erro) => {
  console.error(`\nErro: ${(erro as Error).message}`);
  apagarRegistro(process.pid);
  process.exit(1);
});
