import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getSupabaseBrowserClient, onRealtimeHeartbeat } from "@/lib/supabase/client";
import {
  criarControladorPainel,
  type ClienteRealtimeLike,
  type ControladorPainel,
} from "./conexao";
import type { PanelSnapshot } from "./contratos";
import { agendadorEmWorker } from "./metronomo";
import { createBalcaoService, rpcDoUsuario } from "./servico";

/**
 * Liga o controlador do painel ao cliente Supabase do NAVEGADOR (sessão do usuário, chave
 * publishable). A leitura do retrato e o batimento vão direto do navegador ao Supabase (RPC com o
 * token do funcionário), sem passar por Server Action: assim o despacho "uma ação por vez" do Next
 * nunca atrasa uma rebusca nem um batimento.
 */

/** O SupabaseClient real, visto pela interface mínima que o controlador usa (e que os testes simulam). */
export function comoClienteRealtime(client: SupabaseClient<Database>): ClienteRealtimeLike {
  return client as unknown as ClienteRealtimeLike;
}

export function criarControladorDoNavegador(opcoes: {
  restaurantId: string;
  snapshotInicial: PanelSnapshot | null;
  papel?: "owner" | "staff";
}): ControladorPainel {
  let servico: ReturnType<typeof createBalcaoService> | null = null;
  const obterServico = () => {
    servico ??= createBalcaoService(rpcDoUsuario(getSupabaseBrowserClient()));
    return servico;
  };

  return criarControladorPainel({
    restaurantId: opcoes.restaurantId,
    snapshotInicial: opcoes.snapshotInicial,
    obterCliente: () => comoClienteRealtime(getSupabaseBrowserClient()),
    buscarSnapshot: (signal) => obterServico().getPanelSnapshot(signal),
    registrarBatimento: (signal) =>
      obterServico().recordPanelHeartbeat(signal, opcoes.papel === "owner"),
    agendador: agendadorEmWorker(),
    ouvirHeartbeatDoRealtime: onRealtimeHeartbeat,
  });
}
