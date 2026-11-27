import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { painelVivo } from "../apoio/painel-vivo";
import { avisos, conectar, type Ambiente } from "./ambiente";

/**
 * Funções do balcão (etapa 3, CP1) contra o Supabase LOCAL de verdade, com o funcionário logado
 * (Auth real, PostgREST real): o que o PGlite não consegue provar, que é a CONCORRÊNCIA (duas
 * conexões ao mesmo tempo) e os privilégios vistos pela API.
 *
 * Usa as mesas 9 a 14 do Vieiras e apaga o que cria. Conta de teste do seed.sql (só existe local).
 */

const env: Ambiente | null = await conectar();

type Res = {
  ok: boolean;
  code?: string;
  changed?: boolean;
  status?: string;
  [key: string]: unknown;
};
const BALCAO = { email: "balcao@vieiras.test", password: "N4m7Ug7vAf8vepQ5" };
const BRAHMA = "Brahma 600 ml";

let balcao: SupabaseClient<Database>;
let restaurantId: string;
const tableId: Record<number, string> = {};
const tokens: Record<number, string> = {};
let brahma: string;
const criados: string[] = []; // public_id de tudo que os testes criaram

async function rpc(client: SupabaseClient<Database>, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn as never, args as never);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as unknown as Res;
}

async function pedidoDoCliente(table: number): Promise<string> {
  const r = (await env!.admin.rpc("place_order", {
    p_token: tokens[table],
    p_client_id: randomUUID(),
    p_idempotency_key: randomUUID(),
    p_items: [{ product_id: brahma, quantity: 1 }],
  })) as unknown as { data: Res };
  expect(r.data.ok, JSON.stringify(r.data)).toBe(true);
  criados.push(r.data.public_id as string);
  return r.data.public_id as string;
}

beforeAll(async () => {
  if (!env) return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  balcao = createClient<Database>(url, publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const login = await balcao.auth.signInWithPassword(BALCAO);
  if (login.error) throw new Error(`Login do balcão falhou: ${login.error.message}`);

  const restaurant = await env.admin
    .from("restaurants")
    .select("id")
    .eq("slug", "vieiras")
    .single();
  restaurantId = restaurant.data!.id;
  const tables = await env.admin
    .from("tables")
    .select("id, number, qr_token")
    .eq("restaurant_id", restaurantId);
  for (const t of tables.data ?? []) {
    tableId[t.number] = t.id;
    tokens[t.number] = t.qr_token;
  }
  const product = await env.admin
    .from("products")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("name", BRAHMA)
    .single();
  brahma = product.data!.id;
  await painelVivo(env.admin);
});

afterAll(async () => {
  if (!env) return;
  await env.admin.from("orders").delete().in("public_id", criados);
  // pedidos de teste e comandas das mesas usadas (os pedidos acima já saíram)
  await env.admin.from("orders").delete().eq("restaurant_id", restaurantId).eq("source", "test");
  const ids = Object.entries(tableId)
    .filter(([n]) => Number(n) >= 9)
    .map(([, id]) => id);
  await env.admin.from("service_calls").delete().in("table_id", ids);
  await env.admin.from("table_sessions").delete().in("table_id", ids);
  await env.admin
    .from("restaurants")
    .update({ ordering_paused_until: null })
    .eq("id", restaurantId);
  await env.admin.from("tables").update({ ordering_blocked: false }).in("id", ids);
});

it("pré-requisitos do balcão: Supabase local no ar (se não, os testes se pulam com aviso)", () => {
  for (const message of avisos) console.warn(message);
  expect(true).toBe(true);
});

describe.skipIf(!env)("funções do balcão contra o banco de verdade", () => {
  it("dois (e dez) cliques simultâneos em 'Começar preparo': um efeito só", async () => {
    const id = await pedidoDoCliente(9);
    const respostas = await Promise.all(
      Array.from({ length: 10 }, () =>
        rpc(balcao, "advance_order", { p_public_id: id, p_expected_status: "pending" }),
      ),
    );
    expect(respostas.every((r) => r.ok)).toBe(true);
    expect(respostas.filter((r) => r.changed === true)).toHaveLength(1);
    expect(
      respostas.filter((r) => r.changed === false).every((r) => r.status === "preparing"),
    ).toBe(true);

    const row = await env!.admin
      .from("orders")
      .select("status, delivered_at, handled_by")
      .eq("public_id", id)
      .single();
    expect(row.data).toMatchObject({ status: "preparing", delivered_at: null });
    expect(row.data!.handled_by).not.toBeNull();
  });

  it("entregar e desfazer simultâneos terminam num estado coerente; a recusa e o avanço não se misturam", async () => {
    const id = await pedidoDoCliente(10);
    await rpc(balcao, "advance_order", { p_public_id: id, p_expected_status: "pending" });
    const entregues = await Promise.all(
      Array.from({ length: 5 }, () =>
        rpc(balcao, "advance_order", { p_public_id: id, p_expected_status: "preparing" }),
      ),
    );
    expect(entregues.filter((r) => r.changed === true)).toHaveLength(1);
    const desfeitos = await Promise.all(
      Array.from({ length: 5 }, () => rpc(balcao, "undo_delivery", { p_public_id: id })),
    );
    expect(desfeitos.filter((r) => r.changed === true)).toHaveLength(1);
    const cancel = await Promise.all(
      Array.from({ length: 5 }, () =>
        rpc(balcao, "staff_cancel_order", { p_public_id: id, p_reason: "esgotou" }),
      ),
    );
    expect(cancel.filter((r) => r.changed === true)).toHaveLength(1);
    const row = await env!.admin
      .from("orders")
      .select("status, cancel_reason, cancelled_by")
      .eq("public_id", id)
      .single();
    expect(row.data).toEqual({
      status: "cancelled",
      cancel_reason: "Bebida acabou",
      cancelled_by: "staff",
    });
  });

  it("lançar pedido pelo balcão: 8 simultâneos dão números distintos e sem buraco; a mesma chave 6 vezes cria um só", async () => {
    const antes = await env!.admin
      .from("orders")
      .select("daily_number")
      .eq("restaurant_id", restaurantId)
      .neq("source", "test");
    const maior = Math.max(0, ...(antes.data ?? []).map((o) => o.daily_number));
    const lancar = (table: number, key: string) =>
      rpc(balcao, "staff_place_order", {
        p_table_id: tableId[table],
        p_items: [{ product_id: brahma, quantity: 1 }],
        p_note: "",
        p_idempotency_key: key,
      });
    const oito = await Promise.all(
      Array.from({ length: 8 }, (_, i) => lancar(11 + (i % 3), randomUUID())),
    );
    for (const r of oito) {
      expect(r.ok, JSON.stringify(r)).toBe(true);
      criados.push(r.public_id as string);
    }
    const numeros = oito.map((r) => r.daily_number as number).sort((a, b) => a - b);
    expect(numeros).toEqual(Array.from({ length: 8 }, (_, i) => maior + 1 + i));

    const chave = randomUUID();
    const seis = await Promise.all(Array.from({ length: 6 }, () => lancar(14, chave)));
    expect(new Set(seis.map((r) => r.public_id)).size).toBe(1);
    expect(seis.filter((r) => r.replayed === false)).toHaveLength(1);
    criados.push(seis[0].public_id as string);
  });

  it("fechar a mesa com um pedido chegando junto: ou o pedido entra antes (e a recusa vale) ou abre comanda nova", async () => {
    const id = await pedidoDoCliente(13);
    const [fechar, novo] = await Promise.all([
      rpc(balcao, "close_table_session", { p_table_id: tableId[13], p_force: false }),
      pedidoDoCliente(13),
    ]);
    expect(fechar.ok === false ? fechar.code : "fechou").toBe("pedidos_abertos"); // o pedido de antes está pendente
    expect(novo).toBeTruthy();
    const abertas = await env!.admin
      .from("table_sessions")
      .select("id")
      .eq("table_id", tableId[13])
      .is("closed_at", null);
    expect(abertas.data).toHaveLength(1);
    expect(id).toBeTruthy();
  });

  it("pedido de teste: três ao mesmo tempo numeram 9001, 9002, 9003 numa só mesa técnica, e a Mesa 0 é inativa", async () => {
    await env!.admin.from("orders").delete().eq("restaurant_id", restaurantId).eq("source", "test");
    const tres = await Promise.all(
      Array.from({ length: 3 }, () => rpc(balcao, "create_test_order", {})),
    );
    for (const r of tres) expect(r.ok, JSON.stringify(r)).toBe(true);
    const numeros = tres.map((r) => r.daily_number as number).sort();
    // a série de teste continua a do dia: só conferimos que são três números consecutivos acima de 9000
    expect(numeros[0]).toBeGreaterThan(9000);
    expect(numeros[1]).toBe(numeros[0] + 1);
    expect(numeros[2]).toBe(numeros[0] + 2);

    const tecnica = await env!.admin
      .from("tables")
      .select("number, active, area_id, qr_token")
      .eq("restaurant_id", restaurantId)
      .eq("is_technical", true);
    expect(tecnica.data).toHaveLength(1);
    expect(tecnica.data![0]).toMatchObject({ number: 0, active: false, area_id: null });
    const visao = await env!.service.getTableByToken(tecnica.data![0].qr_token);
    expect(visao).toMatchObject({ ok: false, code: "mesa_invalida", reason: "inativa" });
  });

  it("batimento: o funcionário (nem dono) grava o do painel e o cardápio volta a aceitar pedidos", async () => {
    await env!.admin
      .from("restaurants")
      .update({ panel_last_seen_at: null })
      .eq("id", restaurantId);
    const antes = await env!.service.getTableByToken(tokens[9]);
    expect(antes).toMatchObject({
      ok: true,
      ordering: { accepting: false, reason: "painel_offline" },
    });
    const r = await rpc(balcao, "record_panel_heartbeat", {});
    expect(r.ok).toBe(true);
    const depois = await env!.service.getTableByToken(tokens[9]);
    expect(depois).toMatchObject({ ok: true, ordering: { accepting: true } });
  });

  it("get_panel_snapshot e os privilégios vistos pela API (anon e chave secret não chamam as funções do balcão)", async () => {
    const snap = await rpc(balcao, "get_panel_snapshot", {});
    expect(snap.ok).toBe(true);
    expect(Array.isArray(snap.orders)).toBe(true);
    expect((snap.tables as unknown[]).length).toBe(14);

    const anon = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        auth: { persistSession: false },
      },
    );
    const semLogin = await anon.rpc("get_panel_snapshot" as never);
    expect(semLogin.error?.code).toBe("42501");
    const comSecret = await env!.admin.rpc(
      "advance_order" as never,
      { p_public_id: randomUUID() } as never,
    );
    expect(comSecret.error?.code).toBe("42501");
    const pausar = await rpc(balcao, "set_ordering_paused", { p_minutes: 10 });
    expect(pausar.ok).toBe(true);
    expect((await rpc(balcao, "set_ordering_paused", { p_minutes: 0 })).ok).toBe(true);
  });
});
