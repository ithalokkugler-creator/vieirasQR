import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PanelSnapshot } from "./contratos";
import { createBalcaoService, rpcDoUsuario } from "./servico";

/**
 * Leitura do painel no SERVIDOR, para a primeira renderização de /balcao: `get_panel_snapshot()`
 * com o cliente Supabase do USUÁRIO (cookies de sessão, chave publishable, a RLS e a conferência de
 * "funcionário ativo" valem). Nunca usa a chave secret: a função nem é executável por ela.
 *
 * Devolve nulo se não foi possível ler (banco fora do ar, acesso negado): a página mostra o painel
 * vazio e o navegador refaz a leitura sozinho (rebusca), então uma falha aqui não derruba a tela.
 */
export async function lerRetratoDoPainel(): Promise<PanelSnapshot | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const resultado = await createBalcaoService(rpcDoUsuario(supabase)).getPanelSnapshot();
    return resultado.ok ? resultado : null;
  } catch {
    return null;
  }
}
