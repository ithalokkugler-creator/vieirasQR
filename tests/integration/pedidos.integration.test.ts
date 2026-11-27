import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  handleCancelarPedido,
  handleGetPedido,
  handlePostChamado,
  handlePostPedido,
  type HandlerDeps,
} from "@/lib/pedidos/handlers";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { painelVivo } from "../apoio/painel-vivo";
import { avisos, conectar, siteNoAr, type Ambiente } from "./ambiente";

/**
 * Integração contra o Supabase LOCAL de verdade: as 6 funções de banco, o cliente validado por
 * contrato (servico.ts) e os handlers das rotas, juntos. Sem simulação.
 *
 * Pré-requisito: `npx supabase start` com o seed aplicado (`npx supabase db reset`). Sem o
 * Supabase no ar, tudo se pula com um aviso. Ao final, rode `npx supabase db reset` para limpar.
 * (Os testes também apagam o que criam, mas o reset é o jeito certo de zerar tudo.)
 *
 * Cada cenário usa a sua mesa e aparelhos novos, para os limites (3 pendentes por aparelho,
 * 6 pedidos por mesa a cada 10 min) não atrapalharem repetições do conjunto.
 */

const env: Ambiente | null = await conectar();
const HOST = "cardapio.teste.local";
const SITE = `https://${HOST}`;

let deps: HandlerDeps;
let restaurantId: string;
const tokens: Record<number, string> = {};
const productId: Record<string, string> = {};
const createdClients = new Set<string>();

const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";
const HEINEKEN = "Heineken long neck";

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { host: HOST, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${SITE}${path}`, { headers: { host: HOST, ...headers } });

const newClient = () => {
  const id = randomUUID();
  createdClients.add(id);
  return id;
};

async function placeViaRoute(
  table: number,
  options: {
    client?: string;
    key?: string;
    items?: { product_id: string; quantity: number }[];
    headers?: Record<string, string>;
  } = {},
) {
  const client = options.client ?? newClient();
  const res = await handlePostPedido(
    post(
      "/api/pedidos",
      {
        token: tokens[table],
        client_id: client,
        idempotency_key: options.key ?? randomUUID(),
        items: options.items ?? [{ product_id: productId[BRAHMA], quantity: 2 }],
      },
      options.headers,
    ),
    deps,
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body, client };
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
    .select("number, qr_token")
    .eq("restaurant_id", restaurantId);
  for (const t of tables.data ?? []) tokens[t.number] = t.qr_token;
  const products = await env.admin
    .from("products")
    .select("id, name")
    .eq("restaurant_id", restaurantId);
  for (const p of products.data ?? []) productId[p.name] = p.id;
});

// O seed exige painel vivo (require_live_panel = true): grava um batimento recente antes de cada teste.
beforeEach(async () => {
  if (env) await painelVivo(env.admin);
});

afterAll(async () => {
  if (!env) return;
  // Apaga o que os testes criaram (itens saem junto, em cascata). O reset do banco é a limpeza completa.
  const clients = [...createdClients];
  if (clients.length > 0) {
    await env.admin.from("orders").delete().in("client_id", clients);
    await env.admin.from("service_calls").delete().in("client_id", clients);
  }
  await env.admin
    .from("restaurants")
    .update({ ordering_paused_until: null })
    .eq("id", restaurantId);
  await env.admin.from("products").update({ is_available: true }).eq("restaurant_id", restaurantId);
});

// Sempre roda (e passa): é o que deixa o aviso de pulo visível quando o ambiente não está de pé.
it("pré-requisitos: Supabase local no ar (se não, os testes de integração se pulam com aviso)", () => {
  for (const message of avisos) console.warn(message);
  if (env)
    console.info("[integração] Supabase local acessível: rodando contra o banco de verdade.");
  expect(true).toBe(true);
});

describe.skipIf(!env)("integração com o Supabase local", () => {
  it("cardápio por token: mesa, estado de aceitação e cardápio em categorias", async () => {
    const table = await env!.service.getTableByToken(tokens[1]);
    expect(table).toMatchObject({
      ok: true,
      restaurant_id: restaurantId,
      restaurant_name: "Vieiras",
      table_number: 1,
      ordering: { accepting: true },
    });

    const menu = await env!.service.getMenu(restaurantId);
    expect(menu.ok).toBe(true);
    if (menu.ok) {
      expect(menu.restaurant).toMatchObject({
        name: "Vieiras",
        service_fee_percent: 10,
        notice: null,
      });
      expect(menu.categories).toHaveLength(11);
      expect(menu.categories.reduce((n, c) => n + c.products.length, 0)).toBe(24);
      expect(menu.categories[0].name).toBe("Cervejas");
    }

    expect(await env!.service.getTableByToken("AAAAAAAAAAAA")).toEqual({
      ok: false,
      code: "mesa_invalida",
      reason: "nao_encontrada",
    });
    expect(await env!.service.getMenu(randomUUID())).toEqual({ ok: false, code: "nao_encontrado" });
  });

  it("pedido feliz pela rota: 201, total do banco e acompanhamento", async () => {
    const { res, body, client } = await placeViaRoute(2, {
      items: [
        { product_id: productId[BRAHMA], quantity: 2 },
        { product_id: productId[COCA], quantity: 1 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({ table_number: 2, total_cents: 2 * 1400 + 750 });
    expect(Number.isInteger(body.daily_number)).toBe(true);

    const status = await handleGetPedido(
      get(`/api/pedidos/${body.public_id}`),
      String(body.public_id),
      deps,
    );
    expect(status.status).toBe(200);
    const statusBody = (await status.json()) as Record<string, unknown>;
    expect(statusBody).toMatchObject({
      status: "pending",
      table_number: 2,
      total_cents: 3550,
      items: [
        { name: BRAHMA, quantity: 2 },
        { name: COCA, quantity: 1 },
      ],
    });
    expect(JSON.stringify(statusBody)).not.toContain(client);
    expect(statusBody).not.toHaveProperty("ok");
  });

  it("repetição do mesmo envio: 200 e o mesmo pedido, sem duplicar", async () => {
    const key = randomUUID();
    const first = await placeViaRoute(3, { key });
    const again = await placeViaRoute(3, { key, client: first.client });
    expect(first.res.status).toBe(201);
    expect(again.res.status).toBe(200);
    expect(again.body).toEqual(first.body);

    const rows = await env!.admin
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("idempotency_key", key);
    expect(rows.count).toBe(1);

    // outro aparelho com a mesma chave não recebe o pedido alheio
    const stolen = await placeViaRoute(3, { key });
    expect(stolen.res.status).toBe(422);
    expect(stolen.body).not.toHaveProperty("public_id");
  });

  it("bebida esgotada: 409 com o nome e o texto para o cliente", async () => {
    await env!.admin.from("products").update({ is_available: false }).eq("id", productId[HEINEKEN]);
    try {
      const { res, body } = await placeViaRoute(4, {
        items: [
          { product_id: productId[BRAHMA], quantity: 1 },
          { product_id: productId[HEINEKEN], quantity: 1 },
        ],
      });
      expect(res.status).toBe(409);
      expect(body).toMatchObject({
        code: "esgotado",
        message: "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
        items: [{ product_id: productId[HEINEKEN], name: HEINEKEN }],
      });

      // o cardápio (get_menu) mostra a bebida marcada como esgotada
      const menu = await env!.service.getMenu(restaurantId);
      const heineken = menu.ok
        ? menu.categories.flatMap((c) => c.products).find((p) => p.id === productId[HEINEKEN])
        : undefined;
      expect(heineken?.is_available).toBe(false);
    } finally {
      await env!.admin
        .from("products")
        .update({ is_available: true })
        .eq("id", productId[HEINEKEN]);
    }
  });

  it("quantidade 0 e 21: 422 com a mensagem do banco", async () => {
    for (const quantity of [0, 21]) {
      const { res, body } = await placeViaRoute(5, {
        items: [{ product_id: productId[BRAHMA], quantity }],
      });
      expect(res.status).toBe(422);
      expect(body).toMatchObject({
        code: "pedido_invalido",
        reason: "quantidade_invalida",
        message: MESSAGES.quantidadeInvalida,
      });
    }
  });

  it("cancelamento: só o aparelho certo, só pendente, e é idempotente", async () => {
    const placed = await placeViaRoute(6);
    const id = String(placed.body.public_id);

    const wrong = await handleCancelarPedido(
      post(`/api/pedidos/${id}/cancelar`, { client_id: randomUUID() }),
      id,
      deps,
    );
    expect(wrong.status).toBe(404);

    const ok = await handleCancelarPedido(
      post(`/api/pedidos/${id}/cancelar`, { client_id: placed.client }),
      id,
      deps,
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "cancelled", replayed: false });

    const again = await handleCancelarPedido(
      post(`/api/pedidos/${id}/cancelar`, { client_id: placed.client }),
      id,
      deps,
    );
    expect(await again.json()).toEqual({ status: "cancelled", replayed: true });

    const status = await handleGetPedido(get(`/api/pedidos/${id}`), id, deps);
    expect(await status.json()).toMatchObject({
      status: "cancelled",
      cancelled_by: "client",
      cancel_reason: null,
    });

    // pedido que o balcão já começou a preparar não cancela mais
    const second = await placeViaRoute(7);
    const secondId = String(second.body.public_id);
    await env!.admin
      .from("orders")
      .update({ status: "preparing", accepted_at: new Date().toISOString() })
      .eq("public_id", secondId);
    const blocked = await handleCancelarPedido(
      post(`/api/pedidos/${secondId}/cancelar`, { client_id: second.client }),
      secondId,
      deps,
    );
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({
      code: "nao_cancelavel",
      message: MESSAGES.naoCancelavelPreparando,
    });
  });

  it("pedido inexistente e id que não é uuid: 404", async () => {
    const missing = await handleGetPedido(get(`/api/pedidos/${randomUUID()}`), randomUUID(), deps);
    expect(missing.status).toBe(404);
    const bad = await handleGetPedido(get("/api/pedidos/abc"), "abc", deps);
    expect(bad.status).toBe(404);
  });

  it("chamado: 201 ao criar, 200 e o mesmo chamado na repetição", async () => {
    const call = (kind: string) =>
      handlePostChamado(
        post("/api/chamados", { token: tokens[8], client_id: newClient(), kind }),
        deps,
      );

    const first = await call("waiter");
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({
      kind: "waiter",
      table_number: 8,
      already_open: false,
      message: "Pronto! Um atendente já vem até a Mesa 8.",
    });
    const again = await call("waiter");
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ already_open: true });

    const bill = await call("bill");
    expect(bill.status).toBe(201);

    const rows = await env!.admin
      .from("service_calls")
      .select("id", { count: "exact", head: true })
      .eq("status", "open");
    expect(rows.count).toBeGreaterThanOrEqual(2);

    const invalid = await handlePostChamado(
      post("/api/chamados", { token: "AAAAAAAAAAAA", client_id: newClient(), kind: "waiter" }),
      deps,
    );
    expect(invalid.status).toBe(404);
  });

  it("restaurante com pedidos pausados: 409 com a mensagem do balcão e paused_until", async () => {
    const until = new Date(Date.now() + 10 * 60_000).toISOString();
    await env!.admin
      .from("restaurants")
      .update({ ordering_paused_until: until })
      .eq("id", restaurantId);
    try {
      const table = await env!.service.getTableByToken(tokens[9]);
      expect(table.ok && table.ordering).toMatchObject({ accepting: false, reason: "pausado" });

      const { res, body } = await placeViaRoute(9);
      expect(res.status).toBe(409);
      expect(body).toMatchObject({
        code: "pedidos_fechados",
        reason: "pausado",
        message: "No momento, peça direto com o atendente.",
      });
      expect(Date.parse(String(body.paused_until))).toBe(Date.parse(until));
    } finally {
      await env!.admin
        .from("restaurants")
        .update({ ordering_paused_until: null })
        .eq("id", restaurantId);
    }
  });

  it("fora do horário: a mensagem usa o horário no fuso do restaurante", async () => {
    // abre todos os dias às 18:00 e fecha às 19:00: fora disso, "abrem às 18h" (hoje) ou "amanhã às 18h"
    const hours = Object.fromEntries(
      ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [
        d,
        [{ open: "18:00", close: "19:00" }],
      ]),
    );
    await env!.admin.from("restaurants").update({ opening_hours: hours }).eq("id", restaurantId);
    try {
      const localHour = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Sao_Paulo",
          hour: "numeric",
          hourCycle: "h23",
        }).format(new Date()),
      );
      if (localHour === 18) return; // aberto agora: nada a verificar neste instante
      const { res, body } = await placeViaRoute(10);
      expect(res.status).toBe(409);
      expect(body).toMatchObject({ code: "pedidos_fechados", reason: "fora_do_horario" });
      const expected =
        localHour < 18
          ? "Pedidos pelo celular abrem às 18h"
          : "Pedidos pelo celular abrem amanhã às 18h";
      expect(body.message).toBe(expected);
    } finally {
      await env!.admin.from("restaurants").update({ opening_hours: null }).eq("id", restaurantId);
    }
  });

  it("Origin estranho: 403 e nada é gravado; o do próprio site passa", async () => {
    const before = await env!.admin.from("orders").select("id", { count: "exact", head: true });

    const blocked = await placeViaRoute(11, {
      headers: { origin: "https://site-malvado.example" },
    });
    expect(blocked.res.status).toBe(403);
    expect(blocked.body).toMatchObject({ code: "origem_invalida" });

    const after = await env!.admin.from("orders").select("id", { count: "exact", head: true });
    expect(after.count).toBe(before.count);

    const allowed = await placeViaRoute(11, { headers: { origin: SITE } });
    expect(allowed.res.status).toBe(201);
  });
});

// ---------------------------------------------------------------------------------------
// Camada HTTP de verdade: precisa do site no ar (npm run dev ou npm run start) além do Supabase.
// ---------------------------------------------------------------------------------------
const APP_URL = process.env.INTEGRATION_APP_URL ?? "http://localhost:3000";
const appUp = env ? await siteNoAr(APP_URL) : false;
if (env && !appUp) {
  avisos.push(
    `[integração] Testes HTTP PULADOS: o site não respondeu em ${APP_URL}. ` +
      "Suba com `npm run dev` (ou `npm run build && npm run start`) e rode de novo; " +
      "para outra porta, defina INTEGRATION_APP_URL.",
  );
}

describe.skipIf(!env || !appUp)("integração HTTP com o site no ar", () => {
  const json = { "content-type": "application/json" };

  it("POST /api/pedidos de verdade: 201, cabeçalhos sem cache, e acompanhamento por GET", async () => {
    const client = newClient();
    const res = await fetch(`${APP_URL}/api/pedidos`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        token: tokens[12],
        client_id: client,
        idempotency_key: randomUUID(),
        items: [{ product_id: productId[BRAHMA], quantity: 1 }],
      }),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { public_id: string; table_number: number };
    expect(body.table_number).toBe(12);

    const status = await fetch(`${APP_URL}/api/pedidos/${body.public_id}`);
    expect(status.status).toBe(200);
    expect(status.headers.get("cache-control")).toBe("no-store");
    expect(await status.json()).toMatchObject({ status: "pending", table_number: 12 });
  });

  it("Origin de outro site: 403 e nada gravado", async () => {
    const before = await env!.admin.from("orders").select("id", { count: "exact", head: true });
    const res = await fetch(`${APP_URL}/api/pedidos`, {
      method: "POST",
      headers: { ...json, origin: "https://site-malvado.example" },
      body: JSON.stringify({
        token: tokens[12],
        client_id: newClient(),
        idempotency_key: randomUUID(),
        items: [{ product_id: productId[BRAHMA], quantity: 1 }],
      }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "origem_invalida" });
    const after = await env!.admin.from("orders").select("id", { count: "exact", head: true });
    expect(after.count).toBe(before.count);
  });

  it("corpo de mais de 8 KB: 413; método errado: 405", async () => {
    const big = await fetch(`${APP_URL}/api/pedidos`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ note: "a".repeat(9000) }),
    });
    expect(big.status).toBe(413);
    const wrongMethod = await fetch(`${APP_URL}/api/pedidos`);
    expect(wrongMethod.status).toBe(405);
  });

  it("página /m/<token do seed> mostra o cardápio e um token inventado mostra 'não reconhecemos'", async () => {
    const ok = await fetch(`${APP_URL}/m/${tokens[1]}`);
    expect(ok.status).toBe(200);
    // o React separa textos vizinhos com comentários HTML ("Mesa <!-- -->1")
    const html = (await ok.text()).replace(/<!--.*?-->/g, "");
    expect(html).toContain("Vieiras");
    expect(html).toMatch(/MESA 1/); // o selo da mesa é em maiúsculas (topo-mesa.tsx)
    expect(html).toContain("Brahma 600 ml");
    expect(html).toContain("R$ 14,00");
    expect(html).toContain("Cervejas");

    const invalid = await (await fetch(`${APP_URL}/m/AAAAAAAAAAAA`)).text();
    expect(invalid).toContain("Não reconhecemos este código. Chame um atendente, por favor.");
    expect(invalid).not.toContain("Brahma");

    const malformed = await (await fetch(`${APP_URL}/m/curto`)).text();
    expect(malformed).toContain("Não reconhecemos este código. Chame um atendente, por favor.");
  });
});
