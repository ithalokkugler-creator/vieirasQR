import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getPublicEnv, parseSecretKey } from "@/lib/env";

/**
 * Cliente administrativo (chave SECRET): ignora a RLS. SÓ para o servidor e só para o que o servidor
 * precisa fazer em nome do sistema (place_order, convites etc., nas próximas etapas).
 * Ainda sem uso real nesta etapa. Nunca importe este arquivo de um Client Component:
 * o "server-only" acima faz o build falhar se isso acontecer.
 */
export function createSupabaseAdminClient(): SupabaseClient<Database> {
  const { supabaseUrl } = getPublicEnv();
  const secretKey = parseSecretKey(process.env);

  return createClient<Database>(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
