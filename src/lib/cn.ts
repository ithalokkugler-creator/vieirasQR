/** Junta nomes de classe ignorando valores vazios. Pequeno o bastante para não precisar de biblioteca. */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
