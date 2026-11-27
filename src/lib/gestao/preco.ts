import { LIMITES } from "./contratos";

/**
 * Máscara do preço no campo "R$ 0,00" (G2): a pessoa digita só os números e eles entram pela direita,
 * como no caixa eletrônico (1, 4, 0, 0 -> "R$ 14,00"). Preço é sempre inteiro em centavos.
 * Pura, sem navegador.
 */

/** Dígitos demais não cabem em nenhum preço válido; cortar evita número absurdo no campo. */
const MAXIMO_DE_DIGITOS = 8;

/** "R$ 1.234,56" a partir de centavos (espaço comum, para o campo e para os testes). */
export function textoDoPreco(centavos: number): string {
  const inteiro = Math.max(0, Math.trunc(centavos));
  const reais = Math.floor(inteiro / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${reais},${(inteiro % 100).toString().padStart(2, "0")}`;
}

/** O que a pessoa digitou (ou colou) vira o texto mascarado. Sem número, ou só zeros: campo vazio. */
export function mascararPreco(digitado: string): string {
  const digitos = digitado.replace(/\D/g, "").slice(0, MAXIMO_DE_DIGITOS).replace(/^0+/, "");
  if (digitos === "") return "";
  return textoDoPreco(Number.parseInt(digitos, 10));
}

/** Centavos do texto mascarado; nulo se o campo está vazio. */
export function centavosDoPreco(texto: string): number | null {
  const digitos = texto.replace(/\D/g, "").replace(/^0+/, "");
  if (digitos === "") return null;
  const valor = Number.parseInt(digitos.slice(0, MAXIMO_DE_DIGITOS), 10);
  return Number.isSafeInteger(valor) ? valor : null;
}

/** Dentro do que o banco aceita: de R$ 0,01 a R$ 5.000,00. */
export function precoValido(centavos: number | null): centavos is number {
  return centavos !== null && centavos >= 1 && centavos <= LIMITES.precoMaximoCentavos;
}
