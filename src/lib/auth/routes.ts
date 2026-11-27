/**
 * Regras de rota da área da equipe, compartilhadas entre o proxy e as páginas.
 * O `matcher` do proxy precisa ser uma constante literal dentro de src/proxy.ts (o Next o analisa
 * no build), então ele repete estes prefixos; src/proxy.test.ts garante que os dois combinam.
 */

/** Tudo que começa com um destes prefixos exige login. */
export const PROTECTED_PREFIXES = ["/balcao", "/gestao", "/dono"] as const;

/** Prefixos que exigem exclusivamente o papel de dono (o proxy e as páginas conferem). */
export const STRICT_OWNER_PREFIXES = ["/dono", "/gestao/funcionamento"] as const;

/** Prefixos de gestão do cardápio (dono sempre entra; funcionário só com delegação ativa). */
export const MENU_PREFIXES = ["/gestao/cardapio"] as const;

/** Prefixos de gestão de mesas e QR (dono sempre entra; funcionário só com delegação ativa). */
export const TABLES_QR_PREFIXES = ["/gestao/mesas"] as const;

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

export function isStrictOwnerPath(pathname: string): boolean {
  return STRICT_OWNER_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

export function isMenuPath(pathname: string): boolean {
  return MENU_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

export function isTablesQrPath(pathname: string): boolean {
  return TABLES_QR_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

export function requiresAccessCheck(pathname: string): boolean {
  return isStrictOwnerPath(pathname) || isMenuPath(pathname) || isTablesQrPath(pathname);
}

export type StaffDelegation = {
  canManageMenu: boolean;
  canManageTablesQr: boolean;
};

/**
 * Confere se uma delegação da equipe está ativa agora: exige a flag ligada e, se houver prazo
 * (`until`), que ele seja uma data válida no futuro.
 */
export function isDelegationActive(
  enabled: boolean,
  until: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!enabled) return false;
  if (!until) return true;
  const ms = Date.parse(until);
  return Number.isFinite(ms) && ms > nowMs;
}

export type ProxyDecision =
  { action: "next" } | { action: "login"; next: string } | { action: "forbidden" };

/**
 * Decisão do proxy para uma requisição.
 * @param hasSession   getClaims() devolveu um usuário válido (Supabase fora do ar conta como falso)
 * @param role         papel lido do banco (só consultado quando `requiresAccessCheck`); undefined = não sei
 * @param delegation   estado das delegações do restaurante (só lido para staff em rotas delegáveis); undefined = não sei
 * @param nextTarget   caminho + query de volta, para /entrar?next=
 */
export function decideProxyAction(input: {
  pathname: string;
  hasSession: boolean;
  role?: "owner" | "staff";
  delegation?: StaffDelegation;
  nextTarget?: string;
}): ProxyDecision {
  const { pathname, hasSession, role, delegation, nextTarget } = input;
  if (!isProtectedPath(pathname)) return { action: "next" };
  if (!hasSession) return { action: "login", next: nextTarget ?? pathname };
  // Só barra aqui quem SABEMOS que é funcionário (e, nas áreas delegáveis, com delegação lida).
  // Perfil ausente, inativo ou banco fora do ar seguem para a página, que decide (e também confere).
  if (role === "staff") {
    if (isStrictOwnerPath(pathname)) return { action: "forbidden" };
    if (isMenuPath(pathname) && delegation !== undefined && !delegation.canManageMenu) {
      return { action: "forbidden" };
    }
    if (isTablesQrPath(pathname) && delegation !== undefined && !delegation.canManageTablesQr) {
      return { action: "forbidden" };
    }
  }
  return { action: "next" };
}
