import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPedidosService, PedidosInternalError, type RpcCall } from "./servico";

const ID = "b5833316-2e99-4179-be55-922436feb02e";
const OK_ORDER = {
  ok: true,
  public_id: ID,
  daily_number: 1,
  total_cents: 2800,
  table_number: 1,
  created_at: "2026-11-17T21:51:32+00:00",
  replayed: false,
};
const INPUT = {
  token: "ukuXTF3fVuiS",
  clientId: "44444444-4444-4444-8444-444444444444",
  idempotencyKey: "33333333-3333-4333-8333-333333333333",
  items: [{ product_id: ID, quantity: 2 }],
  note: "sem gelo",
};

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => errorSpy.mockRestore());

describe("cliente das funções do pedido", () => {
  it("chama a função certa com os nomes de parâmetro do banco e devolve o resultado validado", async () => {
    const call = vi.fn<RpcCall>(async () => ({ data: OK_ORDER, error: null }));
    const service = createPedidosService(call);

    expect(await service.placeOrder(INPUT)).toEqual(OK_ORDER);
    expect(call).toHaveBeenCalledWith("place_order", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
      p_idempotency_key: INPUT.idempotencyKey,
      p_items: INPUT.items,
      p_note: "sem gelo",
    });

    call.mockResolvedValueOnce({ data: { ok: false, code: "nao_encontrado" }, error: null });
    await service.getOrderStatus(ID);
    expect(call).toHaveBeenLastCalledWith("get_order_status", { p_public_id: ID });

    call.mockResolvedValueOnce({ data: { ok: false, code: "nao_encontrado" }, error: null });
    await service.cancelOrderByClient(ID, INPUT.clientId);
    expect(call).toHaveBeenLastCalledWith("cancel_order_by_client", {
      p_public_id: ID,
      p_client_id: INPUT.clientId,
    });

    call.mockResolvedValueOnce({
      data: { ok: true, kind: "waiter", table_number: 1, created_at: "x", already_open: false },
      error: null,
    });
    await service.createServiceCall({
      token: INPUT.token,
      clientId: INPUT.clientId,
      kind: "waiter",
    });
    expect(call).toHaveBeenLastCalledWith("create_service_call", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
      p_kind: "waiter",
    });

    call.mockResolvedValueOnce({ data: { ok: false, code: "nao_encontrado" }, error: null });
    await service.getMenu(ID);
    expect(call).toHaveBeenLastCalledWith("get_menu", { p_restaurant_id: ID });

    call.mockResolvedValueOnce({
      data: { ok: false, code: "mesa_invalida", reason: "inativa" },
      error: null,
    });
    await service.getTableByToken(INPUT.token);
    expect(call).toHaveBeenLastCalledWith("get_table_by_token", { p_token: INPUT.token });

    call.mockResolvedValueOnce({
      data: { ok: false, code: "mesa_invalida", reason: "inativa" },
      error: null,
    });
    await service.getTableClientHistory(INPUT.token);
    expect(call).toHaveBeenLastCalledWith("get_table_client_history", {
      p_token: INPUT.token,
      p_client_id: null,
    });

    call.mockResolvedValueOnce({
      data: {
        ok: true,
        server_time: "2026-11-26T12:00:00+00:00",
        table_number: 1,
        service_fee_percent: 10,
        session: null,
        my_tab: null,
        tabs: [],
        orders: [],
        open_calls: [],
      },
      error: null,
    });
    await service.getTableClientHistory(INPUT.token, INPUT.clientId);
    expect(call).toHaveBeenLastCalledWith("get_table_client_history", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
    });

    call.mockResolvedValueOnce({
      data: { ok: true, created_count: 1, already_open_count: 0, report_ids: [ID] },
      error: null,
    });
    await service.reportMissingItems({
      token: INPUT.token,
      clientId: INPUT.clientId,
      orderPublicId: ID,
      items: [{ order_item_id: ID, missing_quantity: 1 }],
      reason: "missing",
    });
    expect(call).toHaveBeenLastCalledWith("report_missing_items", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
      p_order_public_id: ID,
      p_items: [{ order_item_id: ID, missing_quantity: 1 }],
      p_reason: "missing",
      p_note: null,
    });

    call.mockResolvedValueOnce({
      data: { ok: true, changed: true, tab_id: ID, tab_number: 1, label: "João" },
      error: null,
    });
    await service.setClientTabLabel({
      token: INPUT.token,
      clientId: INPUT.clientId,
      label: "João",
    });
    expect(call).toHaveBeenLastCalledWith("set_client_tab_label", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
      p_label: "João",
    });
  });

  it("reportMissingItems e setClientTabLabel: recusa volta como valor e nota/label nulo é preservado", async () => {
    const call = vi.fn<RpcCall>(async () => ({
      data: { ok: false, code: "muitos_avisos" },
      error: null,
    }));
    const service = createPedidosService(call);

    await expect(
      service.reportMissingItems({
        token: INPUT.token,
        clientId: INPUT.clientId,
        orderPublicId: ID,
        items: [{ order_item_id: ID, missing_quantity: 2 }],
        reason: "wrong_item",
        note: "veio outra marca",
      }),
    ).resolves.toEqual({ ok: false, code: "muitos_avisos" });
    expect(call).toHaveBeenLastCalledWith("report_missing_items", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
      p_order_public_id: ID,
      p_items: [{ order_item_id: ID, missing_quantity: 2 }],
      p_reason: "wrong_item",
      p_note: "veio outra marca",
    });

    call.mockResolvedValueOnce({ data: { ok: false, code: "ficha_nao_encontrada" }, error: null });
    await expect(
      service.setClientTabLabel({
        token: INPUT.token,
        clientId: INPUT.clientId,
        label: null,
      }),
    ).resolves.toEqual({ ok: false, code: "ficha_nao_encontrada" });
    expect(call).toHaveBeenLastCalledWith("set_client_tab_label", {
      p_token: INPUT.token,
      p_client_id: INPUT.clientId,
      p_label: null,
    });
  });

  it("observação ausente vai como nula", async () => {
    const call = vi.fn<RpcCall>(async () => ({ data: OK_ORDER, error: null }));
    await createPedidosService(call).placeOrder({ ...INPUT, note: undefined });
    expect(call.mock.calls[0][1]).toMatchObject({ p_note: null });
  });

  it("recusa de negócio volta como valor, não como exceção", async () => {
    const refusal = { ok: false, code: "muitos_pedidos", reason: "aparelho" };
    const service = createPedidosService(async () => ({ data: refusal, error: null }));
    await expect(service.placeOrder(INPUT)).resolves.toEqual(refusal);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("resposta fora do contrato: registra no log (sem os dados) e lança erro interno", async () => {
    const service = createPedidosService(async () => ({
      data: { ok: true, public_id: "segredo-do-cliente", total_cents: "muito" },
      error: null,
    }));
    const error = await service.placeOrder(INPUT).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PedidosInternalError);
    expect((error as Error).message).toBe("resposta fora do contrato");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = String(errorSpy.mock.calls[0].join(" "));
    expect(logged).toContain("place_order");
    expect(logged).toContain("resposta fora do contrato");
    expect(logged).toContain("ok=true");
    expect(logged).not.toContain("segredo-do-cliente");
    expect(logged).not.toContain("muito");
  });

  it("recusa com código desconhecido também é fora do contrato", async () => {
    const service = createPedidosService(async () => ({
      data: { ok: false, code: "codigo_novo" },
      error: null,
    }));
    await expect(service.placeOrder(INPUT)).rejects.toBeInstanceOf(PedidosInternalError);
    expect(String(errorSpy.mock.calls[0].join(" "))).toContain("code=codigo_novo");
  });

  it("erro do banco: registra o detalhe e lança erro interno sem repassá-lo", async () => {
    const service = createPedidosService(async () => ({
      data: null,
      error: { message: "permission denied for function place_order", code: "42501" },
    }));
    const error = await service.placeOrder(INPUT).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PedidosInternalError);
    expect((error as Error).message).not.toContain("permission denied");
    expect(String(errorSpy.mock.calls[0].join(" "))).toContain("permission denied");
  });

  it("falha de rede: registra e lança erro interno", async () => {
    const service = createPedidosService(async () => {
      throw new TypeError("fetch failed: ECONNREFUSED 127.0.0.1:54321");
    });
    const error = await service.getMenu(ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PedidosInternalError);
    expect((error as Error).message).not.toContain("ECONNREFUSED");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("data nula (função sem retorno) é fora do contrato", async () => {
    const service = createPedidosService(async () => ({ data: null, error: null }));
    await expect(service.getOrderStatus(ID)).rejects.toBeInstanceOf(PedidosInternalError);
  });
});
