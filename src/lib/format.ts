/**
 * Formata um valor em centavos (inteiro) como moeda brasileira.
 *
 *   formatBRL(1400)    -> "R$ 14,00"
 *   formatBRL(123456)  -> "R$ 1.234,56"
 *   formatBRL(-500)    -> "-R$ 5,00"
 *
 * O espaço entre "R$" e o número é um espaço sem quebra (U+00A0), como no Intl pt-BR,
 * para o preço nunca se partir em duas linhas num cartão estreito.
 *
 * Não usa Intl nem ponto flutuante: preço é sempre inteiro em centavos (preparação, seção 12).
 */
export function formatBRL(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`formatBRL espera um inteiro em centavos, recebeu ${String(cents)}`);
  }

  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const reais = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centavos = (abs % 100).toString().padStart(2, "0");

  return `${sign}R$ ${reais},${centavos}`;
}

/** Número inteiro com separador de milhar brasileiro: 1234 -> "1.234". */
export function formatCount(value: number): string {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`formatCount espera um inteiro, recebeu ${String(value)}`);
  }
  const sign = value < 0 ? "-" : "";
  return (
    sign +
    Math.abs(value)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  );
}

/** Percentual para texto: 10 -> "10", 12.5 -> "12,5" (vírgula, sem zeros sobrando). */
export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`formatPercent espera um número, recebeu ${String(value)}`);
  }
  return String(Math.round(value * 100) / 100).replace(".", ",");
}

/** "1 bebida", "2 bebidas". */
export function formatDrinkCount(count: number): string {
  return `${count} ${count === 1 ? "bebida" : "bebidas"}`;
}
