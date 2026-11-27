import { MENSAGENS_GESTAO } from "./mensagens";

/**
 * Conferência do arquivo que o funcionário escolheu (ou arrastou, ou tirou com a câmera), ANTES de
 * abri-lo: o que dá para decidir só pelo nome, pelo tipo e pelo tamanho. Pura, sem navegador.
 * O que só se descobre ao abrir a imagem (arquivo corrompido) é tratado em foto-navegador.ts.
 */

/** Foto de celular de 12 megapixels fica em 3 a 8 MB; 25 MB é folga de sobra. */
export const LIMITE_DO_ARQUIVO_DE_ENTRADA = 25 * 1024 * 1024;

export type ProblemaDoArquivo = "vazio" | "nao_imagem" | "heic" | "grande";

const EXTENSOES_DE_IMAGEM = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const EXTENSAO_HEIC = /\.(heic|heif)$/i;

export function problemaDoArquivo(arquivo: {
  type: string;
  name: string;
  size: number;
}): ProblemaDoArquivo | null {
  const tipo = arquivo.type.toLowerCase();
  if (tipo === "image/heic" || tipo === "image/heif" || EXTENSAO_HEIC.test(arquivo.name)) {
    return "heic";
  }
  // Alguns sistemas entregam o arquivo sem tipo: vale a extensão.
  const ehImagem =
    tipo.startsWith("image/") || (tipo === "" && EXTENSOES_DE_IMAGEM.test(arquivo.name));
  if (!ehImagem) return "nao_imagem";
  if (arquivo.size <= 0) return "vazio";
  if (arquivo.size > LIMITE_DO_ARQUIVO_DE_ENTRADA) return "grande";
  return null;
}

export function mensagemDoProblema(problema: ProblemaDoArquivo): string {
  switch (problema) {
    case "heic":
      return MENSAGENS_GESTAO.fotoHeic;
    case "grande":
      return MENSAGENS_GESTAO.fotoArquivoGrande;
    case "vazio":
      return MENSAGENS_GESTAO.fotoNaoAbre;
    case "nao_imagem":
      return MENSAGENS_GESTAO.fotoNaoImagem;
  }
}
