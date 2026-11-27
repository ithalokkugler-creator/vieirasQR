export const DEFAULT_AFTER_LOGIN = "/balcao";

const MAX_LENGTH = 2048;
const FAKE_ORIGIN = "http://vieirasqr.invalid";

/** Espaço em branco de qualquer tipo e caracteres de largura zero (U+200B a U+200F, U+2028, U+2029, U+FEFF). */
function hasInvisibleOrSpace(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const zeroWidth =
      (code >= 0x200b && code <= 0x200f) || code === 0x2028 || code === 0x2029 || code === 0xfeff;
    if (zeroWidth || /\s/.test(char)) return true;
  }
  return false;
}

/**
 * Devolve `raw` se for um caminho interno seguro para redirecionar depois do login; senão, `fallback`.
 *
 * Proteção contra open redirect. Só passa caminho que:
 *  - começa com "/" e não com "//" (endereço relativo ao protocolo) nem "/\" (o navegador
 *    trata a barra invertida como barra);
 *  - não tem barra invertida, caractere de controle, tabulação ou quebra de linha em lugar nenhum
 *    (o navegador remove tabs e quebras: "/\t/evil.com" vira "//evil.com");
 *  - continua no mesmo domínio depois de interpretado como URL;
 *  - não volta para a própria tela de entrada (evita laço).
 */
export function safeNextPath(raw: unknown, fallback: string = DEFAULT_AFTER_LOGIN): string {
  if (typeof raw !== "string") return fallback;
  if (raw.length === 0 || raw.length > MAX_LENGTH) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f-\u009f\\]/.test(raw)) return fallback;
  // espaços em branco Unicode e caracteres invisíveis também não entram
  if (hasInvisibleOrSpace(raw)) return fallback;

  let url: URL;
  try {
    url = new URL(raw, FAKE_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== FAKE_ORIGIN) return fallback;
  if (url.pathname === "/entrar" || url.pathname.startsWith("/entrar/")) return fallback;

  return raw;
}
