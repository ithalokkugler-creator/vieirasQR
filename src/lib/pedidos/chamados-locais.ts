import type { ServiceCallKind } from "./contratos";

/**
 * Chamados de atendente abertos POR ESTE APARELHO (C5), só no navegador.
 *
 * O cliente não tem como saber quando o balcão atendeu o chamado, então esta lista só guarda "pedi há
 * pouco": o botão daquele tipo mostra "Atendente a caminho" por CALL_TTL_MS e depois volta ao normal
 * (se ainda precisar, o cliente chama de novo; o banco reaproveita o chamado aberto e não duplica).
 * O servidor continua sendo a fonte da verdade: `already_open` na resposta confirma o chamado aberto.
 *
 * A validade usa o relógio do aparelho, mas só como conveniência de tela: errar aqui não perde pedido
 * de ajuda nenhum. Mesmo cuidado de sempre com o storage: try/catch em tudo; sem storage, memória.
 */

export const CALLS_KEY = "vieirasqr:chamados";
export const CALL_TTL_MS = 10 * 60 * 1000;
const MAX_TOKENS = 5;
/** Marca no futuro além disto = relógio do aparelho foi mexido: não vale (não pode "grudar"). */
const FUTURE_SKEW_MS = 60 * 1000;

type CallTimes = Partial<Record<ServiceCallKind, number>>;
export type StoredCalls = Record<string, CallTimes>;
export type OpenKinds = { waiter: boolean; bill: boolean };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function parseCalls(raw: string | null | undefined): StoredCalls {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};

  const result: StoredCalls = {};
  for (const [token, value] of Object.entries(data)) {
    if (typeof value !== "object" || value === null) continue;
    const times: CallTimes = {};
    for (const kind of ["waiter", "bill"] as const) {
      const at = (value as Record<string, unknown>)[kind];
      if (typeof at === "number" && Number.isFinite(at)) times[kind] = at;
    }
    if (times.waiter !== undefined || times.bill !== undefined) result[token] = times;
  }
  return result;
}

/** O chamado pedido em `at` ainda vale em `nowMs`? */
export function isCallOpen(at: number | undefined, nowMs: number): boolean {
  if (at === undefined) return false;
  const age = nowMs - at;
  return age < CALL_TTL_MS && age > -FUTURE_SKEW_MS;
}

export function openKinds(calls: StoredCalls, token: string, nowMs: number): OpenKinds {
  const times = calls[token] ?? {};
  return { waiter: isCallOpen(times.waiter, nowMs), bill: isCallOpen(times.bill, nowMs) };
}

/** Em quantos ms o primeiro chamado aberto desta mesa deixa de valer (nulo = nenhum aberto). */
export function msUntilNextExpiry(calls: StoredCalls, token: string, nowMs: number): number | null {
  const times = calls[token] ?? {};
  let next: number | null = null;
  for (const kind of ["waiter", "bill"] as const) {
    const at = times[kind];
    if (!isCallOpen(at, nowMs)) continue;
    const left = at! + CALL_TTL_MS - nowMs;
    if (next === null || left < next) next = left;
  }
  return next;
}

function prune(calls: StoredCalls, nowMs: number): StoredCalls {
  const entries = Object.entries(calls)
    .map(([token, times]) => {
      const kept: CallTimes = {};
      for (const kind of ["waiter", "bill"] as const) {
        if (isCallOpen(times[kind], nowMs)) kept[kind] = times[kind];
      }
      return [token, kept] as const;
    })
    .filter(([, times]) => times.waiter !== undefined || times.bill !== undefined);
  return Object.fromEntries(entries.slice(-MAX_TOKENS));
}

export function createServiceCallsStore(
  getStorage: () => StorageLike | undefined,
  now: () => number = Date.now,
) {
  let memory: StoredCalls | null = null;
  const listeners = new Set<() => void>();

  function read(): StoredCalls {
    if (memory !== null) return memory;
    let raw: string | null = null;
    try {
      raw = getStorage()?.getItem(CALLS_KEY) ?? null;
    } catch {
      raw = null;
    }
    memory = parseCalls(raw);
    return memory;
  }

  function emit() {
    for (const listener of [...listeners]) listener();
  }

  // Sem `this`: os métodos podem ser passados soltos (useSyncExternalStore faz isso).
  const open = (token: string): OpenKinds => openKinds(read(), token, now());

  return {
    /** Quais tipos de chamado desta mesa ainda valem agora. */
    open,

    /**
     * O mesmo dado como texto ("", "waiter", "bill" ou "waiter,bill"): estável entre leituras, que é o
     * que o useSyncExternalStore exige do snapshot.
     */
    snapshot(token: string): string {
      const kinds = open(token);
      return [kinds.waiter ? "waiter" : "", kinds.bill ? "bill" : ""].filter(Boolean).join(",");
    },

    /** Em quantos ms o estado desta mesa muda sozinho (para agendar a atualização da tela). */
    msUntilChange(token: string): number | null {
      return msUntilNextExpiry(read(), token, now());
    },

    /** Guarda "pedi este tipo agora". */
    remember(token: string, kind: ServiceCallKind) {
      const current = prune(read(), now());
      memory = { ...current, [token]: { ...current[token], [kind]: now() } };
      try {
        getStorage()?.setItem(CALLS_KEY, JSON.stringify(memory));
      } catch {
        // sem gravar: vale só nesta página
      }
      emit();
    },

    /** Avisa quem está ouvindo que o tempo passou (um chamado venceu). */
    touch() {
      emit();
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const browserCallsStore = createServiceCallsStore(() =>
  typeof window === "undefined" ? undefined : window.localStorage,
);
