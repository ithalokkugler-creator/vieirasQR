import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  AccessDeniedError,
  checkAccess,
  redirectUrlFor,
  type AccessResult,
  type RequiredRole,
} from "./access";
import { loadSessionState, type AppSession, type SessionState } from "./session-state";

/**
 * Camada de sessão do servidor. Usar nas páginas e nas Server Actions da área da equipe.
 *
 * Cache Components: isto lê cookies, então só pode rodar em tempo de requisição, dentro de um
 * <Suspense> (veja as páginas em src/app/(painel)). O React `cache` só evita repetir a leitura
 * dentro da MESMA requisição; nada aqui vai para um cache compartilhado.
 */
export const getSessionState = cache(async (): Promise<SessionState> => {
  // Só em tempo de requisição: o supabase-js lê o relógio (Date.now) para saber se o token venceu, e com
  // partialPrefetching o Next também renderiza esta rota num "prerender de execução" que já enxerga os
  // cookies. Sem isto, o relógio seria lido durante um prerender e o Next acusa
  // blocking-prerender-current-time. connection() faz a renderização esperar a requisição de verdade.
  await connection();
  const supabase = await createSupabaseServerClient();
  return loadSessionState(supabase);
});

/** Sessão completa ({ usuário, perfil, restaurante }) ou nulo se não houver acesso. */
export async function getAppSession(): Promise<AppSession | null> {
  const state = await getSessionState();
  return state.status === "ok" ? state.session : null;
}

async function evaluate(required: RequiredRole): Promise<AccessResult> {
  return checkAccess(await getSessionState(), required);
}

async function requireAccess(required: RequiredRole, nextPath?: string): Promise<AppSession> {
  const result = await evaluate(required);
  if (result.kind === "redirect") redirect(redirectUrlFor(result.to, nextPath));
  if (result.kind === "denied") throw new AccessDeniedError();
  return result.session;
}

/**
 * Exige funcionário ativo (staff ou owner). Sem acesso, redireciona (nunca devolve).
 * @param nextPath caminho para voltar depois de entrar (as páginas protegidas já passam pelo proxy,
 *                 que faz isso; serve de reserva)
 */
export async function requireStaff(nextPath?: string): Promise<AppSession> {
  return requireAccess("staff", nextPath);
}

/**
 * Exige acesso à gestão do cardápio (dono ou funcionário com delegação ativa). Sem sessão,
 * redireciona. Funcionário sem delegação: lança AccessDeniedError.
 */
export async function requireMenuAccess(nextPath?: string): Promise<AppSession> {
  return requireAccess("menu", nextPath);
}

/**
 * Exige acesso à gestão de mesas e QR (dono ou funcionário com delegação ativa). Sem sessão,
 * redireciona. Funcionário sem delegação: lança AccessDeniedError.
 */
export async function requireTablesQrAccess(nextPath?: string): Promise<AppSession> {
  return requireAccess("tables_qr", nextPath);
}

/**
 * Exige dono ativo. Sem sessão, redireciona. Funcionário logado: lança AccessDeniedError
 * (a página mostra "Acesso negado"; uma Server Action deixa o erro subir).
 */
export async function requireOwner(nextPath?: string): Promise<AppSession> {
  return requireAccess("owner", nextPath);
}
