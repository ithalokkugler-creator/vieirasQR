import { describe, expect, it } from "vitest";
import {
  cancelOrderResultSchema,
  menuResultSchema,
  orderStatusResultSchema,
  placeOrderResultSchema,
  serviceCallResultSchema,
  tableLookupResultSchema,
} from "./contratos";

const ID = "b5833316-2e99-4179-be55-922436feb02e";
const RID = "11111111-1111-4111-8111-111111111111";
const TS = "2026-11-17T21:51:32.534541+00:00";

describe("contrato de place_order", () => {
  it("aceita o sucesso e cada recusa documentada", () => {
    const samples = [
      {
        ok: true,
        public_id: ID,
        daily_number: 1,
        total_cents: 2800,
        table_number: 1,
        created_at: TS,
        replayed: false,
      },
      { ok: false, code: "mesa_invalida", reason: "bloqueada" },
      { ok: false, code: "pedidos_fechados", reason: "pausado", paused_until: TS },
      {
        ok: false,
        code: "pedidos_fechados",
        reason: "fora_do_horario",
        next_open_at: TS,
        timezone: "America/Sao_Paulo",
      },
      { ok: false, code: "pedidos_fechados", reason: "fora_do_horario", next_open_at: null },
      { ok: false, code: "pedidos_fechados", reason: "painel_offline" },
      { ok: false, code: "muitos_pedidos", reason: "mesa" },
      {
        ok: false,
        code: "esgotado",
        items: [{ product_id: ID, name: "Heineken long neck", reason: "esgotado" }],
      },
      { ok: false, code: "pedido_invalido", reason: "quantidade_invalida" },
    ];
    for (const sample of samples) {
      expect(placeOrderResultSchema.safeParse(sample).success, JSON.stringify(sample)).toBe(true);
    }
  });

  it("recusa o que foge do contrato", () => {
    const bad = [
      null,
      "ok",
      {},
      { ok: true },
      {
        ok: true,
        public_id: "x",
        daily_number: 1,
        total_cents: 1,
        table_number: 1,
        created_at: TS,
        replayed: false,
      },
      {
        ok: true,
        public_id: ID,
        daily_number: 1.5,
        total_cents: 1,
        table_number: 1,
        created_at: TS,
        replayed: false,
      },
      { ok: false, code: "codigo_novo", reason: "x" },
      { ok: false, code: "mesa_invalida", reason: "motivo_novo" },
      { ok: false, code: "esgotado", items: [] },
      { ok: false, code: "pedido_invalido" },
    ];
    for (const sample of bad) {
      expect(placeOrderResultSchema.safeParse(sample).success, JSON.stringify(sample)).toBe(false);
    }
  });

  it("ignora campos a mais que o banco passe a devolver", () => {
    const parsed = placeOrderResultSchema.parse({
      ok: true,
      public_id: ID,
      daily_number: 1,
      total_cents: 1,
      table_number: 1,
      created_at: TS,
      replayed: true,
      novo_campo: 1,
    });
    expect(parsed).not.toHaveProperty("novo_campo");
  });
});

describe("contrato das demais funções", () => {
  it("get_order_status", () => {
    const ok = {
      ok: true,
      public_id: ID,
      status: "pending",
      daily_number: 1,
      table_number: 1,
      total_cents: 2800,
      created_at: TS,
      accepted_at: null,
      delivered_at: null,
      cancelled_at: null,
      cancel_reason: null,
      cancelled_by: null,
      items: [{ name: "Brahma 600 ml", quantity: 2 }],
      server_time: TS,
    };
    expect(orderStatusResultSchema.safeParse(ok).success).toBe(true);
    expect(orderStatusResultSchema.safeParse({ ok: false, code: "nao_encontrado" }).success).toBe(
      true,
    );
    expect(orderStatusResultSchema.safeParse({ ...ok, status: "atrasado" }).success).toBe(false);
    expect(orderStatusResultSchema.safeParse({ ...ok, items: [{ name: "x" }] }).success).toBe(
      false,
    );
  });

  it("cancel_order_by_client", () => {
    for (const sample of [
      { ok: true, status: "cancelled", cancelled_by: "client", replayed: false },
      { ok: false, code: "nao_encontrado" },
      { ok: false, code: "nao_cancelavel", status: "preparing", cancelled_by: null },
      { ok: false, code: "nao_cancelavel", status: "cancelled", cancelled_by: "staff" },
    ]) {
      expect(cancelOrderResultSchema.safeParse(sample).success, JSON.stringify(sample)).toBe(true);
    }
    expect(
      cancelOrderResultSchema.safeParse({
        ok: true,
        status: "cancelled",
        cancelled_by: "staff",
        replayed: false,
      }).success,
    ).toBe(false);
  });

  it("create_service_call", () => {
    expect(
      serviceCallResultSchema.safeParse({
        ok: true,
        kind: "bill",
        table_number: 3,
        created_at: TS,
        already_open: true,
      }).success,
    ).toBe(true);
    expect(
      serviceCallResultSchema.safeParse({ ok: false, code: "mesa_invalida", reason: "inativa" })
        .success,
    ).toBe(true);
    // mesa bloqueada pode chamar: o banco nunca responde "bloqueada" aqui
    expect(
      serviceCallResultSchema.safeParse({ ok: false, code: "mesa_invalida", reason: "bloqueada" })
        .success,
    ).toBe(false);
    expect(
      serviceCallResultSchema.safeParse({
        ok: true,
        kind: "pizza",
        table_number: 3,
        created_at: TS,
        already_open: false,
      }).success,
    ).toBe(false);
  });

  it("get_table_by_token", () => {
    const base = { ok: true, restaurant_id: RID, restaurant_name: "Vieiras", table_number: 7 };
    for (const ordering of [
      { accepting: true },
      { accepting: false, reason: "mesa_bloqueada" },
      { accepting: false, reason: "pausado", paused_until: TS },
      {
        accepting: false,
        reason: "fora_do_horario",
        next_open_at: null,
        timezone: "America/Sao_Paulo",
      },
    ]) {
      expect(tableLookupResultSchema.safeParse({ ...base, ordering }).success).toBe(true);
    }
    expect(
      tableLookupResultSchema.safeParse({ ...base, ordering: { accepting: false } }).success,
    ).toBe(false);
    expect(
      tableLookupResultSchema.safeParse({
        ok: false,
        code: "mesa_invalida",
        reason: "nao_encontrada",
      }).success,
    ).toBe(true);
  });

  it("get_menu", () => {
    const product = {
      id: ID,
      name: "Brahma 600 ml",
      description: null,
      price_cents: 1400,
      image_thumb_path: null,
      image_full_path: null,
      image_credit: null,
      image_source_url: null,
      is_available: true,
      is_alcoholic: true,
      is_featured: false,
      sort_order: 10,
    };
    const menu = {
      ok: true,
      restaurant: {
        id: RID,
        name: "Vieiras",
        logo_path: null,
        accent_color: null,
        notice: null,
        service_fee_percent: 10.5,
      },
      categories: [{ id: ID, name: "Cervejas", icon: "beer", sort_order: 10, products: [product] }],
    };
    expect(menuResultSchema.safeParse(menu).success).toBe(true);
    expect(menuResultSchema.safeParse({ ok: false, code: "nao_encontrado" }).success).toBe(true);
    expect(
      menuResultSchema.safeParse({
        ...menu,
        categories: [{ ...menu.categories[0], products: [{ ...product, price_cents: "14" }] }],
      }).success,
    ).toBe(false);
  });
});
