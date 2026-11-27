import { brotliCompressSync, gzipSync } from "node:zlib";

/**
 * `npm run medir:cliente -- --base http://127.0.0.1:3100 --mesa <token> [--pedido <id>] [--max 30]`
 *
 * Mede o JavaScript que o celular do cliente baixa, num app de PRODUÇÃO no ar (`npm run build` e
 * `npx next start -p 3100`): soma os `<script>` de cada rota do cliente (cardápio, conferir e acompanhar),
 * em gzip e em brotli, e desconta a página `/` (que só carrega o runtime do Next e do React). Esse
 * desconto é o "código próprio" da meta da seção 16.2, revisada para 30 KB gzip (veja o README).
 *
 * Também confere que NADA da gestão (recorte e preparo de foto, arrastar da ordem, o gerador de QR,
 * o editor de bebida, as telas do dono) entrou nos arquivos dessas rotas: procura textos que só existem
 * naquele código. Falha (código de saída 1) se passar da meta ou se achar algum.
 */

const argumentos = process.argv.slice(2);
const opcao = (nome: string): string | undefined => {
  const i = argumentos.indexOf(`--${nome}`);
  return i >= 0 ? argumentos[i + 1] : undefined;
};

const base = (opcao("base") ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const mesa = opcao("mesa");
const pedido = opcao("pedido");
const metaKb = Number(opcao("max") ?? 30);

if (!mesa) {
  console.error("Falta --mesa <token da mesa> (o que vem depois de /m/ no endereço do QR).");
  process.exit(2);
}

/** Textos que só existem no código da gestão (nunca devem aparecer em arquivo de rota do cliente). */
const MARCAS_DA_GESTAO = [
  "Aproximar", // recorte da foto
  "Mover para os lados", // recorte da foto
  "Usar esta foto", // recorte da foto
  "image/webp", // preparo do WebP no navegador
  "dataTransfer.effectAllowed", // arrastar da ordem do cardápio
  "Nova categoria", // G1
  "Editar bebida", // G2
  "Gerar novo QR", // mesas
  "code length overflow", // qrcode-generator
  "bad rs block", // qrcode-generator
];

const rotas: { nome: string; caminho: string }[] = [
  { nome: "/ (só o runtime)", caminho: "/" },
  { nome: "cardápio (C1, C2, C5)", caminho: `/m/${mesa}` },
  { nome: "conferir (C3)", caminho: `/m/${mesa}/pedido` },
  ...(pedido ? [{ nome: "acompanhamento (C4)", caminho: `/m/${mesa}/acompanhar/${pedido}` }] : []),
];

const cache = new Map<string, { texto: string; gzip: number; brotli: number }>();

async function arquivo(url: string) {
  let dado = cache.get(url);
  if (!dado) {
    const resposta = await fetch(url);
    if (!resposta.ok) throw new Error(`${url} respondeu ${resposta.status}`);
    const bytes = Buffer.from(await resposta.arrayBuffer());
    dado = {
      texto: bytes.toString("utf8"),
      gzip: gzipSync(bytes).length,
      brotli: brotliCompressSync(bytes).length,
    };
    cache.set(url, dado);
  }
  return dado;
}

async function scriptsDa(caminho: string): Promise<string[]> {
  const resposta = await fetch(`${base}${caminho}`);
  if (!resposta.ok) throw new Error(`${caminho} respondeu ${resposta.status}`);
  const html = await resposta.text();
  const urls = new Set<string>();
  for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+\.js[^"]*)"/g)) urls.add(m[1]);
  return [...urls].map((u) => new URL(u, base).toString());
}

const kb = (bytes: number) => (bytes / 1024).toFixed(1).replace(".", ",");

const medidas: { nome: string; gzip: number; brotli: number; arquivos: string[] }[] = [];
for (const rota of rotas) {
  const urls = await scriptsDa(rota.caminho);
  let gzip = 0;
  let brotli = 0;
  for (const url of urls) {
    const a = await arquivo(url);
    gzip += a.gzip;
    brotli += a.brotli;
  }
  medidas.push({ nome: rota.nome, gzip, brotli, arquivos: urls });
}

const [raiz, ...doCliente] = medidas;
console.log(`Base: ${base}\n`);
console.log(
  `${raiz.nome}: ${kb(raiz.gzip)} KB gzip (${kb(raiz.brotli)} KB brotli), ${raiz.arquivos.length} arquivos`,
);

let falhou = false;
const exclusivos = (arquivos: string[]) => arquivos.filter((u) => !raiz.arquivos.includes(u));
for (const m of doCliente) {
  const proprio = m.gzip - raiz.gzip;
  const soNosArquivosNovos = exclusivos(m.arquivos).reduce((n, u) => n + cache.get(u)!.gzip, 0);
  const passou = proprio / 1024 <= metaKb;
  if (!passou) falhou = true;
  console.log(
    `${m.nome}: +${kb(proprio)} KB gzip de código próprio (total ${kb(m.gzip)} KB gzip, ${kb(m.brotli)} KB brotli; ` +
      `${exclusivos(m.arquivos).length} arquivos fora do runtime somam ${kb(soNosArquivosNovos)} KB)  ${passou ? "OK" : `ACIMA DE ${metaKb} KB`}`,
  );
}

// Nada da gestão nos arquivos das rotas do cliente.
const doClienteArquivos = new Set(doCliente.flatMap((m) => m.arquivos));
const achados: string[] = [];
for (const url of doClienteArquivos) {
  const { texto } = cache.get(url)!;
  for (const marca of MARCAS_DA_GESTAO) {
    if (texto.includes(marca)) achados.push(`${marca}  em  ${url.replace(base, "")}`);
  }
}
console.log(
  `\nArquivos de JavaScript das rotas do cliente: ${doClienteArquivos.size}; marcas da gestão procuradas: ${MARCAS_DA_GESTAO.length}.`,
);
if (achados.length > 0) {
  falhou = true;
  console.log("ACHADO código da gestão nas rotas do cliente:");
  for (const a of achados) console.log(`  ${a}`);
} else {
  console.log("Nenhuma marca da gestão nas rotas do cliente.");
}

process.exit(falhou ? 1 : 0);
