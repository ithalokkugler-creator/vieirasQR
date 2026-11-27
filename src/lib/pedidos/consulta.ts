import { parseOrderView, POLL_INTERVAL_MS, type OrderView } from "./acompanhamento";
import { isUuid } from "./client-id";

/**
 * Consulta periódica do estado do pedido, sem React: um "relógio de consulta" que roda uma tarefa a
 * cada 5 s SÓ enquanto a aba está visível, roda na hora ao voltar a ficar visível, e para quando a
 * tarefa diz que acabou (pedido entregue ou cancelado). Sem Realtime nesta etapa.
 */

export type PollOutcome = "continue" | "stop";

type TimerApi = {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export type PollerOptions = {
  /** A tarefa de cada rodada. Lançar erro conta como "continue" (a próxima rodada tenta de novo). */
  run: () => Promise<PollOutcome>;
  isVisible: () => boolean;
  intervalMs?: number;
  timers?: TimerApi;
};

const defaultTimers: TimerApi = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createPoller({
  run,
  isVisible,
  intervalMs = POLL_INTERVAL_MS,
  timers = defaultTimers,
}: PollerOptions) {
  let timer: unknown = null;
  let stopped = true;
  let inFlight = false;
  let generation = 0;

  function clearTimer() {
    if (timer !== null) timers.clear(timer);
    timer = null;
  }

  function schedule() {
    clearTimer();
    if (stopped || !isVisible()) return;
    timer = timers.set(() => void tick(), intervalMs);
  }

  async function tick() {
    timer = null;
    if (stopped || inFlight || !isVisible()) return;
    inFlight = true;
    const mine = generation;
    let outcome: PollOutcome = "continue";
    try {
      outcome = await run();
    } catch {
      outcome = "continue";
    } finally {
      inFlight = false;
    }
    if (stopped || mine !== generation) return; // parou (ou recomeçou) enquanto esperava a resposta
    if (outcome === "stop") {
      stop();
      return;
    }
    schedule();
  }

  function stop() {
    stopped = true;
    generation++;
    clearTimer();
  }

  return {
    /** Começa a consultar. `immediately`: roda uma rodada já (ex.: a página voltou depois de um tempo). */
    start({ immediately = false }: { immediately?: boolean } = {}) {
      stop();
      stopped = false;
      if (immediately && isVisible()) void tick();
      else schedule();
    },
    stop,
    /** A aba ficou visível (consulta já) ou escondida (para o relógio). */
    visibilityChanged() {
      if (stopped) return;
      if (isVisible()) {
        clearTimer();
        void tick();
      } else {
        clearTimer();
      }
    },
    /** Consulta já (a internet voltou, o pedido acabou de ser cancelado...). */
    refreshNow() {
      if (stopped) return;
      clearTimer();
      void tick();
    },
    get running() {
      return !stopped;
    },
  };
}

// ---------------------------------------------------------------------------------------
// GET /api/pedidos/[id]
// ---------------------------------------------------------------------------------------
export type FetchOrderResult =
  | { kind: "ok"; order: OrderView }
  /** O servidor respondeu que não existe (404). */
  | { kind: "gone" }
  /** Sem conexão, tempo esgotado, erro do servidor ou resposta ilegível: tentar de novo depois. */
  | { kind: "error" };

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const FETCH_TIMEOUT_MS = 10_000;

export async function fetchOrder(
  publicId: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<FetchOrderResult> {
  if (!isUuid(publicId)) return { kind: "gone" };
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`/api/pedidos/${publicId}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 404) return { kind: "gone" };
    if (!response.ok) return { kind: "error" };
    const order = parseOrderView(await response.json());
    return order ? { kind: "ok", order } : { kind: "error" };
  } catch {
    return { kind: "error" };
  } finally {
    clearTimeout(timer);
  }
}
