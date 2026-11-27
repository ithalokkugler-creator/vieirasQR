import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chamado, iso, pedido, retrato, uuid } from "../../../tests/apoio/balcao";
import {
  advanceOrderResultSchema,
  balcaoTopic,
  closeTableSessionResultSchema,
  createTestOrderResultSchema,
  markOrderSeenResultSchema,
  panelSnapshotResultSchema,
  recordPanelHeartbeatResultSchema,
  resolveServiceCallResultSchema,
  setOrderingPausedResultSchema,
  setTableOrderingBlockedResultSchema,
  staffCancelOrderResultSchema,
  staffPlaceOrderResultSchema,
  undoDeliveryResultSchema,
} from "./contratos";

const id = () => uuid();
const SQL = readFileSync(
  path.resolve(__dirname, "../../../supabase/migrations/20261118100200_balcao_funcoes.sql"),
  "utf8",
);

describe("contratos das funções do balcão", () => {
  it("advance_order: avançou, outro painel já mudou e recusas", () => {
    const publicId = id();
    expect(
      advanceOrderResultSchema.safeParse({
        ok: true,
        changed: true,
        public_id: publicId,
        from_status: "pending",
        status: "preparing",
        seen_at: iso(1),
        accepted_at: iso(1),
        delivered_at: null,
      }).success,
    ).toBe(true);
    expect(
      advanceOrderResultSchema.safeParse({
        ok: true,
        changed: false,
        public_id: publicId,
        status: "delivered",
      }).success,
    ).toBe(true);
    for (const recusa of [
      { ok: false, code: "sem_permissao" },
      { ok: false, code: "parametros_ausentes" },
      { ok: false, code: "nao_encontrado" },
      { ok: false, code: "estado_invalido", status: "cancelled" },
    ]) {
      expect(advanceOrderResultSchema.safeParse(recusa).success, recusa.code).toBe(true);
    }
    // estado desconhecido e código desconhecido NÃO passam: viram erro interno
    expect(
      advanceOrderResultSchema.safeParse({ ok: false, code: "estado_invalido", status: "x" })
        .success,
    ).toBe(false);
    expect(advanceOrderResultSchema.safeParse({ ok: false, code: "inventado" }).success).toBe(
      false,
    );
    expect(advanceOrderResultSchema.safeParse({ ok: true }).success).toBe(false);
  });

  it("mark_order_seen, staff_cancel_order e undo_delivery", () => {
    const publicId = id();
    expect(
      markOrderSeenResultSchema.safeParse({
        ok: true,
        changed: false,
        public_id: publicId,
        seen_at: iso(5),
      }).success,
    ).toBe(true);
    expect(
      staffCancelOrderResultSchema.safeParse({
        ok: true,
        changed: true,
        public_id: publicId,
        status: "cancelled",
        cancel_reason: null,
      }).success,
    ).toBe(true);
    for (const code of ["motivo_invalido", "texto_longo", "nao_encontrado", "sem_permissao"]) {
      expect(staffCancelOrderResultSchema.safeParse({ ok: false, code }).success, code).toBe(true);
    }
    expect(
      staffCancelOrderResultSchema.safeParse({
        ok: false,
        code: "nao_cancelavel",
        status: "delivered",
      }).success,
    ).toBe(true);
    expect(
      undoDeliveryResultSchema.safeParse({
        ok: true,
        changed: true,
        public_id: publicId,
        status: "preparing",
      }).success,
    ).toBe(true);
    expect(
      undoDeliveryResultSchema.safeParse({
        ok: false,
        code: "prazo_expirado",
        delivered_at: iso(9),
      }).success,
    ).toBe(true);
    expect(undoDeliveryResultSchema.safeParse({ ok: false, code: "prazo_expirado" }).success).toBe(
      false,
    );
  });

  it("resolve_service_call, close_table_session e set_table_ordering_blocked", () => {
    expect(
      resolveServiceCallResultSchema.safeParse({
        ok: true,
        changed: true,
        id: id(),
        status: "done",
        resolved_at: iso(2),
      }).success,
    ).toBe(true);
    expect(
      closeTableSessionResultSchema.safeParse({
        ok: true,
        closed: true,
        session_id: id(),
        table_number: 12,
        orders_count: 3,
        total_cents: 4200,
        open_orders: 1,
        forced: true,
      }).success,
    ).toBe(true);
    expect(
      closeTableSessionResultSchema.safeParse({
        ok: true,
        closed: false,
        reason: "sem_comanda_aberta",
      }).success,
    ).toBe(true);
    expect(
      closeTableSessionResultSchema.safeParse({
        ok: false,
        code: "pedidos_abertos",
        open_orders: 2,
      }).success,
    ).toBe(true);
    expect(
      closeTableSessionResultSchema.safeParse({ ok: false, code: "pedidos_abertos" }).success,
    ).toBe(false);
    expect(
      setTableOrderingBlockedResultSchema.safeParse({
        ok: true,
        table_id: id(),
        table_number: 4,
        ordering_blocked: true,
      }).success,
    ).toBe(true);
  });

  it("set_ordering_paused, heartbeat, pedido do balcão e pedido de teste", () => {
    expect(
      setOrderingPausedResultSchema.safeParse({ ok: true, paused_until: iso(3) }).success,
    ).toBe(true);
    expect(setOrderingPausedResultSchema.safeParse({ ok: true, paused_until: null }).success).toBe(
      true,
    );
    expect(
      setOrderingPausedResultSchema.safeParse({ ok: false, code: "minutos_invalidos" }).success,
    ).toBe(true);
    expect(
      recordPanelHeartbeatResultSchema.safeParse({ ok: true, server_time: iso(4) }).success,
    ).toBe(true);

    const ok = {
      ok: true,
      public_id: id(),
      daily_number: 7,
      total_cents: 1400,
      table_number: 12,
      created_at: iso(6),
      replayed: false,
    };
    expect(staffPlaceOrderResultSchema.safeParse(ok).success).toBe(true);
    expect(
      createTestOrderResultSchema.safeParse({ ...ok, daily_number: 9001, table_number: 0 }).success,
    ).toBe(true);
    expect(staffPlaceOrderResultSchema.safeParse({ ...ok, total_cents: "1400" }).success).toBe(
      false,
    );
    for (const recusa of [
      { ok: false, code: "mesa_invalida", reason: "inativa" },
      { ok: false, code: "pedido_invalido", reason: "lista_vazia" },
      {
        ok: false,
        code: "esgotado",
        items: [{ product_id: id(), name: "Heineken", reason: "esgotado" }],
      },
    ]) {
      expect(staffPlaceOrderResultSchema.safeParse(recusa).success, recusa.code).toBe(true);
    }
    expect(createTestOrderResultSchema.safeParse({ ok: false, code: "sem_bebidas" }).success).toBe(
      true,
    );
    expect(
      staffPlaceOrderResultSchema.safeParse({ ok: false, code: "esgotado", items: [] }).success,
    ).toBe(false);
  });

  it("get_panel_snapshot: retrato completo, campos a mais passam, campo faltando não", () => {
    const completo = retrato({
      orders: [pedido({ seen_at: iso(7) })],
      service_calls: [chamado()],
      history: [
        {
          public_id: id(),
          daily_number: 3,
          table_number: 4,
          status: "cancelled",
          source: "qr",
          total_cents: 900,
          created_at: iso(1),
          accepted_at: null,
          delivered_at: null,
          cancelled_at: iso(2),
          cancel_reason: "Bebida acabou",
          cancelled_by: "staff",
          can_undo: false,
          items: [{ name: "Coca", quantity: 1 }],
        },
      ],
      sold_out: [{ id: id(), name: "Heineken" }],
      tables: [
        {
          id: id(),
          number: 1,
          active: true,
          ordering_blocked: false,
          seats: 4,
          session: {
            id: id(),
            opened_at: iso(1),
            orders_count: 2,
            open_orders: 1,
            total_cents: 5000,
          },
        },
        { id: id(), number: 2, active: true, ordering_blocked: true, seats: 2, session: null },
      ],
    });
    expect(panelSnapshotResultSchema.safeParse(completo).success).toBe(true);
    expect(panelSnapshotResultSchema.safeParse({ ...completo, campo_novo: 1 }).success).toBe(true);
    expect(panelSnapshotResultSchema.safeParse({ ok: false, code: "sem_permissao" }).success).toBe(
      true,
    );

    const { stats: _stats, ...semStats } = completo;
    void _stats;
    expect(panelSnapshotResultSchema.safeParse(semStats).success).toBe(false);
    expect(
      panelSnapshotResultSchema.safeParse({
        ...completo,
        orders: [{ ...pedido(), status: "delivered" }],
      }).success,
    ).toBe(false);
    expect(
      panelSnapshotResultSchema.safeParse(retrato({ restaurant: { warn_after_s: 0 } })).success,
    ).toBe(false);
  });

  it("todo código de recusa que o SQL das funções devolve é conhecido por algum schema", () => {
    const codigosNoSql = new Set([...SQL.matchAll(/'code', '([a-z_]+)'/g)].map((m) => m[1]));
    expect(codigosNoSql.size).toBeGreaterThan(10);
    const schemas = [
      advanceOrderResultSchema,
      markOrderSeenResultSchema,
      staffCancelOrderResultSchema,
      undoDeliveryResultSchema,
      resolveServiceCallResultSchema,
      closeTableSessionResultSchema,
      setTableOrderingBlockedResultSchema,
      setOrderingPausedResultSchema,
      staffPlaceOrderResultSchema,
      createTestOrderResultSchema,
      recordPanelHeartbeatResultSchema,
    ];
    const descritos = JSON.stringify(schemas.map((s) => s.toJSONSchema()));
    for (const codigo of codigosNoSql) {
      expect(descritos, codigo).toContain(`"${codigo}"`);
    }
  });

  it("o tópico do canal é balcao:<restaurant_id>", () => {
    expect(balcaoTopic("abc")).toBe("balcao:abc");
  });
});
