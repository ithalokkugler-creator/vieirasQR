/**
 * Token do QR code (tables.qr_token): 12 caracteres de um alfabeto de 56 símbolos, sem os que se
 * confundem (I, O, l, o, 0, 1). É a mesma regra do banco (CHECK em tables.qr_token e a conferência
 * de place_order e get_table_by_token). Conferir aqui evita uma ida ao banco para tokens
 * obviamente inventados e não deixa texto arbitrário chegar à consulta.
 */
export const TOKEN_PATTERN = /^[A-HJ-NP-Za-km-np-z2-9]{12}$/;

export function isValidTokenFormat(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}
