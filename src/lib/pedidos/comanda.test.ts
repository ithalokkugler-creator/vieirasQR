import { describe, expect, it } from "vitest";
import type { Catalog } from "./catalogo";
import {
  applyReorderToDraft,
  canReportOrderMissing,
  counterOrdersSummary,
  eligibleMissingItems,
  isOrderTabClosed,
  isOrderWithinTwoMinutes,
  parseComandaData,
  shouldShowViewToggle,
  TWO_MINUTES_MS,
  type ComandaData,
  type ComandaOrder,
} from "./comanda";
import { addUnits, EMPTY_DRAFT, MAX_DISTINCT_DRINKS, MAX_QUANTITY } from "./montagem";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function baseData(over: Partial<ComandaData> = {}): ComandaData {
  return {
    server_time: "2026-11-26T15:02:00.000Z",
    table_number: 12,
    service_fee_percent: 10,
    session: {
      id: uuid(10),
      opened_at: "2026-11-26T14:00:00.000Z",
      orders_count: 1,
      total_cents: 2800,
    },
    my_tab: {
      id: uuid(20),
      tab_number: 1,
      label: "João",
      opened_at: "2026-11-26T14:05:00.000Z",
      orders_count: 1,
      total_cents: 2800,
    },
    tabs: [
      {
        id: uuid(20),
        tab_number: 1,
        label: "João",
        is_mine: true,
        opened_at: "2026-11-26T14:05:00.000Z",
        closed_at: null,
        orders_count: 1,
        total_cents: 2800,
      },
    ],
    open_calls: [],
    orders: [
      {
        public_id: uuid(30),
        daily_number: 7,
        source: "qr",
        tab_id: uuid(20),
        tab_number: 1,
        tab_label: "João",
        is_mine: true,
        is_cancelled: false,
        cancel_reason: null,
        total_cents: 2800,
        created_at: "2026-11-26T15:00:30.000Z",
        items: [
          {
            id: uuid(40),
            product_id: uuid(50),
            name: "Brahma 600 ml",
            quantity: 2,
            unit_price_cents: 1400,
            missing_report: null,
          },
        ],
      },
    ],
    ...over,
  };
}

describe("parseComandaData", () => {
  it("aceita payload válido de GET /api/comanda e session/my_tab nulos", () => {
    const valid = baseData();
    expect(parseComandaData(JSON.parse(JSON.stringify(valid)))).toEqual(valid);

    const empty = baseData({ session: null, my_tab: null, tabs: [], orders: [] });
    expect(parseComandaData(JSON.parse(JSON.stringify(empty)))).toEqual(empty);
  });

  it("rejeita payloads inválidos", () => {
    expect(parseComandaData(null)).toBeNull();
    expect(parseComandaData({ ...baseData(), table_number: "12" })).toBeNull();
    expect(parseComandaData({ ...baseData(), orders: "x" })).toBeNull();
    expect(
      parseComandaData({
        ...baseData(),
        orders: [{ ...baseData().orders[0], is_cancelled: "não" }],
      }),
    ).toBeNull();
  });
});

describe("regras de exibição e falta na comanda", () => {
  it("janela de 2 min usa server_time e created_at", () => {
    const created = "2026-11-26T15:00:00.000Z";
    expect(
      isOrderWithinTwoMinutes(created, new Date(Date.parse(created) + 60_000).toISOString()),
    ).toBe(true);
    expect(
      isOrderWithinTwoMinutes(
        created,
        new Date(Date.parse(created) + TWO_MINUTES_MS - 1).toISOString(),
      ),
    ).toBe(true);
    expect(
      isOrderWithinTwoMinutes(
        created,
        new Date(Date.parse(created) + TWO_MINUTES_MS).toISOString(),
      ),
    ).toBe(false);
    expect(isOrderWithinTwoMinutes("invalida", created)).toBe(false);
  });

  it("itens elegíveis excluem apenas os que já têm missing_report com status open", () => {
    const order: ComandaOrder = {
      ...baseData().orders[0],
      items: [
        {
          id: uuid(1),
          product_id: uuid(11),
          name: "A",
          quantity: 1,
          unit_price_cents: 1000,
          missing_report: null,
        },
        {
          id: uuid(2),
          product_id: uuid(12),
          name: "B",
          quantity: 2,
          unit_price_cents: 1000,
          missing_report: {
            id: uuid(91),
            reason: "missing",
            missing_quantity: 1,
            note: null,
            status: "open",
            created_at: "2026-11-26T15:01:00.000Z",
            resolved_at: null,
          },
        },
        {
          id: uuid(3),
          product_id: uuid(13),
          name: "C",
          quantity: 1,
          unit_price_cents: 1000,
          missing_report: {
            id: uuid(92),
            reason: "wrong_item",
            missing_quantity: 1,
            note: null,
            status: "resolved",
            created_at: "2026-11-26T15:01:00.000Z",
            resolved_at: "2026-11-26T15:02:00.000Z",
          },
        },
      ],
    };

    expect(eligibleMissingItems(order).map((i) => i.name)).toEqual(["A", "C"]);
    expect(canReportOrderMissing(order, baseData().tabs)).toBe(true);
    expect(canReportOrderMissing({ ...order, is_cancelled: true }, baseData().tabs)).toBe(false);
  });

  it("bloqueia aviso de falta quando a ficha do pedido foi fechada", () => {
    const data = baseData({
      tabs: [{ ...baseData().tabs[0], closed_at: "2026-11-26T15:10:00.000Z" }],
    });
    expect(isOrderTabClosed(data.orders[0], data.tabs)).toBe(true);
    expect(canReportOrderMissing(data.orders[0], data.tabs)).toBe(false);
    expect(canReportOrderMissing({ ...data.orders[0], tab_id: null }, data.tabs)).toBe(true);
  });

  it("alternador Sua ficha / Toda a mesa respeita os três critérios", () => {
    expect(
      shouldShowViewToggle(baseData({ session: null, my_tab: null, tabs: [], orders: [] })),
    ).toBe(false);
    // Só my_tab e 1 pedido dela: não precisa alternador
    expect(shouldShowViewToggle(baseData())).toBe(false);
    // >= 2 fichas
    expect(
      shouldShowViewToggle(
        baseData({
          tabs: [
            baseData().tabs[0],
            { ...baseData().tabs[0], id: uuid(21), tab_number: 2, is_mine: false },
          ],
        }),
      ),
    ).toBe(true);
    // Pedido de balcão (além de my_tab)
    expect(
      shouldShowViewToggle(
        baseData({
          orders: [
            baseData().orders[0],
            { ...baseData().orders[0], public_id: uuid(31), tab_id: null, tab_number: null },
          ],
        }),
      ),
    ).toBe(true);
    // my_tab === null && session !== null
    expect(shouldShowViewToggle(baseData({ my_tab: null }))).toBe(true);
  });

  it("soma apenas pedidos não cancelados do balcão", () => {
    const orders = [
      { tab_id: uuid(20), is_cancelled: false, total_cents: 2800 },
      { tab_id: null, is_cancelled: false, total_cents: 1500 },
      { tab_id: null, is_cancelled: true, total_cents: 900 },
    ];
    expect(counterOrdersSummary(orders)).toEqual({ hasCounterOrders: true, totalCents: 1500 });
    expect(counterOrdersSummary([orders[0]])).toEqual({ hasCounterOrders: false, totalCents: 0 });
  });
});

describe("applyReorderToDraft (Pedir de novo)", () => {
  const catalog: Catalog = {
    [uuid(1)]: {
      id: uuid(1),
      name: "Brahma 600 ml",
      description: null,
      priceCents: 1400,
      thumbUrl: null,
      fullUrl: null,
      icon: "beer",
      soldOut: false,
      alcoholic: true,
    },
    [uuid(2)]: {
      id: uuid(2),
      name: "Heineken",
      description: null,
      priceCents: 1600,
      thumbUrl: null,
      fullUrl: null,
      icon: "beer",
      soldOut: true,
      alcoholic: true,
    },
  };

  it("adiciona apenas disponíveis ao rascunho atual sem sobrescrever outros itens e respeita teto de 20", () => {
    const initial = addUnits(EMPTY_DRAFT, uuid(1), 18);
    const plan = applyReorderToDraft(
      initial,
      [
        { product_id: uuid(1), name: "Brahma 600 ml", quantity: 5 },
        { product_id: uuid(2), name: "Heineken", quantity: 2 },
        { product_id: uuid(3), name: "Removida", quantity: 1 },
      ],
      catalog,
    );

    expect(plan.availableMatches).toBe(1);
    expect(plan.addedUnits).toBe(2);
    expect(plan.cappedAtLimit).toBe(true);
    expect(plan.unavailableNames).toEqual(["Heineken", "Removida"]);
    expect(plan.draft.lines).toEqual([{ productId: uuid(1), quantity: MAX_QUANTITY }]);
  });

  it("sinaliza quando nenhuma bebida está disponível", () => {
    const plan = applyReorderToDraft(
      EMPTY_DRAFT,
      [
        { product_id: uuid(2), name: "Heineken", quantity: 2 },
        { product_id: uuid(99), name: "Antiga", quantity: 1 },
      ],
      catalog,
    );
    expect(plan.availableMatches).toBe(0);
    expect(plan.addedUnits).toBe(0);
    expect(plan.draft).toEqual(EMPTY_DRAFT);
  });

  it("respeita teto de 15 bebidas distintas", () => {
    let fullDraft = EMPTY_DRAFT;
    for (let i = 10; i < 10 + MAX_DISTINCT_DRINKS; i++) {
      fullDraft = addUnits(fullDraft, uuid(i), 1);
    }
    const plan = applyReorderToDraft(
      fullDraft,
      [{ product_id: uuid(1), name: "Brahma 600 ml", quantity: 2 }],
      catalog,
    );
    expect(plan.skippedMaxDistinct).toBe(true);
    expect(plan.availableMatches).toBe(0);
    expect(plan.addedUnits).toBe(0);
  });
});
