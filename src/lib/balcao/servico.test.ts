import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retrato } from "../../../tests/apoio/balcao";
import { BalcaoInternalError, createBalcaoService, type BalcaoRpcCall } from "./servico";

const ID = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";

let erros: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  erros = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => erros.mockRestore());

function servicoCom(data: unknown, error: { message: string; code?: string } | null = null) {
  const call = vi.fn<BalcaoRpcCall>(async () => ({ data, error }));
  return { call, service: createBalcaoService(call) };
}

describe("servico do balcão", () => {
  it("chama a função certa com os parâmetros certos e devolve o resultado validado", async () => {
    const { call, service } = servicoCom({
      ok: true,
      changed: false,
      public_id: ID,
      status: "delivered",
    });
    const r = await service.advanceOrder(ID, "pending");
    expect(r).toMatchObject({ ok: true, changed: false });
    expect(call).toHaveBeenCalledWith(
      "advance_order",
      { p_public_id: ID, p_expected_status: "pending" },
      undefined,
    );
  });

  it("cada método manda os nomes de parâmetro do banco", async () => {
    const { call, service } = servicoCom({ ok: false, code: "sem_permissao" });
    await service.markOrderSeen(ID);
    await service.staffCancelOrder(ID, "outro", "sem copo");
    await service.undoDelivery(ID);
    await service.resolveServiceCall(ID);
    await service.closeTableSession(ID, true);
    await service.setTableOrderingBlocked(ID, true);
    await service.setOrderingPaused(10).catch(() => {});
    await service.staffPlaceOrder({
      tableId: ID,
      items: [{ product_id: ID, quantity: 2 }],
      note: null,
      idempotencyKey: ID,
    });
    await service.staffPlaceOrder({
      tableId: ID,
      items: [{ product_id: ID, quantity: 1 }],
      note: "sem gelo",
      idempotencyKey: ID2,
      tabId: ID2,
    });
    await service.createTestOrder().catch(() => {});
    await service.recordPanelHeartbeat().catch(() => {});
    await service.recordPanelHeartbeat(undefined, true).catch(() => {});
    await service.closeTableTab(ID).catch(() => {});
    await service.closeTableTab(ID, true).catch(() => {});
    await service.renameTableTab(ID, "João").catch(() => {});
    await service.mergeTableTabs(ID, ID2).catch(() => {});
    await service.createManualTab(ID).catch(() => {});
    await service.createManualTab(ID, "Balcão").catch(() => {});
    await service.resolveMissingItemReport(ID).catch(() => {});
    await service
      .staffUpdateOrderItems(ID, [{ order_item_id: ID2, quantity: 1 }], "Faltou 1 unidade")
      .catch(() => {});
    const chamadas = call.mock.calls.map(([fn, args]) => [fn, args]);
    expect(chamadas).toEqual([
      ["mark_order_seen", { p_public_id: ID }],
      ["staff_cancel_order", { p_public_id: ID, p_reason: "outro", p_note: "sem copo" }],
      ["undo_delivery", { p_public_id: ID }],
      ["resolve_service_call", { p_call_id: ID }],
      ["close_table_session", { p_table_id: ID, p_force: true }],
      ["set_table_ordering_blocked", { p_table_id: ID, p_blocked: true }],
      ["set_ordering_paused", { p_minutes: 10 }],
      [
        "staff_place_order",
        {
          p_table_id: ID,
          p_items: [{ product_id: ID, quantity: 2 }],
          p_note: null,
          p_idempotency_key: ID,
          p_tab_id: null,
        },
      ],
      [
        "staff_place_order",
        {
          p_table_id: ID,
          p_items: [{ product_id: ID, quantity: 1 }],
          p_note: "sem gelo",
          p_idempotency_key: ID2,
          p_tab_id: ID2,
        },
      ],
      ["create_test_order", {}],
      ["record_panel_heartbeat", { p_as_counter: false }],
      ["record_panel_heartbeat", { p_as_counter: true }],
      ["close_table_tab", { p_tab_id: ID, p_force: false }],
      ["close_table_tab", { p_tab_id: ID, p_force: true }],
      ["rename_table_tab", { p_tab_id: ID, p_label: "João" }],
      ["merge_table_tabs", { p_source_tab_id: ID, p_target_tab_id: ID2 }],
      ["create_manual_tab", { p_table_id: ID, p_label: null }],
      ["create_manual_tab", { p_table_id: ID, p_label: "Balcão" }],
      ["resolve_missing_item_report", { p_report_id: ID }],
      [
        "staff_update_order_items",
        {
          p_public_id: ID,
          p_items: [{ order_item_id: ID2, quantity: 1 }],
          p_reason: "Faltou 1 unidade",
        },
      ],
    ]);
  });

  it("valida respostas de sucesso e recusa das novas funções de fichas, faltas e ajuste", async () => {
    await expect(
      servicoCom({
        ok: true,
        closed: true,
        tab_id: ID,
        tab_number: 2,
        session_id: ID2,
        table_number: 7,
        orders_count: 3,
        total_cents: 4200,
        open_orders: 0,
        forced: false,
      }).service.closeTableTab(ID),
    ).resolves.toMatchObject({ ok: true, closed: true, tab_number: 2 });

    await expect(
      servicoCom({
        ok: true,
        changed: true,
        id: ID,
        tab_number: 1,
        label: "Ana",
      }).service.renameTableTab(ID, "Ana"),
    ).resolves.toMatchObject({ ok: true, changed: true, label: "Ana" });

    await expect(
      servicoCom({
        ok: true,
        source_tab_id: ID,
        source_tab_number: 1,
        target_tab_id: ID2,
        target_tab_number: 2,
        moved_orders: 2,
      }).service.mergeTableTabs(ID, ID2),
    ).resolves.toMatchObject({ ok: true, moved_orders: 2 });

    await expect(
      servicoCom({
        ok: true,
        id: ID,
        session_id: ID2,
        table_id: ID,
        table_number: 5,
        tab_number: 3,
        label: null,
      }).service.createManualTab(ID),
    ).resolves.toMatchObject({ ok: true, tab_number: 3 });

    await expect(
      servicoCom({
        ok: true,
        changed: true,
        id: ID,
        status: "resolved",
        resolved_at: "2026-11-26T12:00:00+00:00",
      }).service.resolveMissingItemReport(ID),
    ).resolves.toMatchObject({ ok: true, status: "resolved" });

    await expect(
      servicoCom({
        ok: true,
        changed: true,
        public_id: ID,
        status: "delivered",
        total_cents: 1400,
        cancelled: false,
      }).service.staffUpdateOrderItems(ID, [{ order_item_id: ID2, quantity: 1 }], "Ajuste"),
    ).resolves.toMatchObject({ ok: true, changed: true, cancelled: false });

    await expect(
      servicoCom({ ok: false, code: "pedido_invalido" }).service.staffUpdateOrderItems(
        ID,
        [{ order_item_id: ID2, quantity: 1 }],
        "Ajuste",
      ),
    ).resolves.toEqual({ ok: false, code: "pedido_invalido" });
  });

  it("recordPanelHeartbeat envia p_as_counter e repassa AbortSignal", async () => {
    const { call, service } = servicoCom({
      ok: true,
      recorded: false,
      reason: "owner_not_counter",
      server_time: "2026-11-26T12:00:00+00:00",
    });
    const signal = new AbortController().signal;
    const r = await service.recordPanelHeartbeat(signal, true);
    expect(r).toEqual({
      ok: true,
      recorded: false,
      reason: "owner_not_counter",
      server_time: "2026-11-26T12:00:00+00:00",
    });
    expect(call).toHaveBeenCalledWith("record_panel_heartbeat", { p_as_counter: true }, signal);
  });

  it("recusa de negócio volta como valor, não como exceção", async () => {
    const { service } = servicoCom({ ok: false, code: "pedidos_abertos", open_orders: 2 });
    await expect(service.closeTableSession(ID)).resolves.toEqual({
      ok: false,
      code: "pedidos_abertos",
      open_orders: 2,
    });
  });

  it("retrato válido passa; passa o AbortSignal adiante", async () => {
    const { call, service } = servicoCom(retrato());
    const signal = new AbortController().signal;
    const r = await service.getPanelSnapshot(signal);
    expect(r.ok).toBe(true);
    expect(call).toHaveBeenCalledWith("get_panel_snapshot", {}, signal);
  });

  it("erro do banco, rede caída e resposta fora do contrato lançam erro interno e logam sem dados", async () => {
    await expect(
      servicoCom(null, { message: "permission denied", code: "42501" }).service.getPanelSnapshot(),
    ).rejects.toBeInstanceOf(BalcaoInternalError);

    const rede = createBalcaoService(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(rede.recordPanelHeartbeat()).rejects.toBeInstanceOf(BalcaoInternalError);

    const { service } = servicoCom({
      ok: true,
      status: "x",
      note: "observação secreta do cliente",
    });
    await expect(service.advanceOrder(ID)).rejects.toBeInstanceOf(BalcaoInternalError);
    const log = erros.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");
    expect(log).toContain("resposta fora do contrato");
    expect(log).not.toContain("secreta");
  });
});
