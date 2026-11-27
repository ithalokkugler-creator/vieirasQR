import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCancelarPedido,
  handleGetComanda,
  handleGetPedido,
  handlePostChamado,
  handlePostComandaApelido,
  handlePostComandaFaltando,
  handlePostPedido,
  type HandlerDeps,
} from "./handlers";
import { MESSAGES } from "./mensagens";
import { PedidosInternalError, type PedidosService } from "./servico";

const HOST = "cardapio.vieiras.example";
const TOKEN = "ukuXTF3fVuiS";
const CLIENT = "44444444-4444-4444-8444-444444444444";
const KEY = "33333333-3333-4333-8333-333333333333";
const PRODUCT = "93807b04-be69-4f0d-b3a7-1ec06f755d39";
const ORDER = "b5833316-2e99-4179-be55-922436feb02e";
const NOW = new Date("2026-11-18T15:00:00-03:00");

const OK_ORDER = {
  ok: true as const,
  public_id: ORDER,
  daily_number: 7,
  total_cents: 2800,
  table_number: 12,
  created_at: "2026-11-18T18:00:00+00:00",
  replayed: false,
};

function fakeService(overrides: Partial<PedidosService> = {}) {
  const service = {
    placeOrder: vi.fn(async () => OK_ORDER),
    getOrderStatus: vi.fn(),
    cancelOrderByClient: vi.fn(),
    createServiceCall: vi.fn(),
    getTableByToken: vi.fn(),
    getMenu: vi.fn(),
    getTableClientHistory: vi.fn(),
    reportMissingItems: vi.fn(),
    setClientTabLabel: vi.fn(),
    ...overrides,
  } as unknown as PedidosService & Record<keyof PedidosService, ReturnType<typeof vi.fn>>;
  const deps: HandlerDeps = { getService: () => service, now: () => NOW };
  return { service, deps };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://${HOST}${path}`, {
    method: "POST",
    headers: { host: HOST, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`https://${HOST}${path}`, { headers: { host: HOST, ...headers } });

const orderBody = (over: Record<string, unknown> = {}) => ({
  token: TOKEN,
  client_id: CLIENT,
  idempotency_key: KEY,
  items: [{ product_id: PRODUCT, quantity: 2 }],
  note: "sem gelo",
  ...over,
});

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => errorSpy.mockRestore());

async function expectJsonFailure(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = (await res.json()) as { code: string; message: string };
  expect(body.code).toBe(code);
  expect(body.message).toBeTruthy();
  return body;
}

describe("POST /api/pedidos", () => {
  it("cria o pedido: 201 com os 5 campos (incluindo tab_number) e sem cache", async () => {
    const { service, deps } = fakeService({
      placeOrder: vi.fn(async () => ({ ...OK_ORDER, tab_number: 2 })),
    });
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);

    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      public_id: ORDER,
      daily_number: 7,
      total_cents: 2800,
      table_number: 12,
      tab_number: 2,
    });
    expect(service.placeOrder).toHaveBeenCalledWith({
      token: TOKEN,
      clientId: CLIENT,
      idempotencyKey: KEY,
      items: [{ product_id: PRODUCT, quantity: 2 }],
      note: "sem gelo",
    });
  });

  it("quando tab_number não vem do banco, responde tab_number: null", async () => {
    const { deps } = fakeService();
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      public_id: ORDER,
      daily_number: 7,
      total_cents: 2800,
      table_number: 12,
      tab_number: null,
    });
  });

  it("repetição do mesmo envio: 200 com o mesmo corpo", async () => {
    const { deps } = fakeService({
      placeOrder: vi.fn(async () => ({ ...OK_ORDER, replayed: true })),
    });
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ public_id: ORDER });
  });

  it("só product_id e quantity seguem para o banco: preço e campos extras são descartados", async () => {
    const { service, deps } = fakeService();
    await handlePostPedido(
      post(
        "/api/pedidos",
        orderBody({
          total_cents: 1,
          items: [{ product_id: PRODUCT, quantity: 1, price_cents: 1, unit_price_cents: 1 }],
        }),
      ),
      deps,
    );
    expect(service.placeOrder.mock.calls[0][0].items).toEqual([
      { product_id: PRODUCT, quantity: 1 },
    ]);
    expect(JSON.stringify(service.placeOrder.mock.calls[0][0])).not.toContain("price");
  });

  it("observação ausente ou nula é aceita", async () => {
    const { service, deps } = fakeService();
    for (const note of [undefined, null]) {
      const res = await handlePostPedido(post("/api/pedidos", orderBody({ note })), deps);
      expect(res.status).toBe(201);
    }
    expect(service.placeOrder).toHaveBeenCalledTimes(2);
  });

  it("recusas de negócio viram status e mensagem em português", async () => {
    const cases: { result: unknown; status: number; code: string; message?: string | RegExp }[] = [
      {
        result: { ok: false, code: "mesa_invalida", reason: "inativa" },
        status: 404,
        code: "mesa_invalida",
        message: MESSAGES.mesaInvalida,
      },
      {
        result: { ok: false, code: "pedidos_fechados", reason: "pausado" },
        status: 409,
        code: "pedidos_fechados",
        message: "No momento, peça direto com o atendente.",
      },
      {
        result: {
          ok: false,
          code: "pedidos_fechados",
          reason: "fora_do_horario",
          next_open_at: "2026-11-18T21:00:00+00:00",
          timezone: "America/Sao_Paulo",
        },
        status: 409,
        code: "pedidos_fechados",
        message: "Pedidos pelo celular abrem às 18h",
      },
      {
        result: { ok: false, code: "muitos_pedidos", reason: "aparelho" },
        status: 429,
        code: "muitos_pedidos",
        message: /chame um atendente/,
      },
      {
        result: {
          ok: false,
          code: "esgotado",
          items: [{ product_id: PRODUCT, name: "Heineken long neck", reason: "esgotado" }],
        },
        status: 409,
        code: "esgotado",
        message: "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
      },
      {
        result: { ok: false, code: "pedido_invalido", reason: "quantidade_invalida" },
        status: 422,
        code: "pedido_invalido",
        message: MESSAGES.quantidadeInvalida,
      },
    ];
    for (const c of cases) {
      const { deps } = fakeService({ placeOrder: vi.fn(async () => c.result) as never });
      const body = await expectJsonFailure(
        await handlePostPedido(post("/api/pedidos", orderBody()), deps),
        c.status,
        c.code,
      );
      if (typeof c.message === "string") expect(body.message).toBe(c.message);
      else if (c.message) expect(body.message).toMatch(c.message);
    }
  });

  it("esgotado leva a lista de bebidas (id e nome) no corpo", async () => {
    const { deps } = fakeService({
      placeOrder: vi.fn(async () => ({
        ok: false,
        code: "esgotado",
        items: [{ product_id: PRODUCT, name: "Chope 300 ml", reason: "removida" }],
      })) as never,
    });
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);
    expect(await res.json()).toMatchObject({
      items: [{ product_id: PRODUCT, name: "Chope 300 ml" }],
    });
  });

  it("pausa e horário levam paused_until e next_open_at no corpo", async () => {
    const { deps } = fakeService({
      placeOrder: vi.fn(async () => ({
        ok: false,
        code: "pedidos_fechados",
        reason: "pausado",
        paused_until: "2026-11-18T18:30:00+00:00",
      })) as never,
    });
    const body = await (await handlePostPedido(post("/api/pedidos", orderBody()), deps)).json();
    expect(body.paused_until).toBe("2026-11-18T18:30:00+00:00");
  });

  describe("entrada inválida: 400 sem tocar no banco", () => {
    const cases: [string, unknown][] = [
      ["JSON quebrado", "{nao-e-json"],
      ["corpo que não é objeto", "[1,2]"],
      ["sem token", { client_id: CLIENT, idempotency_key: KEY, items: [] }],
      ["client_id que não é uuid", orderBody({ client_id: "123" })],
      ["idempotency_key que não é uuid", orderBody({ idempotency_key: "abc" })],
      ["product_id que não é uuid", orderBody({ items: [{ product_id: "x", quantity: 1 }] })],
      ["quantidade fracionária", orderBody({ items: [{ product_id: PRODUCT, quantity: 1.5 }] })],
      ["quantidade em texto", orderBody({ items: [{ product_id: PRODUCT, quantity: "2" }] })],
      ["items que não é lista", orderBody({ items: "tudo" })],
      ["observação que não é texto", orderBody({ note: 5 })],
    ];
    it.each(cases)("%s", async (_name, body) => {
      const { service, deps } = fakeService();
      await expectJsonFailure(
        await handlePostPedido(post("/api/pedidos", body), deps),
        400,
        "requisicao_invalida",
      );
      expect(service.placeOrder).not.toHaveBeenCalled();
    });
  });

  it("quantidade 0 passa pela forma e o banco recusa com 422 (limites de negócio ficam só no banco)", async () => {
    const { service, deps } = fakeService({
      placeOrder: vi.fn(async () => ({
        ok: false,
        code: "pedido_invalido",
        reason: "quantidade_invalida",
      })) as never,
    });
    const res = await handlePostPedido(
      post("/api/pedidos", orderBody({ items: [{ product_id: PRODUCT, quantity: 0 }] })),
      deps,
    );
    await expectJsonFailure(res, 422, "pedido_invalido");
    expect(service.placeOrder).toHaveBeenCalledTimes(1);
  });

  it("token fora do formato: 404 'não reconhecemos' sem consultar o banco", async () => {
    const { service, deps } = fakeService();
    for (const token of ["curto", "OOOOOOOOOOOO", "'; drop table orders; --", ""]) {
      const body = await expectJsonFailure(
        await handlePostPedido(post("/api/pedidos", orderBody({ token })), deps),
        404,
        "mesa_invalida",
      );
      expect(body.message).toBe(MESSAGES.mesaInvalida);
    }
    expect(service.placeOrder).not.toHaveBeenCalled();
  });

  it("corpo grande: 413; tipo de conteúdo errado: 415", async () => {
    const { service, deps } = fakeService();
    const big = orderBody({ note: "a".repeat(9000) });
    await expectJsonFailure(
      await handlePostPedido(post("/api/pedidos", big), deps),
      413,
      "corpo_grande",
    );
    await expectJsonFailure(
      await handlePostPedido(
        post("/api/pedidos", orderBody(), { "content-type": "text/plain" }),
        deps,
      ),
      415,
      "tipo_invalido",
    );
    expect(service.placeOrder).not.toHaveBeenCalled();
  });

  it("origem estranha: 403 sem tocar no banco; a do próprio site passa", async () => {
    const { service, deps } = fakeService();
    await expectJsonFailure(
      await handlePostPedido(
        post("/api/pedidos", orderBody(), { origin: "https://malvado.example" }),
        deps,
      ),
      403,
      "origem_invalida",
    );
    expect(service.placeOrder).not.toHaveBeenCalled();

    const ok = await handlePostPedido(
      post("/api/pedidos", orderBody(), { origin: `https://${HOST}` }),
      deps,
    );
    expect(ok.status).toBe(201);
  });

  it("erro interno: 500 genérico, detalhe só no log, nada vaza", async () => {
    const { deps } = fakeService({
      placeOrder: vi.fn(async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:5432 password "hunter2"');
      }),
    });
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);
    const text = await res.clone().text();

    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      code: "erro_interno",
      message:
        'Não conseguimos enviar. Toque em "Tentar de novo". Se preferir, chame um atendente.',
    });
    expect(text).not.toMatch(/ECONNREFUSED|hunter2|10\.0\.0\.5|stack/);
    expect(errorSpy).toHaveBeenCalled();
    expect(String(errorSpy.mock.calls[0].join(" "))).toContain("ECONNREFUSED");
  });

  it("erro interno do cliente do banco (já registrado) não é registrado de novo", async () => {
    const { deps } = fakeService({
      placeOrder: vi.fn(async () => {
        throw new PedidosInternalError("resposta fora do contrato", "place_order");
      }),
    });
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);
    expect(res.status).toBe(500);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("configuração faltando (variável de ambiente) também vira 500 genérico", async () => {
    const deps: HandlerDeps = {
      getService: () => {
        throw new Error("Falta a variável de ambiente SUPABASE_SECRET_KEY");
      },
    };
    const res = await handlePostPedido(post("/api/pedidos", orderBody()), deps);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SUPABASE_SECRET_KEY");
  });
});

describe("GET /api/pedidos/[id]", () => {
  const status = {
    ok: true as const,
    public_id: ORDER,
    status: "preparing" as const,
    daily_number: 7,
    table_number: 12,
    total_cents: 2800,
    created_at: "2026-11-18T18:00:00+00:00",
    accepted_at: "2026-11-18T18:02:00+00:00",
    delivered_at: null,
    cancelled_at: null,
    cancel_reason: null,
    cancelled_by: null,
    items: [{ name: "Brahma 600 ml", quantity: 2 }],
    server_time: "2026-11-18T18:03:00+00:00",
  };

  it("200 com o estado, sem o campo ok e sem cache", async () => {
    const { service, deps } = fakeService({ getOrderStatus: vi.fn(async () => status) });
    const res = await handleGetPedido(get(`/api/pedidos/${ORDER}`), ORDER, deps);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).not.toHaveProperty("ok");
    expect(body).toMatchObject({
      status: "preparing",
      table_number: 12,
      items: [{ name: "Brahma 600 ml", quantity: 2 }],
    });
    expect(service.getOrderStatus).toHaveBeenCalledWith(ORDER);
  });

  it("não encontrado: 404", async () => {
    const { deps } = fakeService({
      getOrderStatus: vi.fn(async () => ({ ok: false, code: "nao_encontrado" })) as never,
    });
    const body = await expectJsonFailure(
      await handleGetPedido(get("/x"), ORDER, deps),
      404,
      "nao_encontrado",
    );
    expect(body.message).toBe("Não encontramos este pedido.");
  });

  it("id que não é uuid: 404 sem consultar o banco", async () => {
    const { service, deps } = fakeService();
    for (const id of ["abc", "123", "' or 1=1 --", ORDER + "x", ""]) {
      await expectJsonFailure(await handleGetPedido(get("/x"), id, deps), 404, "nao_encontrado");
    }
    expect(service.getOrderStatus).not.toHaveBeenCalled();
  });

  it("origem estranha: 403; erro interno: 500 com texto de consulta", async () => {
    const { deps } = fakeService();
    await expectJsonFailure(
      await handleGetPedido(get("/x", { origin: "https://malvado.example" }), ORDER, deps),
      403,
      "origem_invalida",
    );

    const broken = fakeService({
      getOrderStatus: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const body = await expectJsonFailure(
      await handleGetPedido(get("/x"), ORDER, broken.deps),
      500,
      "erro_interno",
    );
    expect(body.message).toBe(MESSAGES.falhaAoConsultar);
  });
});

describe("POST /api/pedidos/[id]/cancelar", () => {
  it("desativado para o cliente: retorna 410 sem chamar o banco", async () => {
    const { service, deps } = fakeService();
    const res = await handleCancelarPedido(post("/x", { client_id: CLIENT }), ORDER, deps);
    const body = await expectJsonFailure(res, 410, "cancelamento_desativado");
    expect(body.message).toBe(MESSAGES.cancelamentoDesativado);
    expect(service.cancelOrderByClient).not.toHaveBeenCalled();
  });

  it("origem estranha ainda é bloqueada com 403", async () => {
    const { service, deps } = fakeService();
    await expectJsonFailure(
      await handleCancelarPedido(
        post("/x", { client_id: CLIENT }, { origin: "https://malvado.example" }),
        ORDER,
        deps,
      ),
      403,
      "origem_invalida",
    );
    expect(service.cancelOrderByClient).not.toHaveBeenCalled();
  });
});

describe("POST /api/chamados", () => {
  const call = (over: Record<string, unknown> = {}) => ({
    token: TOKEN,
    client_id: CLIENT,
    kind: "waiter",
    ...over,
  });
  const created = {
    ok: true,
    kind: "waiter",
    table_number: 12,
    created_at: "x",
    already_open: false,
  };

  it("201 ao criar, com a mensagem pronta para a tela (C5) e tab_number", async () => {
    const { service, deps } = fakeService({
      createServiceCall: vi.fn(async () => ({ ...created, tab_number: 2 })) as never,
    });
    const res = await handlePostChamado(post("/api/chamados", call()), deps);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      kind: "waiter",
      table_number: 12,
      tab_number: 2,
      already_open: false,
      message: "Pronto! Um atendente já vem até a Mesa 12.",
    });
    expect(service.createServiceCall).toHaveBeenCalledWith({
      token: TOKEN,
      clientId: CLIENT,
      kind: "waiter",
    });
  });

  it("200 quando já havia chamado aberto do mesmo tipo (tab_number null quando ausente)", async () => {
    const { deps } = fakeService({
      createServiceCall: vi.fn(async () => ({
        ...created,
        kind: "bill",
        already_open: true,
      })) as never,
    });
    const res = await handlePostChamado(post("/api/chamados", call({ kind: "bill" })), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      already_open: true,
      kind: "bill",
      tab_number: null,
    });
  });

  it("tipo desconhecido, client_id ruim ou token fora do formato", async () => {
    const { service, deps } = fakeService();
    await expectJsonFailure(
      await handlePostChamado(post("/api/chamados", call({ kind: "pizza" })), deps),
      400,
      "requisicao_invalida",
    );
    await expectJsonFailure(
      await handlePostChamado(post("/api/chamados", call({ client_id: "1" })), deps),
      400,
      "requisicao_invalida",
    );
    await expectJsonFailure(
      await handlePostChamado(post("/api/chamados", call({ token: "xyz" })), deps),
      404,
      "mesa_invalida",
    );
    expect(service.createServiceCall).not.toHaveBeenCalled();
  });

  it("mesa inativa: 404 'não reconhecemos'; origem estranha: 403", async () => {
    const { deps } = fakeService({
      createServiceCall: vi.fn(async () => ({
        ok: false,
        code: "mesa_invalida",
        reason: "inativa",
      })) as never,
    });
    const body = await expectJsonFailure(
      await handlePostChamado(post("/api/chamados", call()), deps),
      404,
      "mesa_invalida",
    );
    expect(body.message).toBe(MESSAGES.mesaInvalida);
    await expectJsonFailure(
      await handlePostChamado(
        post("/api/chamados", call(), { origin: "https://malvado.example" }),
        deps,
      ),
      403,
      "origem_invalida",
    );
  });
});

describe("GET /api/comanda", () => {
  const SESSION = "66666666-6666-4666-8666-666666666666";
  const TAB = "77777777-7777-4777-8777-777777777777";
  const ORDER_ITEM = "88888888-8888-4888-8888-888888888888";
  const CALL_ID = "99999999-9999-4999-8999-999999999999";
  const REPORT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  const historyOk = {
    ok: true as const,
    server_time: "2026-11-26T12:00:00+00:00",
    table_number: 12,
    service_fee_percent: 10,
    session: {
      id: SESSION,
      opened_at: "2026-11-26T11:00:00+00:00",
      orders_count: 2,
      total_cents: 4200,
    },
    my_tab: {
      id: TAB,
      tab_number: 1,
      label: "João",
      opened_at: "2026-11-26T11:05:00+00:00",
      orders_count: 1,
      total_cents: 2800,
    },
    tabs: [
      {
        id: TAB,
        tab_number: 1,
        label: "João",
        is_mine: true,
        opened_at: "2026-11-26T11:05:00+00:00",
        closed_at: null,
        orders_count: 1,
        total_cents: 2800,
        client_id: CLIENT, // campo extra que NÃO pode vazar!
      },
    ],
    orders: [
      {
        public_id: ORDER,
        daily_number: 7,
        status: "preparing" as const,
        source: "qr" as const,
        tab_id: TAB,
        tab_number: 1,
        tab_label: "João",
        is_mine: true,
        client_id: CLIENT, // campo extra que NÃO pode vazar!
        total_cents: 2800,
        created_at: "2026-11-26T11:10:00+00:00",
        accepted_at: "2026-11-26T11:11:00+00:00",
        delivered_at: null,
        cancelled_at: null,
        cancel_reason: null,
        cancelled_by: null,
        items: [
          {
            id: ORDER_ITEM,
            product_id: PRODUCT,
            name: "Brahma 600 ml",
            quantity: 2,
            unit_price_cents: 1400,
            missing_report: {
              id: REPORT_ID,
              reason: "missing" as const,
              missing_quantity: 1,
              note: "faltou uma",
              status: "open" as const,
              created_at: "2026-11-26T11:20:00+00:00",
              resolved_at: null,
            },
          },
        ],
      },
      {
        public_id: KEY,
        daily_number: 8,
        status: "cancelled" as const,
        source: "staff" as const,
        tab_id: null,
        tab_number: null,
        tab_label: null,
        is_mine: false,
        total_cents: 1400,
        created_at: "2026-11-26T11:15:00+00:00",
        accepted_at: null,
        delivered_at: null,
        cancelled_at: "2026-11-26T11:16:00+00:00",
        cancel_reason: "Sem estoque no freezer",
        cancelled_by: "staff" as const,
        items: [],
      },
    ],
    open_calls: [
      {
        id: CALL_ID,
        kind: "waiter" as const,
        tab_id: TAB,
        tab_number: 1,
        tab_label: "João",
        is_mine: true,
        created_at: "2026-11-26T11:12:00+00:00",
        client_id: CLIENT, // campo extra que NÃO pode vazar!
      },
    ],
  };

  it("200 com sanitização estrita: sem status, accepted_at, delivered_at, cancelled_at, cancelled_by nem client_id", async () => {
    const { service, deps } = fakeService({
      getTableClientHistory: vi.fn(async () => historyOk) as never,
    });

    const res = await handleGetComanda(
      get(`/api/comanda?token=${TOKEN}&client_id=${CLIENT}`),
      deps,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(service.getTableClientHistory).toHaveBeenCalledWith(TOKEN, CLIENT);

    const body = (await res.json()) as Record<string, unknown> & {
      orders: Record<string, unknown>[];
      tabs: Record<string, unknown>[];
      open_calls: Record<string, unknown>[];
    };

    expect(body).not.toHaveProperty("ok");
    expect(body.table_number).toBe(12);
    expect(body.service_fee_percent).toBe(10);
    expect(body.session).toEqual(historyOk.session);
    expect(body.my_tab).toEqual(historyOk.my_tab);

    expect(body.orders).toHaveLength(2);
    expect(body.orders[0]).toEqual({
      public_id: ORDER,
      daily_number: 7,
      source: "qr",
      tab_id: TAB,
      tab_number: 1,
      tab_label: "João",
      is_mine: true,
      is_cancelled: false,
      cancel_reason: null,
      total_cents: 2800,
      created_at: "2026-11-26T11:10:00+00:00",
      items: historyOk.orders[0].items,
    });
    expect(body.orders[1]).toMatchObject({
      public_id: KEY,
      is_cancelled: true,
      cancel_reason: "Sem estoque no freezer",
    });

    for (const order of body.orders) {
      expect(order).not.toHaveProperty("status");
      expect(order).not.toHaveProperty("accepted_at");
      expect(order).not.toHaveProperty("delivered_at");
      expect(order).not.toHaveProperty("cancelled_at");
      expect(order).not.toHaveProperty("cancelled_by");
      expect(order).not.toHaveProperty("client_id");
    }
    expect(body.tabs[0]).not.toHaveProperty("client_id");
    expect(body.open_calls[0]).not.toHaveProperty("client_id");
    expect(JSON.stringify(body)).not.toContain(CLIENT);
  });

  it("sem client_id ou client_id vazio envia null para o banco", async () => {
    const { service, deps } = fakeService({
      getTableClientHistory: vi.fn(async () => ({
        ...historyOk,
        my_tab: null,
        tabs: [],
        orders: [],
        open_calls: [],
      })) as never,
    });

    expect((await handleGetComanda(get(`/api/comanda?token=${TOKEN}`), deps)).status).toBe(200);
    expect(service.getTableClientHistory).toHaveBeenLastCalledWith(TOKEN, null);

    expect(
      (await handleGetComanda(get(`/api/comanda?token=${TOKEN}&client_id=`), deps)).status,
    ).toBe(200);
    expect(service.getTableClientHistory).toHaveBeenLastCalledWith(TOKEN, null);
  });

  it("token ausente -> 400; token inválido -> 404; client_id inválido -> 400 sem tocar no banco", async () => {
    const { service, deps } = fakeService();

    await expectJsonFailure(
      await handleGetComanda(get("/api/comanda"), deps),
      400,
      "requisicao_invalida",
    );
    await expectJsonFailure(
      await handleGetComanda(get("/api/comanda?token="), deps),
      404,
      "mesa_invalida",
    );
    await expectJsonFailure(
      await handleGetComanda(get("/api/comanda?token=curto"), deps),
      404,
      "mesa_invalida",
    );
    await expectJsonFailure(
      await handleGetComanda(get(`/api/comanda?token=${TOKEN}&client_id=nao-uuid`), deps),
      400,
      "requisicao_invalida",
    );
    expect(service.getTableClientHistory).not.toHaveBeenCalled();
  });

  it("recusa do banco -> 404; origem estranha -> 403; erro interno -> 500 genérico", async () => {
    const inactive = fakeService({
      getTableClientHistory: vi.fn(async () => ({
        ok: false,
        code: "mesa_invalida",
        reason: "inativa",
      })) as never,
    });
    await expectJsonFailure(
      await handleGetComanda(get(`/api/comanda?token=${TOKEN}`), inactive.deps),
      404,
      "mesa_invalida",
    );

    await expectJsonFailure(
      await handleGetComanda(
        get(`/api/comanda?token=${TOKEN}`, { origin: "https://malvado.example" }),
        inactive.deps,
      ),
      403,
      "origem_invalida",
    );

    const broken = fakeService({
      getTableClientHistory: vi.fn(async () => {
        throw new Error("falha interna");
      }),
    });
    const errBody = await expectJsonFailure(
      await handleGetComanda(get(`/api/comanda?token=${TOKEN}`), broken.deps),
      500,
      "erro_interno",
    );
    expect(errBody.message).toBe(MESSAGES.falhaAoConsultar);
  });
});

describe("POST /api/comanda/faltando", () => {
  const ORDER_ITEM = "88888888-8888-4888-8888-888888888888";
  const REPORT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const missingBody = (over: Record<string, unknown> = {}) => ({
    token: TOKEN,
    client_id: CLIENT,
    order_public_id: ORDER,
    items: [{ order_item_id: ORDER_ITEM, missing_quantity: 1 }],
    reason: "missing",
    note: "faltou uma",
    ...over,
  });

  it("201 quando cria reporte(s) e 200 quando já havia reporte aberto", async () => {
    const { service, deps } = fakeService({
      reportMissingItems: vi.fn(async () => ({
        ok: true,
        created_count: 1,
        already_open_count: 0,
        report_ids: [REPORT_ID],
      })) as never,
    });

    const res = await handlePostComandaFaltando(post("/api/comanda/faltando", missingBody()), deps);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      created_count: 1,
      already_open_count: 0,
      report_ids: [REPORT_ID],
      message: MESSAGES.faltaEnviada,
    });
    expect(service.reportMissingItems).toHaveBeenCalledWith({
      token: TOKEN,
      clientId: CLIENT,
      orderPublicId: ORDER,
      items: [{ order_item_id: ORDER_ITEM, missing_quantity: 1 }],
      reason: "missing",
      note: "faltou uma",
    });

    const dup = fakeService({
      reportMissingItems: vi.fn(async () => ({
        ok: true,
        created_count: 0,
        already_open_count: 1,
        report_ids: [],
      })) as never,
    });
    const resDup = await handlePostComandaFaltando(
      post("/api/comanda/faltando", missingBody({ reason: undefined, note: undefined })),
      dup.deps,
    );
    expect(resDup.status).toBe(200);
    expect(await resDup.json()).toEqual({
      created_count: 0,
      already_open_count: 1,
      report_ids: [],
      message: MESSAGES.faltaJaAvisada,
    });
    expect(dup.service.reportMissingItems).toHaveBeenCalledWith({
      token: TOKEN,
      clientId: CLIENT,
      orderPublicId: ORDER,
      items: [{ order_item_id: ORDER_ITEM, missing_quantity: 1 }],
      reason: "missing",
      note: undefined,
    });
  });

  it("entrada inválida -> 400 e token fora do formato -> 404 sem tocar no banco", async () => {
    const { service, deps } = fakeService();

    for (const bad of [
      missingBody({ client_id: "nao" }),
      missingBody({ order_public_id: "nao" }),
      missingBody({ items: [] }),
      missingBody({ items: [{ order_item_id: ORDER_ITEM, missing_quantity: 0 }] }),
      missingBody({ items: [{ order_item_id: ORDER_ITEM, missing_quantity: 21 }] }),
      missingBody({ reason: "outro" }),
      missingBody({ note: "a".repeat(201) }),
    ]) {
      await expectJsonFailure(
        await handlePostComandaFaltando(post("/api/comanda/faltando", bad), deps),
        400,
        "requisicao_invalida",
      );
    }

    await expectJsonFailure(
      await handlePostComandaFaltando(
        post("/api/comanda/faltando", missingBody({ token: "curto" })),
        deps,
      ),
      404,
      "mesa_invalida",
    );
    expect(service.reportMissingItems).not.toHaveBeenCalled();
  });

  it("traduz recusas do banco e valida origem/tamanho/erro interno", async () => {
    const closed = fakeService({
      reportMissingItems: vi.fn(async () => ({ ok: false, code: "comanda_fechada" })) as never,
    });
    const bodyClosed = await expectJsonFailure(
      await handlePostComandaFaltando(post("/api/comanda/faltando", missingBody()), closed.deps),
      409,
      "comanda_fechada",
    );
    expect(bodyClosed.message).toBe(MESSAGES.comandaFechada);

    const rate = fakeService({
      reportMissingItems: vi.fn(async () => ({ ok: false, code: "muitos_avisos" })) as never,
    });
    await expectJsonFailure(
      await handlePostComandaFaltando(post("/api/comanda/faltando", missingBody()), rate.deps),
      429,
      "muitos_avisos",
    );

    await expectJsonFailure(
      await handlePostComandaFaltando(
        post("/api/comanda/faltando", missingBody(), { origin: "https://malvado.example" }),
        closed.deps,
      ),
      403,
      "origem_invalida",
    );

    const broken = fakeService({
      reportMissingItems: vi.fn(async () => {
        throw new PedidosInternalError("erro", "report_missing_items");
      }),
    });
    await expectJsonFailure(
      await handlePostComandaFaltando(post("/api/comanda/faltando", missingBody()), broken.deps),
      500,
      "erro_interno",
    );
  });
});

describe("POST /api/comanda/apelido", () => {
  const TAB = "77777777-7777-4777-8777-777777777777";
  const labelBody = (over: Record<string, unknown> = {}) => ({
    token: TOKEN,
    client_id: CLIENT,
    label: "João",
    ...over,
  });

  it("200 ao definir ou limpar apelido da ficha", async () => {
    const { service, deps } = fakeService({
      setClientTabLabel: vi.fn(async () => ({
        ok: true,
        changed: true,
        tab_id: TAB,
        tab_number: 2,
        label: "João",
      })) as never,
    });

    const res = await handlePostComandaApelido(post("/api/comanda/apelido", labelBody()), deps);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      changed: true,
      tab_id: TAB,
      tab_number: 2,
      label: "João",
    });
    expect(service.setClientTabLabel).toHaveBeenCalledWith({
      token: TOKEN,
      clientId: CLIENT,
      label: "João",
    });

    const cleared = fakeService({
      setClientTabLabel: vi.fn(async () => ({
        ok: true,
        changed: true,
        tab_id: TAB,
        tab_number: 2,
        label: null,
      })) as never,
    });
    const resClear = await handlePostComandaApelido(
      post("/api/comanda/apelido", labelBody({ label: null })),
      cleared.deps,
    );
    expect(resClear.status).toBe(200);
    expect(await resClear.json()).toEqual({
      changed: true,
      tab_id: TAB,
      tab_number: 2,
      label: null,
    });
  });

  it("entrada inválida -> 400 e token fora do formato -> 404 sem tocar no banco", async () => {
    const { service, deps } = fakeService();

    for (const bad of [
      labelBody({ client_id: "1" }),
      labelBody({ label: undefined }),
      labelBody({ label: 123 }),
      labelBody({ label: "a".repeat(61) }),
    ]) {
      await expectJsonFailure(
        await handlePostComandaApelido(post("/api/comanda/apelido", bad), deps),
        400,
        "requisicao_invalida",
      );
    }

    await expectJsonFailure(
      await handlePostComandaApelido(
        post("/api/comanda/apelido", labelBody({ token: "xyz" })),
        deps,
      ),
      404,
      "mesa_invalida",
    );
    expect(service.setClientTabLabel).not.toHaveBeenCalled();
  });

  it("recusas do banco (404 ficha_nao_encontrada, 400 apelido_longo) e origem estranha (403)", async () => {
    const notFound = fakeService({
      setClientTabLabel: vi.fn(async () => ({
        ok: false,
        code: "ficha_nao_encontrada",
      })) as never,
    });
    const body = await expectJsonFailure(
      await handlePostComandaApelido(post("/api/comanda/apelido", labelBody()), notFound.deps),
      404,
      "ficha_nao_encontrada",
    );
    expect(body.message).toBe(MESSAGES.fichaNaoEncontrada);

    const long = fakeService({
      setClientTabLabel: vi.fn(async () => ({ ok: false, code: "apelido_longo" })) as never,
    });
    const bodyLong = await expectJsonFailure(
      await handlePostComandaApelido(
        post("/api/comanda/apelido", labelBody({ label: "a".repeat(30) })),
        long.deps,
      ),
      400,
      "apelido_longo",
    );
    expect(bodyLong.message).toBe(MESSAGES.apelidoLongo);

    await expectJsonFailure(
      await handlePostComandaApelido(
        post("/api/comanda/apelido", labelBody(), { origin: "https://malvado.example" }),
        long.deps,
      ),
      403,
      "origem_invalida",
    );
  });
});
