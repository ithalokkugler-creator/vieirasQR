import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getPublicEnv } from "@/lib/env";

let browserClient: SupabaseClient<Database> | undefined;

type HeartbeatListener = (status: string, latencyMs?: number) => void;
const heartbeatListeners = new Set<HeartbeatListener>();

/**
 * Ouve o batimento interno do Realtime (status "sent", "ok", "error", "timeout"). O painel do balcão
 * usa para checar o canal na hora quando o batimento falha. Devolve a função que cancela.
 */
export function onRealtimeHeartbeat(listener: HeartbeatListener): () => void {
  heartbeatListeners.add(listener);
  return () => heartbeatListeners.delete(listener);
}

/**
 * Cliente do navegador (chave publishable). Um só por aba. Hoje só o painel do balcão o usa (leitura
 * do retrato, batimento e canal privado); as telas do cliente não importam este arquivo.
 *
 * Opções do Realtime (seção 11.4 da preparação, supabase-js 2.119.0 / realtime-js 2.119.0):
 *   worker: true            o batimento do soquete sai de um Web Worker, que o navegador não estrangula
 *                           em aba de fundo (um setTimeout da página seria atrasado e o servidor
 *                           derrubaria a conexão sem o painel perceber). Cria um Worker a partir de um
 *                           Blob: se um dia houver CSP, precisa de `worker-src blob:`.
 *   heartbeatCallback       recebe "sent" | "ok" | "error" | "timeout" (e "disconnected", que o
 *                           realtime-js 2.119.0 filtra antes de chegar aqui). Repassa aos ouvintes.
 */
export function getSupabaseBrowserClient(): SupabaseClient<Database> {
  if (!browserClient) {
    const { supabaseUrl, supabasePublishableKey } = getPublicEnv();
    browserClient = createBrowserClient<Database>(supabaseUrl, supabasePublishableKey, {
      realtime: {
        worker: true,
        heartbeatCallback: (status, latency) => {
          for (const listener of [...heartbeatListeners]) listener(status, latency);
        },
      },
    });
  }
  return browserClient;
}
