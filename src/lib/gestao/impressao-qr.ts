/**
 * Medidas e endereço do QR da mesa, sem a biblioteca que desenha o código (`qr.ts`): o navegador só
 * precisa disto para dimensionar a folha, e assim o gerador de QR fica só no servidor.
 */

/** Margem branca ao redor do símbolo (seção 14.2): 4 módulos. */
export const MARGEM_EM_MODULOS = 4;

/** O endereço que o QR da mesa carrega: `<origem>/m/<token>`. */
export function enderecoDaMesa(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, "")}/m/${token}`;
}

// ---------------------------------------------------------------------------------------
// Medidas na folha (milímetros)
// ---------------------------------------------------------------------------------------
export type ModeloDeImpressao = "a6" | "etiqueta";

export const MODELOS_DE_IMPRESSAO: Record<
  ModeloDeImpressao,
  { rotulo: string; larguraMm: number; alturaMm: number }
> = {
  a6: {
    rotulo: "Plaquinha A6 (10,5 × 14,8 cm), para o display de acrílico",
    larguraMm: 105,
    alturaMm: 148,
  },
  etiqueta: { rotulo: "Etiqueta 7 × 7 cm", larguraMm: 70, alturaMm: 70 },
};

/**
 * Tamanho do QR na folha. Na plaquinha A6 o símbolo (sem a margem) tem 5 cm; na etiqueta de 7 × 7 cm
 * não cabe mais que isso junto do texto, então o desenho inteiro, com a margem de 4 módulos, tem 5 cm
 * (o símbolo fica perto de 4 cm, o piso da seção 14.2).
 */
export function medidasDoQr(
  modelo: ModeloDeImpressao,
  modulos: number,
): { moduloMm: number; simboloMm: number; caixaMm: number } {
  const lado = modulos + 2 * MARGEM_EM_MODULOS;
  if (modelo === "a6") {
    const moduloMm = 50 / modulos;
    return { moduloMm, simboloMm: 50, caixaMm: moduloMm * lado };
  }
  const moduloMm = 50 / lado;
  return { moduloMm, simboloMm: moduloMm * modulos, caixaMm: 50 };
}
