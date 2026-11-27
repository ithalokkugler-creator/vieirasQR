import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACOMPANHAR,
  bannerText,
  canCancelOrder,
  cancelledMessage,
  DELAY_AFTER_MS,
  formatClock,
  isFinalStatus,
  isOrderDelayed,
  openOrders,
  orderAgeMs,
  parseOrderView,
  statusAnnouncement,
  timelineSteps,
  toOrderView,
  type OrderView,
} from "./acompanhamento";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** 21:46 em Brasília = 00:46Z do dia seguinte. */
const CREATED = "2026-11-18T00:46:00.000Z";

function order(overrides: Partial<OrderView> = {}): OrderView {
  return {
    public_id: id(1),
    status: "pending",
    daily_number: 27,
    table_number: 12,
    total_cents: 2700,
    created_at: CREATED,
    accepted_at: null,
    delivered_at: null,
    cancelled_at: null,
    cancel_reason: null,
    cancelled_by: null,
    items: [{ name: "Chope Brahma 300 ml", quantity: 2 }],
    server_time: CREATED,
    ...overrides,
  };
}

const staffCancelled = (cancel_reason: string | null) =>
  order({ status: "cancelled", cancelled_by: "staff", cancel_reason });

afterEach(() => vi.useRealTimers());

describe("demora pelo relógio do servidor", () => {
  it("mede server_time - created_at, não o relógio do celular", () => {
    vi.useFakeTimers();
    const fresh = order({ server_time: "2026-11-18T00:47:00.000Z" }); // 1 min
    const slow = order({ server_time: "2026-11-18T00:51:01.000Z" }); // 4 min e 1 s

    // Celular adiantado (2030): nada muda, só o que o servidor diz conta.
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    expect(orderAgeMs(fresh)).toBe(60_000);
    expect(isOrderDelayed(fresh)).toBe(false);
    expect(isOrderDelayed(slow)).toBe(true);

    // Celular atrasado (1970): também não esconde a demora nem inventa uma.
    vi.setSystemTime(new Date("1970-01-01T00:00:00Z"));
    expect(isOrderDelayed(slow)).toBe(true);
    expect(isOrderDelayed(fresh)).toBe(false);
  });

  it("passa de 4 minutos só depois de 4 minutos (exatos não contam)", () => {
    const at = (ms: number) =>
      order({ server_time: new Date(Date.parse(CREATED) + ms).toISOString() });
    expect(isOrderDelayed(at(DELAY_AFTER_MS))).toBe(false);
    expect(isOrderDelayed(at(DELAY_AFTER_MS + 1))).toBe(true);
  });

  it("soma o tempo desde que a resposta chegou (relógio monotônico), para a tela não parar no tempo", () => {
    const o = order({ server_time: new Date(Date.parse(CREATED) + 3 * 60_000).toISOString() });
    expect(isOrderDelayed(o, 0)).toBe(false);
    expect(isOrderDelayed(o, 59_000)).toBe(false);
    expect(isOrderDelayed(o, 61_000)).toBe(true);
    expect(orderAgeMs(o, -5000)).toBe(3 * 60_000); // duração negativa não encurta
  });

  it("só pendente demora: em preparo, entregue e cancelado nunca avisam", () => {
    const old = new Date(Date.parse(CREATED) + 30 * 60_000).toISOString();
    for (const status of ["preparing", "delivered", "cancelled"] as const) {
      expect(isOrderDelayed(order({ status, server_time: old }))).toBe(false);
    }
    expect(isOrderDelayed(order({ status: "pending", server_time: old }))).toBe(true);
  });

  it("datas ilegíveis ou server_time antes de created_at: zero, nunca um aviso falso", () => {
    expect(orderAgeMs(order({ created_at: "ontem" }))).toBe(0);
    expect(orderAgeMs(order({ server_time: "2026-11-17T00:00:00Z" }))).toBe(0);
    expect(isOrderDelayed(order({ server_time: "???" }))).toBe(false);
  });
});

describe("linha do tempo", () => {
  it("pendente: Enviado em andamento, com a hora", () => {
    const steps = timelineSteps(order());
    expect(steps.map((s) => [s.key, s.state, s.time])).toEqual([
      ["sent", "current", "21:46"],
      ["preparing", "todo", null],
      ["delivered", "todo", null],
    ]);
    expect(steps.map((s) => s.label)).toEqual(["Enviado", "Preparando", "Entregue na mesa"]);
  });

  it("em preparo: Enviado feito, Preparando 'agora'", () => {
    const steps = timelineSteps(order({ status: "preparing", accepted_at: CREATED }));
    expect(steps.map((s) => [s.state, s.time])).toEqual([
      ["done", "21:46"],
      ["current", "agora"],
      ["todo", null],
    ]);
  });

  it("entregue: tudo feito, com as horas", () => {
    const steps = timelineSteps(
      order({
        status: "delivered",
        accepted_at: "2026-11-18T00:48:00.000Z",
        delivered_at: "2026-11-18T00:55:00.000Z",
      }),
    );
    expect(steps.map((s) => [s.state, s.time])).toEqual([
      ["done", "21:46"],
      ["done", "21:48"],
      ["done", "21:55"],
    ]);
  });

  it("cancelado: sem linha do tempo (a faixa do motivo ocupa o lugar)", () => {
    expect(timelineSteps(order({ status: "cancelled" }))).toEqual([]);
  });

  it("a hora é a do restaurante (Brasília), igual no servidor e no celular", () => {
    expect(formatClock("2026-11-18T00:05:00.000Z")).toBe("21:05");
    expect(formatClock("2026-11-18T03:30:00.000Z")).toBe("00:30");
    expect(formatClock(null)).toBeNull();
    expect(formatClock("não é data")).toBeNull();
  });
});

describe("textos por estado", () => {
  it("cancelado pelo balcão: com o motivo, sem ponto repetido", () => {
    expect(cancelledMessage(staffCancelled("Bebida acabou"))).toBe(
      "Não conseguimos atender este pedido: Bebida acabou. Fale com um atendente.",
    );
    expect(cancelledMessage(staffCancelled("Mesa vazia ou engano. "))).toBe(
      "Não conseguimos atender este pedido: Mesa vazia ou engano. Fale com um atendente.",
    );
  });

  it("cancelado pelo balcão sem motivo: frase sem os dois pontos", () => {
    const expected = "Não conseguimos atender este pedido. Fale com um atendente.";
    expect(cancelledMessage(staffCancelled(null))).toBe(expected);
    expect(cancelledMessage(staffCancelled("  "))).toBe(expected);
  });

  it("cancelado pelo cliente: 'Você cancelou este pedido.'", () => {
    expect(cancelledMessage(order({ status: "cancelled", cancelled_by: "client" }))).toBe(
      ACOMPANHAR.cancelouVoce,
    );
  });

  it("anuncia cada estado para o leitor de tela", () => {
    expect(statusAnnouncement("preparing")).toBe("Seu pedido está sendo preparado.");
    expect(statusAnnouncement("delivered")).toContain("entregue");
    expect(statusAnnouncement("cancelled")).toContain("cancelado");
  });

  it("'Cancelar pedido' só enquanto pendente e se este aparelho fez o pedido", () => {
    expect(canCancelOrder("pending", true)).toBe(true);
    expect(canCancelOrder("pending", false)).toBe(false);
    for (const status of ["preparing", "delivered", "cancelled"] as const) {
      expect(canCancelOrder(status, true)).toBe(false);
    }
  });

  it("entregue e cancelado são finais", () => {
    expect(isFinalStatus("delivered")).toBe(true);
    expect(isFinalStatus("cancelled")).toBe(true);
    expect(isFinalStatus("pending")).toBe(false);
    expect(isFinalStatus("preparing")).toBe(false);
  });
});

describe("faixa 'pedido em andamento'", () => {
  it("um pedido: diz o estado e leva ao acompanhamento", () => {
    expect(bannerText([order({ status: "preparing" })])).toBe(
      "Seu pedido está sendo preparado. Tocar para ver",
    );
    expect(bannerText([order({ status: "pending" })])).toBe(
      "Seu pedido foi enviado. Tocar para ver",
    );
  });

  it("vários: conta quantos", () => {
    expect(bannerText([order(), order({ public_id: id(2) })])).toBe(
      "Você tem 2 pedidos em andamento. Tocar para ver",
    );
  });

  it("nenhum: sem faixa", () => {
    expect(bannerText([])).toBeNull();
  });

  it("entregue e cancelado saem; o mais recente vem primeiro", () => {
    const list = openOrders([
      order({ public_id: id(1), created_at: "2026-11-18T00:10:00.000Z" }),
      order({ public_id: id(2), status: "delivered" }),
      order({ public_id: id(3), created_at: "2026-11-18T00:30:00.000Z", status: "preparing" }),
      order({ public_id: id(4), status: "cancelled" }),
    ]);
    expect(list.map((o) => o.public_id)).toEqual([id(3), id(1)]);
  });
});

describe("leitura da resposta da rota", () => {
  const wire = { ...order(), items: [{ name: "Coca", quantity: 1 }] };

  it("aceita a resposta de GET /api/pedidos/[id]", () => {
    expect(parseOrderView(JSON.parse(JSON.stringify(wire)))).toEqual(wire);
  });

  it("descarta campo a mais e recusa o que está fora do formato", () => {
    expect(parseOrderView({ ...wire, extra: 1 })).toEqual(wire);
    expect(parseOrderView(null)).toBeNull();
    expect(parseOrderView("x")).toBeNull();
    expect(parseOrderView({ ...wire, status: "voando" })).toBeNull();
    expect(parseOrderView({ ...wire, daily_number: "27" })).toBeNull();
    expect(parseOrderView({ ...wire, cancelled_by: "dono" })).toBeNull();
    expect(parseOrderView({ ...wire, items: [{ name: 1, quantity: 1 }] })).toBeNull();
    expect(parseOrderView({ ...wire, server_time: undefined })).toBeNull();
  });

  it("toOrderView tira o `ok` do servidor", () => {
    const view = toOrderView({ ok: true, ...order() });
    expect("ok" in view).toBe(false);
    expect(view).toEqual(order());
  });
});
