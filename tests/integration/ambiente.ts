import { existsSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createPedidosService, type PedidosService, type RpcCall } from "@/lib/pedidos/servico";

/**
 * Ambiente dos testes de integração: lê o .env.local (mesmas variáveis do app) e verifica se o
 * Supabase local está no ar. Não sobe nada.
 */

const ENV_FILE = path.resolve(process.cwd(), ".env.local");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;

export const LOCAL_URL_PATTERN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

/** Avisos de pulo: o vitest não mostra console de arquivo todo pulado, então o teste de pré-requisito os imprime. */
export const avisos: string[] = [];
function aviso(message: string) {
  avisos.push(message);
}

export type Ambiente = {
  admin: SupabaseClient<Database>;
  service: PedidosService;
};

/**
 * Devolve o ambiente, ou nulo (com um aviso claro) se o Supabase local não estiver acessível.
 * Recusa qualquer URL que não seja local: estes testes escrevem no banco.
 */
export async function conectar(): Promise<Ambiente | null> {
  if (!url || !secretKey) {
    aviso(
      "[integração] PULADO: faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SECRET_KEY no .env.local.",
    );
    return null;
  }
  if (!LOCAL_URL_PATTERN.test(url)) {
    aviso(
      `[integração] PULADO: ${url} não é um Supabase local. Estes testes só rodam contra 127.0.0.1 ou localhost.`,
    );
    return null;
  }

  try {
    const response = await fetch(`${url}/rest/v1/`, {
      headers: { apikey: secretKey },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    aviso(
      `[integração] PULADO: o Supabase local não respondeu em ${url} (${(error as Error).message}). ` +
        "Suba com `npx supabase start` (Docker ligado) e rode de novo.",
    );
    return null;
  }

  const admin = createClient<Database>(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const call: RpcCall = async (fn, args) => {
    const { data, error } = await admin.rpc(fn, args as never);
    return { data, error: error ? { message: error.message, code: error.code } : null };
  };
  return { admin, service: createPedidosService(call) };
}

/** O site (next dev ou next start) está no ar? Só então os testes HTTP rodam. */
export async function siteNoAr(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(baseUrl, { signal: AbortSignal.timeout(3000) });
    await response.arrayBuffer();
    return true;
  } catch {
    return false;
  }
}
