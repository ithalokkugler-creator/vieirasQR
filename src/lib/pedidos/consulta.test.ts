import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POLL_INTERVAL_MS } from "./acompanhamento";
import { createPoller, fetchOrder, type PollOutcome } from "./consulta";

const id = "00000000-0000-4000-8000-000000000001";

const wire = {
  public_id: id,
  status: "pending",
  daily_number: 27,
  table_number: 12,
  total_cents: 2700,
  created_at: "2026-11-18T00:46:00.000Z",
  accepted_at: null,
  delivered_at: null,
  cancelled_at: null,
  cancel_reason: null,
  cancelled_by: null,
  items: [{ name: "Coca", quantity: 1 }],
  server_time: "2026-11-18T00:46:05.000Z",
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(outcomes: PollOutcome[] = [], visible = true) {
  const state = { visible, calls: 0 };
  const run = vi.fn(async () => {
    const outcome = outcomes[state.calls] ?? "continue";
    state.calls++;
    return outcome;
  });
  const poller = createPoller({ run, isVisible: () => state.visible });
  return { state, run, poller };
}

describe("intervalo da consulta", () => {
  it("consulta a cada 5 s enquanto a aba está visível", async () => {
    expect(POLL_INTERVAL_MS).toBe(5000);
    const { run, poller } = setup();
    poller.start();
    expect(run).not.toHaveBeenCalled(); // a página já veio pronta do servidor: não consulta de cara

    await vi.advanceTimersByTimeAsync(4999);
    expect(run).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(4);
    poller.stop();
  });

  it("'immediately' consulta já (uma página que voltou de escondida)", async () => {
    const { run, poller } = setup();
    poller.start({ immediately: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("não consulta com a aba escondida e consulta na hora ao voltar a ficar visível", async () => {
    const { state, run, poller } = setup();
    poller.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(1);

    state.visible = false;
    poller.visibilityChanged();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);

    state.visible = true;
    poller.visibilityChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2); // imediatamente, sem esperar os 5 s
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(3);
    poller.stop();
  });

  it("uma rodada que termina com a aba já escondida não agenda a próxima", async () => {
    const { state, run, poller } = setup();
    poller.start();
    await vi.advanceTimersByTimeAsync(5000);
    state.visible = false;
    poller.visibilityChanged();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(1);
    poller.stop();
  });
});

describe("parada da consulta", () => {
  it("para quando a rodada diz 'stop' (entregue ou cancelado) e nunca mais consulta", async () => {
    const { run, poller } = setup(["continue", "stop"]);
    poller.start();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(poller.running).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);

    // nem ao voltar a ficar visível, nem ao pedir "consulta já"
    poller.visibilityChanged();
    poller.refreshNow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("stop() manual cancela a rodada agendada", async () => {
    const { run, poller } = setup();
    poller.start();
    await vi.advanceTimersByTimeAsync(2000);
    poller.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).not.toHaveBeenCalled();
  });

  it("falha na rodada (erro lançado) não para a consulta: tenta de novo na próxima", async () => {
    const run = vi.fn<() => Promise<PollOutcome>>().mockRejectedValueOnce(new Error("rede"));
    run.mockResolvedValue("continue");
    const poller = createPoller({ run, isVisible: () => true });
    poller.start();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("duas rodadas nunca se sobrepõem: voltar a ficar visível durante uma consulta não abre outra", async () => {
    let release: (outcome: PollOutcome) => void = () => {};
    const run = vi.fn(
      () =>
        new Promise<PollOutcome>((resolve) => {
          release = resolve;
        }),
    );
    const poller = createPoller({ run, isVisible: () => true });
    poller.start({ immediately: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    poller.visibilityChanged();
    poller.refreshNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    release("continue");
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("resposta que chega depois do stop() é ignorada (não reagenda)", async () => {
    let release: (outcome: PollOutcome) => void = () => {};
    const run = vi.fn(
      () =>
        new Promise<PollOutcome>((resolve) => {
          release = resolve;
        }),
    );
    const poller = createPoller({ run, isVisible: () => true });
    poller.start({ immediately: true });
    await vi.advanceTimersByTimeAsync(0);
    poller.stop();
    release("continue");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("fetchOrder", () => {
  const reply = (status: number, data: unknown) =>
    new Response(typeof data === "string" ? data : JSON.stringify(data), { status });

  it("200: devolve o pedido já conferido", async () => {
    const fetchImpl = vi.fn(async () => reply(200, wire));
    const result = await fetchOrder(id, { fetchImpl });
    expect(result).toEqual({ kind: "ok", order: wire });
    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/pedidos/${id}`,
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("404: 'gone'; qualquer outra falha (500, rede, texto torto, formato errado): 'error'", async () => {
    expect(
      await fetchOrder(id, { fetchImpl: async () => reply(404, { code: "nao_encontrado" }) }),
    ).toEqual({ kind: "gone" });
    expect(await fetchOrder(id, { fetchImpl: async () => reply(500, {}) })).toEqual({
      kind: "error",
    });
    expect(await fetchOrder(id, { fetchImpl: async () => reply(200, "<html>") })).toEqual({
      kind: "error",
    });
    expect(
      await fetchOrder(id, { fetchImpl: async () => reply(200, { ...wire, status: "?" }) }),
    ).toEqual({ kind: "error" });
    expect(
      await fetchOrder(id, {
        fetchImpl: async () => {
          throw new TypeError("Failed to fetch");
        },
      }),
    ).toEqual({ kind: "error" });
  });

  it("id que não é uuid: 'gone', sem consultar", async () => {
    const fetchImpl = vi.fn();
    expect(await fetchOrder("abc", { fetchImpl })).toEqual({ kind: "gone" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sem resposta no prazo: aborta e devolve 'error'", async () => {
    const fetchImpl = (_: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("abort", "AbortError")),
        );
      });
    const pending = fetchOrder(id, { fetchImpl, timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: "error" });
  });
});
