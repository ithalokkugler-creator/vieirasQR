import { describe, expect, it, vi } from "vitest";
import {
  CALL_TTL_MS,
  CALLS_KEY,
  createServiceCallsStore,
  isCallOpen,
  msUntilNextExpiry,
  openKinds,
  parseCalls,
} from "./chamados-locais";

const TOKEN = "AbCdEfGh2345";
const OTHER = "ZyXwVuTs9876";
const T0 = 1_800_000_000_000;

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void data.set(k, v)),
    data,
  };
}

describe("validade do chamado guardado no aparelho", () => {
  it("vale por 10 minutos e depois volta ao normal", () => {
    expect(CALL_TTL_MS).toBe(10 * 60 * 1000);
    expect(isCallOpen(T0, T0)).toBe(true);
    expect(isCallOpen(T0, T0 + CALL_TTL_MS - 1)).toBe(true);
    expect(isCallOpen(T0, T0 + CALL_TTL_MS)).toBe(false);
    expect(isCallOpen(undefined, T0)).toBe(false);
  });

  it("marca no futuro (relógio mexido) não gruda: depois de 1 min de folga, não vale", () => {
    expect(isCallOpen(T0 + 30_000, T0)).toBe(true);
    expect(isCallOpen(T0 + 3_600_000, T0)).toBe(false);
  });

  it("cada tipo tem a sua validade, e cada mesa a sua", () => {
    const calls = { [TOKEN]: { waiter: T0, bill: T0 - 9 * 60_000 }, [OTHER]: { waiter: T0 } };
    expect(openKinds(calls, TOKEN, T0 + 30_000)).toEqual({ waiter: true, bill: true });
    expect(openKinds(calls, TOKEN, T0 + 90_000)).toEqual({ waiter: true, bill: false });
    expect(openKinds(calls, "mesa-sem-chamado", T0)).toEqual({ waiter: false, bill: false });
  });

  it("diz em quanto tempo o primeiro chamado vence (para a tela se atualizar sozinha)", () => {
    const calls = { [TOKEN]: { waiter: T0, bill: T0 + 60_000 } };
    expect(msUntilNextExpiry(calls, TOKEN, T0)).toBe(CALL_TTL_MS);
    expect(msUntilNextExpiry(calls, TOKEN, T0 + CALL_TTL_MS + 1)).toBe(59_999);
    expect(msUntilNextExpiry(calls, TOKEN, T0 + 2 * CALL_TTL_MS)).toBeNull();
    expect(msUntilNextExpiry({}, TOKEN, T0)).toBeNull();
  });
});

describe("leitura do que está guardado", () => {
  it("lixo vira lista vazia; só números válidos de waiter e bill ficam", () => {
    expect(parseCalls(null)).toEqual({});
    expect(parseCalls("{{{")).toEqual({});
    expect(parseCalls("[]")).toEqual({});
    expect(parseCalls('"x"')).toEqual({});
    expect(
      parseCalls(JSON.stringify({ [TOKEN]: { waiter: T0, bill: "ontem", outro: 1 }, [OTHER]: {} })),
    ).toEqual({ [TOKEN]: { waiter: T0 } });
  });
});

describe("store dos chamados", () => {
  it("lembra, avisa quem ouve, e some quando vence", () => {
    let now = T0;
    const storage = memoryStorage();
    const store = createServiceCallsStore(
      () => storage,
      () => now,
    );
    const listener = vi.fn();
    store.subscribe(listener);

    expect(store.snapshot(TOKEN)).toBe("");
    store.remember(TOKEN, "waiter");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.open(TOKEN)).toEqual({ waiter: true, bill: false });
    expect(store.snapshot(TOKEN)).toBe("waiter");

    store.remember(TOKEN, "bill");
    expect(store.snapshot(TOKEN)).toBe("waiter,bill");
    expect(store.snapshot(OTHER)).toBe("");

    now = T0 + CALL_TTL_MS + 1000;
    expect(store.snapshot(TOKEN)).toBe("");
  });

  it("sobrevive a recarregar a página (localStorage)", () => {
    const storage = memoryStorage();
    createServiceCallsStore(
      () => storage,
      () => T0,
    ).remember(TOKEN, "bill");
    expect(storage.data.has(CALLS_KEY)).toBe(true);

    const reloaded = createServiceCallsStore(
      () => storage,
      () => T0 + 60_000,
    );
    expect(reloaded.open(TOKEN)).toEqual({ waiter: false, bill: true });
  });

  it("guarda só o que vale: chamados vencidos saem na próxima gravação", () => {
    let now = T0;
    const storage = memoryStorage();
    const store = createServiceCallsStore(
      () => storage,
      () => now,
    );
    store.remember(OTHER, "waiter");
    now = T0 + CALL_TTL_MS + 5000;
    store.remember(TOKEN, "waiter");
    expect(JSON.parse(storage.data.get(CALLS_KEY)!)).toEqual({ [TOKEN]: { waiter: now } });
  });

  it("sem storage ou com storage que lança: funciona na memória da página", () => {
    const store = createServiceCallsStore(
      () => {
        throw new Error("bloqueado");
      },
      () => T0,
    );
    expect(() => store.remember(TOKEN, "waiter")).not.toThrow();
    expect(store.open(TOKEN).waiter).toBe(true);

    const none = createServiceCallsStore(
      () => undefined,
      () => T0,
    );
    none.remember(TOKEN, "bill");
    expect(none.open(TOKEN).bill).toBe(true);
  });

  it("os métodos funcionam soltos (o useSyncExternalStore os chama sem `this`)", () => {
    const store = createServiceCallsStore(
      () => undefined,
      () => T0,
    );
    const { remember, snapshot, subscribe } = store;
    const listener = vi.fn();
    subscribe(listener);
    remember(TOKEN, "waiter");
    expect(snapshot(TOKEN)).toBe("waiter");
    expect(listener).toHaveBeenCalled();
  });
});
