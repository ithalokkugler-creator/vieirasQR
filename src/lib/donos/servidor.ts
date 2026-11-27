import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isDelegationActive } from "@/lib/auth/routes";
import type { Database } from "@/lib/database.types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { MembroDaEquipe } from "./contratos";
import { horaDaVirada, type ConfiguracoesDoBar } from "./formularios";
import { createDonosService, rpcDoDono } from "./servico";

/**
 * Leituras da equipe e das configurações no SERVIDOR, com o cliente Supabase do USUÁRIO (cookies de
 * sessão, chave publishable): a RLS e a conferência de dono do banco valem. Nunca usa a chave secret.
 * Erro de banco LANÇA: a página mostra a mensagem de falha (não há "tela vazia" enganosa).
 */

export type LeituraDaEquipe =
  { ok: true; membros: MembroDaEquipe[] } | { ok: false; code: "somente_dono" | "sem_permissao" };

export async function lerEquipe(client?: SupabaseClient<Database>): Promise<LeituraDaEquipe> {
  const supabase = client ?? (await createSupabaseServerClient());
  const r = await createDonosService(rpcDoDono(supabase)).listTeam();
  if (!r.ok) {
    if (r.code === "somente_dono" || r.code === "sem_permissao") return { ok: false, code: r.code };
    throw new Error("Não foi possível ler a equipe.");
  }
  return { ok: true, membros: r.members };
}

export async function lerConfiguracoes(
  client?: SupabaseClient<Database>,
): Promise<ConfiguracoesDoBar> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("restaurants")
    .select("name, business_day_cutoff, warn_after_s, late_after_s, simple_mode")
    .limit(1)
    .single();
  if (error) {
    console.error(`[donos] leitura das configurações: erro do banco (${error.code})`);
    throw new Error("Não foi possível ler as configurações.");
  }
  return {
    nome: data.name,
    virada: horaDaVirada(data.business_day_cutoff),
    atencaoSegundos: data.warn_after_s,
    atrasoSegundos: data.late_after_s,
    modoSimples: data.simple_mode,
  };
}

export type EstadoDelegacao = {
  timezone: string;
  menu: { liberado: boolean; ate: string | null };
  tablesQr: { liberado: boolean; ate: string | null };
};

/** Lê o estado atual das delegações temporárias de cardápio e mesas/QR para o balcão. */
export async function lerDelegacoes(client?: SupabaseClient<Database>): Promise<EstadoDelegacao> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("restaurants")
    .select(
      "timezone, staff_can_manage_menu, staff_menu_access_until, staff_can_manage_tables_qr, staff_tables_qr_access_until",
    )
    .limit(1)
    .single();
  if (error) {
    console.error(`[donos] leitura das permissões do balcão: erro do banco (${error.code})`);
    throw new Error("Não foi possível ler as permissões do balcão.");
  }
  const menuLiberado = isDelegationActive(data.staff_can_manage_menu, data.staff_menu_access_until);
  const tablesQrLiberado = isDelegationActive(
    data.staff_can_manage_tables_qr,
    data.staff_tables_qr_access_until,
  );
  return {
    timezone: data.timezone,
    menu: {
      liberado: menuLiberado,
      ate: menuLiberado ? data.staff_menu_access_until : null,
    },
    tablesQr: {
      liberado: tablesQrLiberado,
      ate: tablesQrLiberado ? data.staff_tables_qr_access_until : null,
    },
  };
}
