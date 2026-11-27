import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../src/lib/database.types";

/**
 * Painel vivo para os testes (integração e e2e).
 *
 * O seed deixa `require_live_panel = true`: o cardápio só aceita pedidos se o painel do balcão
 * bateu nos últimos 2 minutos. Os testes não têm painel, então gravam um batimento recente ANTES de
 * cada teste (a regra continua ligada e valendo; quem testa a regra desliga o batimento de
 * propósito). Cada teste dura bem menos de 2 minutos, então um batimento no começo basta.
 */
export type AdminClient = SupabaseClient<Database>;

export async function painelVivo(admin: AdminClient, slug = "vieiras"): Promise<void> {
  const { error } = await admin
    .from("restaurants")
    .update({ require_live_panel: true, panel_last_seen_at: new Date().toISOString() })
    .eq("slug", slug);
  if (error) throw new Error(`Não consegui gravar o batimento do painel: ${error.message}`);
}

/** Painel "desligado": sem batimento nenhum (a regra continua ligada). */
export async function painelSemBatimento(admin: AdminClient, slug = "vieiras"): Promise<void> {
  const { error } = await admin
    .from("restaurants")
    .update({ require_live_panel: true, panel_last_seen_at: null })
    .eq("slug", slug);
  if (error) throw new Error(`Não consegui limpar o batimento do painel: ${error.message}`);
}
