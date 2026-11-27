import {
  calcularRecorte,
  escolherQualidade,
  FOTO,
  type FotoProcessada,
  type ProcessadorDeFoto,
  type Recorte,
} from "./foto";
import { mensagemDoProblema, problemaDoArquivo, type ProblemaDoArquivo } from "./foto-entrada";
import { MENSAGENS_GESTAO } from "./mensagens";

/**
 * O tratamento da foto NO NAVEGADOR do funcionário (seção 13.1): abre a imagem, desenha o recorte
 * quadrado sobre o fundo #F1F0EA (a transparência vira esse fundo) e codifica duas versões em WebP,
 * de 320 px (alvo de até 25 KB) e de 960 px (alvo de até 120 KB). As regras (recorte, busca da
 * qualidade, limites) vêm de ./foto.ts e são testadas lá; este arquivo é só o canvas, que não existe
 * sem navegador (por isso o que ele faz é provado pelo teste ponta a ponta, e não pelo Vitest).
 *
 * Só importar de código de navegador (componente "use client").
 */

export type CodigoErroDeFoto = ProblemaDoArquivo | "nao_abre" | "sem_webp" | "muito_grande";

/** Erro com a frase pronta para o funcionário (nada de mensagem técnica na tela). */
export class ErroDeFoto extends Error {
  readonly codigo: CodigoErroDeFoto;

  constructor(codigo: CodigoErroDeFoto, mensagem: string) {
    super(mensagem);
    this.name = "ErroDeFoto";
    this.codigo = codigo;
  }
}

// ---------------------------------------------------------------------------------------
// WebP
// ---------------------------------------------------------------------------------------
let suporteAoWebp: boolean | undefined;

/**
 * Este navegador codifica WebP no canvas? (Safari antigo, e alguns navegadores embutidos, devolvem PNG
 * quando se pede WebP.) Sem isso a foto não pode ser preparada; a tela diz isso em vez de falhar calada.
 */
export function navegadorCodificaWebp(): boolean {
  if (suporteAoWebp === undefined) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      suporteAoWebp = canvas.toDataURL("image/webp").startsWith("data:image/webp");
    } catch {
      suporteAoWebp = false;
    }
  }
  return suporteAoWebp;
}

function paraBlobWebp(canvas: HTMLCanvasElement, qualidade: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob && blob.type === FOTO.tipo) resolve(blob);
        else reject(new ErroDeFoto("sem_webp", MENSAGENS_GESTAO.fotoSemWebp));
      },
      FOTO.tipo,
      qualidade,
    );
  });
}

// ---------------------------------------------------------------------------------------
// Abrir a imagem
// ---------------------------------------------------------------------------------------
export type ImagemAberta = {
  fonte: CanvasImageSource;
  largura: number;
  altura: number;
  /** Solta a memória da imagem (a tela de recorte chama ao terminar ou ao trocar de foto). */
  liberar(): void;
};

/**
 * Abre o arquivo como imagem, já na orientação certa (foto de celular girada). Confere antes o que dá
 * para conferir só pelo nome, tipo e tamanho (HEIC, não é imagem, grande demais).
 */
export async function abrirImagem(arquivo: Blob & { name?: string }): Promise<ImagemAberta> {
  const problema = problemaDoArquivo({
    type: arquivo.type,
    name: arquivo.name ?? "",
    size: arquivo.size,
  });
  if (problema) throw new ErroDeFoto(problema, mensagemDoProblema(problema));

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
      return {
        fonte: bitmap,
        largura: bitmap.width,
        altura: bitmap.height,
        liberar: () => bitmap.close(),
      };
    } catch {
      // Tenta pela tag <img>, que abre alguns formatos que o createImageBitmap recusa (ex.: SVG).
    }
  }

  const url = URL.createObjectURL(arquivo);
  try {
    const imagem = new Image();
    imagem.src = url;
    await imagem.decode();
    if (!(imagem.naturalWidth >= 1) || !(imagem.naturalHeight >= 1)) throw new Error("sem tamanho");
    return {
      fonte: imagem,
      largura: imagem.naturalWidth,
      altura: imagem.naturalHeight,
      liberar: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new ErroDeFoto("nao_abre", MENSAGENS_GESTAO.fotoNaoAbre);
  }
}

// ---------------------------------------------------------------------------------------
// Desenhar e codificar
// ---------------------------------------------------------------------------------------
/** Desenha o recorte quadrado no canvas inteiro, sobre o fundo opaco (a transparência some). */
export function desenharRecorte(
  canvas: HTMLCanvasElement,
  imagem: ImagemAberta,
  recorte: Recorte,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ErroDeFoto("nao_abre", MENSAGENS_GESTAO.fotoNaoAbre);
  ctx.fillStyle = FOTO.fundo;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    imagem.fonte,
    recorte.x,
    recorte.y,
    recorte.lado,
    recorte.lado,
    0,
    0,
    canvas.width,
    canvas.height,
  );
}

async function versaoEmWebp(
  imagem: ImagemAberta,
  recorte: Recorte,
  lado: number,
  alvoBytes: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = lado;
  desenharRecorte(canvas, imagem, recorte);

  // A busca da qualidade só precisa do tamanho; guardamos os arquivos para não codificar de novo.
  const feitos = new Map<number, Blob>();
  const codificar = async (qualidade: number) => {
    let blob = feitos.get(qualidade);
    if (!blob) {
      blob = await paraBlobWebp(canvas, qualidade);
      feitos.set(qualidade, blob);
    }
    return blob;
  };
  const escolha = await escolherQualidade(async (q) => (await codificar(q)).size, alvoBytes);
  const blob = await codificar(escolha.qualidade);
  if (blob.size > FOTO.maximoBytes) {
    throw new ErroDeFoto("muito_grande", MENSAGENS_GESTAO.fotoMuitoGrande);
  }
  return blob;
}

/** A imagem já aberta (o recorte já escolhido) vira as duas versões em WebP. */
export async function processarImagemAberta(
  imagem: ImagemAberta,
  recorte: Recorte,
): Promise<FotoProcessada> {
  if (!navegadorCodificaWebp()) throw new ErroDeFoto("sem_webp", MENSAGENS_GESTAO.fotoSemWebp);
  const miniatura = await versaoEmWebp(
    imagem,
    recorte,
    FOTO.miniatura.lado,
    FOTO.miniatura.alvoBytes,
  );
  const cheia = await versaoEmWebp(imagem, recorte, FOTO.cheia.lado, FOTO.cheia.alvoBytes);
  return { miniatura, cheia };
}

/** O contrato `ProcessadorDeFoto` de ./foto.ts: abre o arquivo, trata e solta a memória. */
export const processarFoto: ProcessadorDeFoto = async (arquivo, recorte) => {
  const imagem = await abrirImagem(arquivo);
  try {
    return await processarImagemAberta(imagem, recorte);
  } finally {
    imagem.liberar();
  }
};

/** O recorte padrão de uma imagem recém-aberta: o maior quadrado, no centro. */
export function recorteInicial(imagem: Pick<ImagemAberta, "largura" | "altura">): Recorte {
  return calcularRecorte({ largura: imagem.largura, altura: imagem.altura });
}
