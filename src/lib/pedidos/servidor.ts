import "server-only";

import type { Database } from "@/lib/database.types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createPedidosService, type PedidosService, type RpcCall } from "./servico";

/**
 * O cliente do servidor para as funções do pedido: chama as RPCs com o cliente ADMIN (chave secret,
 * papel service_role), o único que pode executá-las. Só roda no servidor ("server-only").
 * Cria o cliente a cada uso (é barato, sem sessão nem estado), inclusive dentro de funções
 * 'use cache': o cliente não lê cookies nem cabeçalhos.
 */
export function getPedidosService(): PedidosService {
  const admin = createSupabaseAdminClient();
  const call: RpcCall = async (fn: keyof Database["public"]["Functions"], args) => {
    const { data, error } = await admin.rpc(fn, args as never);
    return { data, error: error ? { message: error.message, code: error.code } : null };
  };
  return createPedidosService(call);
}
