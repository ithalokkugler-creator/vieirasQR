import { existsSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/database.types";

/**
 * Ambiente dos testes ponta a ponta: lê o .env.local (as mesmas variáveis do app) e entrega um
 * cliente admin do Supabase LOCAL, para preparar e conferir o banco (tokens das mesas, esgotar
 * uma bebida, ler o pedido gravado). Recusa qualquer URL que não seja local.
 */
const ENV_FILE = path.resolve(process.cwd(), ".env.local");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const LOCAL_URL_PATTERN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

export function supabaseLocal() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    throw new Error("Faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SECRET_KEY no .env.local.");
  }
  if (!LOCAL_URL_PATTERN.test(url)) {
    throw new Error(
      `${url} não é um Supabase local: os testes e2e só rodam contra 127.0.0.1 ou localhost.`,
    );
  }
  return { url, admin: createClient<Database>(url, secret, { auth: { persistSession: false } }) };
}

export type Admin = SupabaseClient<Database>;

export const RESTAURANTE_SLUG = "vieiras";

export type Dados = {
  restaurantId: string;
  /** número da mesa -> token do QR */
  tokens: Record<number, string>;
  /** nome da bebida -> id */
  produtos: Record<string, string>;
};

export async function carregarDados(admin: Admin): Promise<Dados> {
  const restaurante = await admin
    .from("restaurants")
    .select("id")
    .eq("slug", RESTAURANTE_SLUG)
    .single();
  if (restaurante.error) throw restaurante.error;
  const restaurantId = restaurante.data.id;

  const mesas = await admin
    .from("tables")
    .select("number, qr_token")
    .eq("restaurant_id", restaurantId);
  const produtos = await admin
    .from("products")
    .select("id, name")
    .eq("restaurant_id", restaurantId);
  if (mesas.error || produtos.error) throw mesas.error ?? produtos.error;

  return {
    restaurantId,
    tokens: Object.fromEntries(mesas.data.map((m) => [m.number, m.qr_token])),
    produtos: Object.fromEntries(produtos.data.map((p) => [p.name, p.id])),
  };
}

/** Apaga os pedidos (e os itens, faltas, fichas e comandas) das mesas dos testes: zera também os limites por mesa. */
export async function limparPedidos(admin: Admin, restaurantId: string, mesas: number[]) {
  const tables = await admin
    .from("tables")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .in("number", mesas);
  const ids = (tables.data ?? []).map((t) => t.id);
  if (ids.length === 0) return;
  await admin.from("missing_item_reports").delete().in("table_id", ids);
  await admin.from("orders").delete().in("table_id", ids);
  await admin.from("service_calls").delete().in("table_id", ids);
  await admin.from("session_tabs").delete().in("table_id", ids);
  await admin.from("table_sessions").delete().in("table_id", ids);
}

/**
 * O balcão, simulado direto no banco (o painel real é da etapa 3): muda o estado de um pedido do jeito
 * que o painel mudaria, para os testes verem a tela do cliente reagir.
 */
export function balcao(admin: Admin) {
  const alterar = async (
    publicId: string,
    campos: Database["public"]["Tables"]["orders"]["Update"],
  ) => {
    const resultado = await admin.from("orders").update(campos).eq("public_id", publicId);
    if (resultado.error) throw resultado.error;
  };
  const agora = () => new Date().toISOString();
  return {
    preparar: (publicId: string) =>
      alterar(publicId, { status: "preparing", accepted_at: agora() }),
    entregar: (publicId: string) =>
      alterar(publicId, { status: "delivered", delivered_at: agora() }),
    cancelar: (publicId: string, motivo: string | null) =>
      alterar(publicId, {
        status: "cancelled",
        cancelled_at: agora(),
        cancel_reason: motivo,
        cancelled_by: "staff",
      }),
    /** Faz o pedido parecer feito há `ms` milissegundos (para o aviso de demora). */
    atrasar: (publicId: string, ms: number) =>
      alterar(publicId, { created_at: new Date(Date.now() - ms).toISOString() }),
  };
}
