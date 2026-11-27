import { describe, expect, it, vi } from "vitest";
import {
  BANNER_MAX_AGE_MS,
  BANNER_MAX_ORDERS,
  createPlacedOrdersStore,
  MAX_PLACED_ORDERS,
  parsePlacedOrders,
  PLACED_ORDERS_KEY,
  selectBannerOrders,
  type PlacedOrder,
} from "./pedidos-feitos";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const order = (n: number) => ({
  public_id: id(n),
  token: "AbCdEfGh2345",
  created_at: `2026-11-17T21:${String(n % 60).padStart(2, "0")}:00.000Z`,
});

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void data.set(k, v)),
    data,
  };
}

describe("pedidos feitos neste aparelho", () => {
  it("guarda do mais recente para o mais antigo e sobrevive a recarregar", () => {
    const storage = memoryStorage();
    const store = createPlacedOrdersStore(() => storage);
    store.add(order(1));
    store.add(order(2));
    expect(store.list().map((o) => o.public_id)).toEqual([id(2), id(1)]);

    const reloaded = createPlacedOrdersStore(() => storage);
    expect(reloaded.list()).toEqual([order(2), order(1)]);
  });

  it("não repete o mesmo pedido", () => {
    const store = createPlacedOrdersStore(() => memoryStorage());
    store.add(order(1));
    store.add(order(1));
    expect(store.list()).toHaveLength(1);
  });

  it("guarda no máximo 20", () => {
    const store = createPlacedOrdersStore(() => memoryStorage());
    for (let i = 1; i <= MAX_PLACED_ORDERS + 5; i++) store.add(order(i));
    expect(store.list()).toHaveLength(MAX_PLACED_ORDERS);
    expect(store.list()[0].public_id).toBe(id(MAX_PLACED_ORDERS + 5));
  });

  it("com storage que lança, a lista vive na memória e nada quebra", () => {
    const store = createPlacedOrdersStore(() => {
      throw new Error("bloqueado");
    });
    store.add(order(1));
    expect(store.list()).toEqual([order(1)]);
  });

  it("setItem que lança (cota cheia): mantém na memória", () => {
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(() => {
        throw new Error("cota");
      }),
    };
    const store = createPlacedOrdersStore(() => storage);
    store.add(order(1));
    expect(store.list()).toHaveLength(1);
  });

  it("descarta itens ruins do que estava guardado", () => {
    const raw = JSON.stringify([
      order(1),
      { public_id: "x", token: "t", created_at: "2026-11-17T00:00:00Z" },
      { public_id: id(2), token: 5, created_at: "2026-11-17T00:00:00Z" },
      { public_id: id(3), token: "t", created_at: "ontem" },
      null,
      "texto",
    ]);
    expect(parsePlacedOrders(raw)).toEqual([order(1)]);
    expect(parsePlacedOrders("{lixo")).toEqual([]);
    expect(parsePlacedOrders(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(parsePlacedOrders(null)).toEqual([]);
  });

  it("usa a chave certa no storage", () => {
    const storage = memoryStorage();
    createPlacedOrdersStore(() => storage).add(order(1));
    expect(storage.data.has(PLACED_ORDERS_KEY)).toBe(true);
  });
});

describe("campos opcionais do pedido feito", () => {
  it("guarda e relê o total esperado, o número da ficha e a marca de finalizado", () => {
    const storage = memoryStorage();
    const store = createPlacedOrdersStore(() => storage);
    store.add({ ...order(1), expected_cents: 2700, tab_number: 2 });
    store.add({ ...order(2), tab_number: null });
    store.markFinal(id(1));
    const reloaded = createPlacedOrdersStore(() => storage);
    expect(reloaded.find(id(1))).toEqual({
      ...order(1),
      expected_cents: 2700,
      tab_number: 2,
      final: true,
    });
    expect(reloaded.find(id(2))).toEqual({ ...order(2), tab_number: null });
    expect(reloaded.has(id(1))).toBe(true);
    expect(reloaded.has(id(3))).toBe(false);
  });

  it("ignora total esperado, ficha e marca com tipo ou valor inválido", () => {
    const raw = JSON.stringify([
      { ...order(1), expected_cents: "27", tab_number: "2", final: "sim" },
      { ...order(2), tab_number: 0 },
      { ...order(3), tab_number: 1.5 },
    ]);
    expect(parsePlacedOrders(raw)).toEqual([order(1), order(2), order(3)]);
  });

  it("markFinal de um pedido que não existe não faz nada", () => {
    const storage = memoryStorage();
    const store = createPlacedOrdersStore(() => storage);
    store.markFinal(id(9));
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});

describe("seleção dos pedidos da faixa 'em andamento'", () => {
  const TOKEN = "AbCdEfGh2345";
  const NOW = Date.parse("2026-11-18T01:00:00.000Z");
  const made = (n: number, ageMs: number, extra: Partial<PlacedOrder> = {}): PlacedOrder => ({
    public_id: id(n),
    token: TOKEN,
    created_at: new Date(NOW - ageMs).toISOString(),
    ...extra,
  });
  const MIN = 60_000;

  it("só os desta mesa", () => {
    const list = [made(1, MIN), made(2, MIN, { token: "OutraMesa234" })];
    expect(selectBannerOrders(list, TOKEN, NOW).map((o) => o.public_id)).toEqual([id(1)]);
  });

  it("só as últimas 4 horas", () => {
    expect(BANNER_MAX_AGE_MS).toBe(4 * 60 * MIN);
    const list = [made(1, 4 * 60 * MIN), made(2, 4 * 60 * MIN + 1), made(3, 10 * 60 * MIN)];
    expect(selectBannerOrders(list, TOKEN, NOW).map((o) => o.public_id)).toEqual([id(1)]);
  });

  it("pedido marcado como finalizado não é consultado de novo", () => {
    const list = [made(1, MIN, { final: true }), made(2, 2 * MIN)];
    expect(selectBannerOrders(list, TOKEN, NOW).map((o) => o.public_id)).toEqual([id(2)]);
  });

  it("no máximo os 3 mais recentes, do mais novo para o mais velho (mesmo fora de ordem)", () => {
    expect(BANNER_MAX_ORDERS).toBe(3);
    const list = [
      made(1, 50 * MIN),
      made(2, 5 * MIN),
      made(3, 30 * MIN),
      made(4, 10 * MIN),
      made(5, 90 * MIN),
    ];
    expect(selectBannerOrders(list, TOKEN, NOW).map((o) => o.public_id)).toEqual([
      id(2),
      id(4),
      id(3),
    ]);
  });

  it("relógio do aparelho adiantado: pedido 'do futuro' até 1 h vale, além disso não", () => {
    expect(selectBannerOrders([made(1, -30 * MIN)], TOKEN, NOW)).toHaveLength(1);
    expect(selectBannerOrders([made(1, -2 * 60 * MIN)], TOKEN, NOW)).toHaveLength(0);
  });

  it("lista vazia: nada", () => {
    expect(selectBannerOrders([], TOKEN, NOW)).toEqual([]);
  });
});
