import { isDelegationActive } from "./routes";
import type { AppSession, SessionState } from "./session-state";

export type RequiredRole = "staff" | "menu" | "tables_qr" | "owner";

/** Para onde mandar quem não pode ver a página. */
export type AccessRedirect = "login" | "connection" | "disabled";

export type AccessResult =
  | { kind: "allowed"; session: AppSession }
  | { kind: "denied"; session: AppSession }
  | { kind: "redirect"; to: AccessRedirect };

export function canAccessMenu(session: AppSession, nowMs?: number): boolean {
  if (session.profile.role === "owner") return true;
  return isDelegationActive(
    session.restaurant.staff_can_manage_menu,
    session.restaurant.staff_menu_access_until,
    nowMs,
  );
}

export function canAccessTablesQr(session: AppSession, nowMs?: number): boolean {
  if (session.profile.role === "owner") return true;
  return isDelegationActive(
    session.restaurant.staff_can_manage_tables_qr,
    session.restaurant.staff_tables_qr_access_until,
    nowMs,
  );
}

/**
 * Regra de papéis e delegação (preparação, seção 11.5 + Fase 2):
 *  - funcionário (staff) e dono (owner) ativos entram nas páginas do balcão ("staff");
 *  - dono sempre entra em cardápio e mesas/QR; funcionário entra quando houver delegação ativa;
 *  - só o dono entra nas áreas estritas de dono ("owner");
 *  - sem sessão -> entrar; banco fora do ar -> aviso de conexão;
 *  - perfil inexistente ou desativado -> encerrar a sessão e avisar que a conta está desativada.
 */
export function checkAccess(
  state: SessionState,
  required: RequiredRole,
  nowMs?: number,
): AccessResult {
  switch (state.status) {
    case "anonymous":
      return { kind: "redirect", to: "login" };
    case "unavailable":
      return { kind: "redirect", to: "connection" };
    case "no-profile":
    case "inactive":
      return { kind: "redirect", to: "disabled" };
    case "ok":
      if (required === "owner" && state.session.profile.role !== "owner") {
        return { kind: "denied", session: state.session };
      }
      if (required === "menu" && !canAccessMenu(state.session, nowMs)) {
        return { kind: "denied", session: state.session };
      }
      if (required === "tables_qr" && !canAccessTablesQr(state.session, nowMs)) {
        return { kind: "denied", session: state.session };
      }
      return { kind: "allowed", session: state.session };
  }
}

/** Lançado por requireOwner() quando um funcionário tenta acessar algo de dono. */
export class AccessDeniedError extends Error {
  constructor() {
    super("Acesso negado: esta área é só do dono do restaurante.");
    this.name = "AccessDeniedError";
  }
}

export function loginUrl(nextPath?: string): string {
  return nextPath ? `/entrar?next=${encodeURIComponent(nextPath)}` : "/entrar";
}

export function redirectUrlFor(to: AccessRedirect, nextPath?: string): string {
  switch (to) {
    case "login":
      return loginUrl(nextPath);
    case "connection":
      return "/entrar?erro=conexao";
    case "disabled":
      // a rota encerra a sessão (só rota de servidor grava cookie) e volta para /entrar
      return "/entrar/encerrar?motivo=desativada";
  }
}
