import { DRINK_IMAGES_BUCKET } from "@/lib/pedidos/catalogo";

/**
 * Fotos das bebidas (seção 13): o que é DECIDIDO sem tocar em navegador, rede nem Next, para testar.
 *
 * Quem faz o quê:
 *   - NAVEGADOR do funcionário (checkpoint 2): recorta em quadrado, põe o fundo #F1F0EA onde havia
 *     transparência, reduz para 320 e 960 px e codifica em WebP, usando as regras daqui
 *     (calcularRecorte, escolherQualidade) e o `ProcessadorDeFoto` abaixo como contrato. O canvas em si
 *     (desenhar, `toBlob`) não existe sem DOM, por isso não está neste arquivo.
 *   - NAVEGADOR, depois: envia os dois arquivos direto ao Storage com a sessão do funcionário
 *     (as policies de storage.objects valem), com `cacheControl` longo, nos caminhos de `caminhosDaFoto`.
 *   - SERVIDOR (Server Action `definirFotoDaBebida`): chama a função `set_product_image`, que confere
 *     caminho e existência dos arquivos, grava, e devolve os caminhos antigos; o servidor então apaga
 *     os antigos (`apagarFotosAntigas`, no que der).
 */

export const BUCKET_DE_FOTOS = DRINK_IMAGES_BUCKET;

export const FOTO = {
  tipo: "image/webp",
  miniatura: { lado: 320, alvoBytes: 25 * 1024 },
  cheia: { lado: 960, alvoBytes: 120 * 1024 },
  /** Teto do balde (supabase/migrations/20261119100100): 512 KB por arquivo. */
  maximoBytes: 512 * 1024,
  /** Cor que substitui a transparência, para a foto funcionar nos dois temas (seção 13.1). */
  fundo: "#F1F0EA",
  /** Um ano: o nome do arquivo muda a cada troca, então nunca aparece foto velha. */
  cacheControlSegundos: 31_536_000,
} as const;

// ---------------------------------------------------------------------------------------
// Caminhos
// ---------------------------------------------------------------------------------------
const HEX32 = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Nome-base aleatório (32 hex) de um par de arquivos. Novo a cada troca de foto. */
export function novoNomeBase(): string {
  return globalThis.crypto.randomUUID().replaceAll("-", "");
}

export type CaminhosDaFoto = { miniatura: string; cheia: string };

/** `<restaurant_id>/<product_id>/<base>-320.webp` e `-960.webp`. Lança se algum id ou o nome-base não servir. */
export function caminhosDaFoto(
  restaurantId: string,
  productId: string,
  base: string = novoNomeBase(),
): CaminhosDaFoto {
  if (!UUID.test(restaurantId) || !UUID.test(productId) || !HEX32.test(base)) {
    throw new Error("Identificadores da foto fora do formato.");
  }
  const pasta = `${restaurantId}/${productId}`;
  return {
    miniatura: `${pasta}/${base}-${FOTO.miniatura.lado}.webp`,
    cheia: `${pasta}/${base}-${FOTO.cheia.lado}.webp`,
  };
}

/** Os dois caminhos são um par válido da bebida deste restaurante? (o banco confere de novo) */
export function caminhosPertencem(
  restaurantId: string,
  productId: string,
  miniatura: string,
  cheia: string,
): boolean {
  if (!UUID.test(restaurantId) || !UUID.test(productId)) return false;
  const pasta = `${restaurantId}/${productId}/`;
  const padrao = (lado: number) => new RegExp(`^${pasta}([0-9a-f]{32})-${lado}\\.webp$`);
  const a = padrao(FOTO.miniatura.lado).exec(miniatura);
  const b = padrao(FOTO.cheia.lado).exec(cheia);
  return a !== null && b !== null && a[1] === b[1];
}

// ---------------------------------------------------------------------------------------
// Recorte quadrado (matemática pura, sem canvas)
// ---------------------------------------------------------------------------------------
export type EntradaDoRecorte = {
  /** Tamanho da imagem original, em pixels. */
  largura: number;
  altura: number;
  /** 1 = o maior quadrado possível; 3 = um terço dele (aproximar). */
  zoom?: number;
  /** Deslocamento da área, de -1 (encosta no começo) a 1 (encosta no fim); 0 = centro. */
  deslocamentoX?: number;
  deslocamentoY?: number;
};

export type Recorte = { x: number; y: number; lado: number };

export const ZOOM_MAXIMO = 4;

/**
 * Quadrado da imagem original que vira a foto. Sempre dentro da imagem, de lado inteiro e pelo menos
 * 1 px. Zoom e deslocamento fora da faixa são limitados (a tela de recorte nunca fabrica um recorte
 * inválido), e só há folga para deslocar no sentido em que sobra imagem.
 */
export function calcularRecorte(entrada: EntradaDoRecorte): Recorte {
  const largura = Math.floor(entrada.largura);
  const altura = Math.floor(entrada.altura);
  if (!(largura >= 1) || !(altura >= 1)) throw new Error("Imagem sem tamanho.");

  const zoom = limitar(Number.isFinite(entrada.zoom) ? entrada.zoom! : 1, 1, ZOOM_MAXIMO);
  const dx = limitar(Number.isFinite(entrada.deslocamentoX) ? entrada.deslocamentoX! : 0, -1, 1);
  const dy = limitar(Number.isFinite(entrada.deslocamentoY) ? entrada.deslocamentoY! : 0, -1, 1);

  const lado = Math.max(1, Math.floor(Math.min(largura, altura) / zoom));
  const folgaX = largura - lado;
  const folgaY = altura - lado;
  return {
    lado,
    x: Math.round((folgaX * (dx + 1)) / 2),
    y: Math.round((folgaY * (dy + 1)) / 2),
  };
}

function limitar(valor: number, minimo: number, maximo: number): number {
  return Math.min(maximo, Math.max(minimo, valor));
}

// ---------------------------------------------------------------------------------------
// Qualidade do WebP (busca binária com o codificador de fora)
// ---------------------------------------------------------------------------------------
/** Codifica na qualidade pedida (0 a 1) e devolve o tamanho do arquivo, em bytes. */
export type Codificador = (qualidade: number) => Promise<number>;

export type EscolhaDeQualidade = {
  qualidade: number;
  bytes: number;
  /** false: nem a qualidade mínima coube no alvo (a imagem é muito detalhada); vale o menor possível. */
  noAlvo: boolean;
};

/**
 * A MAIOR qualidade (de `minima` a `maxima`) cujo arquivo cabe em `alvoBytes`, por busca binária
 * (no máximo `passos` codificações, mais a da qualidade mínima). Se nem a mínima cabe, devolve a
 * mínima com `noAlvo: false` (a tela segue em frente se couber no teto do balde). O codificador
 * entra por parâmetro: no navegador é `canvas.toBlob('image/webp', q)`; nos testes, uma função falsa.
 */
export async function escolherQualidade(
  codificar: Codificador,
  alvoBytes: number,
  opcoes: { minima?: number; maxima?: number; passos?: number } = {},
): Promise<EscolhaDeQualidade> {
  const minima = opcoes.minima ?? 0.4;
  const maxima = opcoes.maxima ?? 0.92;
  const passos = opcoes.passos ?? 6;

  const topo = await codificar(maxima);
  if (topo <= alvoBytes) return { qualidade: maxima, bytes: topo, noAlvo: true };

  const base = await codificar(minima);
  if (base > alvoBytes) return { qualidade: minima, bytes: base, noAlvo: false };

  let melhor: EscolhaDeQualidade = { qualidade: minima, bytes: base, noAlvo: true };
  let baixo = minima;
  let alto = maxima;
  for (let i = 0; i < passos; i++) {
    const meio = (baixo + alto) / 2;
    const bytes = await codificar(meio);
    if (bytes <= alvoBytes) {
      melhor = { qualidade: meio, bytes, noAlvo: true };
      baixo = meio;
    } else {
      alto = meio;
    }
  }
  return melhor;
}

// ---------------------------------------------------------------------------------------
// Contrato do processador (implementado no navegador, no checkpoint 2)
// ---------------------------------------------------------------------------------------
export type FotoProcessada = {
  miniatura: Blob;
  cheia: Blob;
};

/**
 * `processarFoto(arquivo, recorte)` devolve duas versões quadradas em WebP: 320 px (alvo de até
 * 25 KB) e 960 px (alvo de até 120 KB), com a transparência trocada por #F1F0EA. Recusa o que não for
 * imagem decodificável e o que, mesmo na qualidade mínima, passe de `FOTO.maximoBytes`.
 */
export type ProcessadorDeFoto = (arquivo: Blob, recorte: Recorte) => Promise<FotoProcessada>;

/** Confere o que o balde também confere (tipo e tamanho), para o erro aparecer antes do envio. */
export function arquivoDeFotoValido(arquivo: { type: string; size: number }): boolean {
  return arquivo.type === FOTO.tipo && arquivo.size > 0 && arquivo.size <= FOTO.maximoBytes;
}

// ---------------------------------------------------------------------------------------
// Apagar os arquivos antigos (no que der)
// ---------------------------------------------------------------------------------------
export type ArmazenamentoLike = {
  from(bucket: string): {
    remove(paths: string[]): Promise<{ error: { message: string } | null }>;
  };
};

/**
 * Apaga do Storage os arquivos que a troca (ou a remoção) da foto deixou para trás. "No que der":
 * falha só vai para o log (sem caminho nem dado), nunca vira erro para o funcionário, porque a foto
 * nova já está gravada; no pior caso sobra um arquivo solto. Devolve quantos pedidos de apagar
 * falharam (0 = tudo certo).
 */
export async function apagarFotosAntigas(
  storage: ArmazenamentoLike,
  caminhos: (string | null | undefined)[],
): Promise<number> {
  const lista = caminhos.filter((c): c is string => typeof c === "string" && c !== "");
  if (lista.length === 0) return 0;
  try {
    const { error } = await storage.from(BUCKET_DE_FOTOS).remove(lista);
    if (error) {
      console.error(`[gestao] fotos antigas: não consegui apagar (${error.message})`);
      return 1;
    }
    return 0;
  } catch (error) {
    console.error("[gestao] fotos antigas: falha ao chamar o Storage", error);
    return 1;
  }
}
