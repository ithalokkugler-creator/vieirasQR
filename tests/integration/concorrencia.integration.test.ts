import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handlePostPedido, type HandlerDeps } from "@/lib/pedidos/handlers";
import { painelVivo } from "../apoio/painel-vivo";
import { avisos, conectar, type Ambiente } from "./ambiente";

/**
 * Concorrência de verdade: vários POST /api/pedidos AO MESMO TEMPO contra o Supabase local.
 * O banco serializa os pedidos de um restaurante com uma trava (pg_advisory_xact_lock em
 * place_order), e é isso que estes testes cobram:
 *
 *   - números do dia distintos (e sem buraco) quando chegam muitos de uma vez;
 *   - a mesma chave de envio, enviada em paralelo, cria UM pedido só;
 *   - a cota por aparelho (3 pendentes) vale mesmo com os pedidos chegando juntos;
 *   - a cota por mesa (6 em 10 min) também.
 *
 * Pré-requisito: Supabase local no ar com o seed. Sem ele, tudo se pula com um aviso. Cada cenário
 * usa mesas próprias e apaga os pedidos delas antes e depois; o `npx supabase db reset` final é a
 * limpeza completa.
 */

const env: Ambiente | null = await conectar();
const HOST = "cardapio.teste.local";
const SITE = `https://${HOST}`;
const BRAHMA = "Brahma 600 ml";

let deps: HandlerDeps;
let restaurantId: string;
const tokens: Record<number, string> = {};
const tableIds: Record<number, string> = {};
let brahma: string;

/** Mesas usadas aqui (as outras suítes usam 1, 8, 9, 11 a 14). */
const MESAS_NUMEROS = [2, 3, 4, 5];
const MESA_CHAVE = 6;
const MESA_APARELHO = 7;
const MESA_COTA = 10;
const TODAS = [...MESAS_NUMEROS, MESA_CHAVE, MESA_APARELHO, MESA_COTA];

type Resposta = { status: number; body: Record<string, unknown> };

async function postPedido(
  mesa: number,
  options: { client?: string; key?: string } = {},
): Promise<Resposta & { client: string; key: string }> {
  const client = options.client ?? randomUUID();
  const key = options.key ?? randomUUID();
  const response = await handlePostPedido(
    new Request(`${SITE}/api/pedidos`, {
      method: "POST",
      headers: { host: HOST, "content-type": "application/json" },
      body: JSON.stringify({
        token: tokens[mesa],
        client_id: client,
        idempotency_key: key,
        items: [{ product_id: brahma, quantity: 1 }],
      }),
    }),
    deps,
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
    client,
    key,
  };
}

const contar = (respostas: Resposta[]) =>
  respostas.reduce<Record<number, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

async function limpar() {
  const ids = TODAS.map((n) => tableIds[n]).filter(Boolean);
  if (ids.length > 0) await env!.admin.from("orders").delete().in("table_id", ids);
}

beforeAll(async () => {
  if (!env) return;
  deps = { getService: () => env.service };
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
    tokens[t.number] = t.qr_token;
    tableIds[t.number] = t.id;
  }
  const product = await env.admin
    .from("products")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("name", BRAHMA)
    .single();
  brahma = product.data!.id;

  await limpar();
});

// O seed exige painel vivo (require_live_panel = true): grava um batimento recente antes de cada teste.
beforeEach(async () => {
  if (env) await painelVivo(env.admin);
});

afterAll(async () => {
  if (!env) return;
  await limpar();
});

it("pré-requisitos da concorrência: Supabase local no ar (se não, os testes se pulam com aviso)", () => {
  for (const message of avisos) console.warn(message);
  expect(true).toBe(true);
});

describe.skipIf(!env)("pedidos simultâneos contra o banco de verdade", () => {
  it("12 pedidos de uma vez, em 4 mesas: 12 números do dia distintos e sem buraco", async () => {
    const mesas = MESAS_NUMEROS.flatMap((n) => [n, n, n]); // 3 por mesa: ninguém estoura a cota
    const respostas = await Promise.all(mesas.map((mesa) => postPedido(mesa)));

    expect(contar(respostas)).toEqual({ 201: 12 });
    const numeros = respostas.map((r) => r.body.daily_number as number);
    expect(new Set(numeros).size).toBe(12);
    expect(Math.max(...numeros) - Math.min(...numeros)).toBe(11); // consecutivos, sem buraco

    // o que o banco guardou é o mesmo que as respostas disseram
    const ids = respostas.map((r) => r.body.public_id as string);
    expect(new Set(ids).size).toBe(12);
    const gravados = await env!.admin.from("orders").select("daily_number").in("public_id", ids);
    expect(new Set(gravados.data!.map((o) => o.daily_number)).size).toBe(12);
  });

  it("a mesma chave de envio em 10 envios simultâneos: UM pedido (201 uma vez, 200 nas repetições)", async () => {
    const client = randomUUID();
    const key = randomUUID();
    const respostas = await Promise.all(
      Array.from({ length: 10 }, () => postPedido(MESA_CHAVE, { client, key })),
    );

    expect(contar(respostas)).toEqual({ 201: 1, 200: 9 });
    expect(new Set(respostas.map((r) => r.body.public_id)).size).toBe(1);
    expect(new Set(respostas.map((r) => r.body.daily_number)).size).toBe(1);

    const gravados = await env!.admin.from("orders").select("id").eq("idempotency_key", key);
    expect(gravados.data).toHaveLength(1);
    const itens = await env!.admin
      .from("order_items")
      .select("quantity")
      .eq("order_id", gravados.data![0].id);
    expect(itens.data).toEqual([{ quantity: 1 }]); // e os itens também não foram duplicados
  });

  it("cota por aparelho: 8 envios de um mesmo aparelho ao mesmo tempo, só 3 entram", async () => {
    const client = randomUUID();
    const respostas = await Promise.all(
      Array.from({ length: 8 }, () => postPedido(MESA_APARELHO, { client })),
    );

    expect(contar(respostas)).toEqual({ 201: 3, 429: 5 });
    for (const recusa of respostas.filter((r) => r.status === 429)) {
      expect(recusa.body).toMatchObject({ code: "muitos_pedidos", reason: "aparelho" });
      expect(recusa.body.message).toBe(
        "Você já tem pedidos esperando. Aguarde a chegada deles ou chame um atendente.",
      );
    }
    const pendentes = await env!.admin
      .from("orders")
      .select("id")
      .eq("client_id", client)
      .eq("status", "pending");
    expect(pendentes.data).toHaveLength(3);
  });

  it("cota por mesa: 10 aparelhos diferentes na mesma mesa ao mesmo tempo, só 6 entram", async () => {
    const respostas = await Promise.all(Array.from({ length: 10 }, () => postPedido(MESA_COTA)));

    expect(contar(respostas)).toEqual({ 201: 6, 429: 4 });
    for (const recusa of respostas.filter((r) => r.status === 429)) {
      expect(recusa.body).toMatchObject({ code: "muitos_pedidos", reason: "mesa" });
    }
    const gravados = await env!.admin
      .from("orders")
      .select("id")
      .eq("table_id", tableIds[MESA_COTA]);
    expect(gravados.data).toHaveLength(6);

    // os 6 que entraram têm números do dia distintos
    const numeros = respostas.filter((r) => r.status === 201).map((r) => r.body.daily_number);
    expect(new Set(numeros).size).toBe(6);
  });
});
