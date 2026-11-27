import qrcode from "qrcode-generator";
import { MARGEM_EM_MODULOS } from "./impressao-qr";

export { MARGEM_EM_MODULOS, enderecoDaMesa, medidasDoQr } from "./impressao-qr";

/**
 * QR code da mesa (seção 14 da preparação), gerado no SERVIDOR como desenho vetorial (SVG): sem
 * biblioteca de PDF e sem código de QR no navegador (a página de impressão recebe só o caminho do
 * desenho). Biblioteca: `qrcode-generator` 2.0.4 (MIT, sem dependências, só a geração; ela escolhe a
 * versão menor que cabe e já calcula o Reed-Solomon e a máscara).
 *
 *   - correção de erro nível Q (25%): tolera risco e respingo;
 *   - margem branca de 4 módulos em toda a volta (faz parte do desenho);
 *   - preto sobre branco, nunca invertido.
 *
 * Tudo aqui é puro (sem Next nem banco), para testar decodificando o desenho de volta.
 */

export const NIVEL_DE_CORRECAO = "Q" as const;

export type QrDesenhado = {
  /** Módulos de cada lado do símbolo, sem a margem (33 para um endereço curto, por exemplo). */
  modulos: number;
  /** Lado do desenho inteiro, com a margem: `modulos + 2 * MARGEM_EM_MODULOS`. */
  ladoComMargem: number;
  /** Os quadrados pretos, num único caminho de SVG (já deslocados pela margem). */
  caminho: string;
  /** A matriz: `matriz[linha][coluna]` é verdadeiro onde o módulo é preto. */
  matriz: boolean[][];
};

/** Só o que cabe num endereço de QR: ASCII visível. */
function ehAscii(texto: string): boolean {
  return /^[\x21-\x7e]+$/.test(texto);
}

export function desenharQr(texto: string): QrDesenhado {
  if (!ehAscii(texto)) throw new Error("O endereço do QR code só pode ter caracteres comuns.");
  const qr = qrcode(0, NIVEL_DE_CORRECAO); // 0 = a menor versão que cabe
  qr.addData(texto, "Byte");
  qr.make();
  const modulos = qr.getModuleCount();

  const matriz: boolean[][] = [];
  const partes: string[] = [];
  for (let linha = 0; linha < modulos; linha += 1) {
    const valores: boolean[] = [];
    for (let coluna = 0; coluna < modulos; coluna += 1) valores.push(qr.isDark(linha, coluna));
    matriz.push(valores);

    // Um retângulo por trecho de módulos pretos seguidos: o desenho fica pequeno.
    let coluna = 0;
    while (coluna < modulos) {
      if (!valores[coluna]) {
        coluna += 1;
        continue;
      }
      const inicio = coluna;
      while (coluna < modulos && valores[coluna]) coluna += 1;
      partes.push(
        `M${inicio + MARGEM_EM_MODULOS} ${linha + MARGEM_EM_MODULOS}h${coluna - inicio}v1h-${coluna - inicio}z`,
      );
    }
  }

  return {
    modulos,
    ladoComMargem: modulos + 2 * MARGEM_EM_MODULOS,
    caminho: partes.join(""),
    matriz,
  };
}

/** O SVG completo (fundo branco, quadrados pretos): para testes e para quem quiser salvar o desenho. */
export function qrEmSvg(qr: Pick<QrDesenhado, "ladoComMargem" | "caminho">): string {
  const lado = qr.ladoComMargem;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" shape-rendering="crispEdges">` +
    `<rect width="${lado}" height="${lado}" fill="#ffffff"/>` +
    `<path d="${qr.caminho}" fill="#000000"/></svg>`
  );
}
