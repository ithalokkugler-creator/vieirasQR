import { describe, expect, it, vi } from "vitest";
import { isUuid } from "./client-id";
import { addUnits, quantityOf, removeUnit, withNote } from "./montagem";
import { createDraftStore, draftStorageKey, SERVER_SNAPSHOT } from "./rascunho";

const TOKEN = "AbCdEfGh2345";
const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void data.set(k, v)),
    removeItem: vi.fn((k: string) => void data.delete(k)),
    data,
  };
}

function counterIds() {
  let n = 0;
  return () => `10000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
}

const throwing = () => {
  throw new Error("storage bloqueado");
};

describe("rascunho: guardar e recarregar", () => {
  it("sobrevive a recarregar: um store novo lê o que o anterior gravou", () => {
    const storage = memoryStorage();
    const first = createDraftStore({ token: TOKEN, getStorage: () => storage });
    first.update((d) => addUnits(d, A));
    first.update((d) => addUnits(d, A));
    first.update((d) => addUnits(d, B));
    first.update((d) => withNote(d, "sem gelo"));

    const reloaded = createDraftStore({ token: TOKEN, getStorage: () => storage });
    const draft = reloaded.getSnapshot().draft;
    expect(quantityOf(draft, A)).toBe(2);
    expect(quantityOf(draft, B)).toBe(1);
    expect(draft.note).toBe("sem gelo");
  });

  it("cada mesa tem o seu pedido (chave por token)", () => {
    const storage = memoryStorage();
    const a = createDraftStore({ token: "AAAAAAAAAAAA", getStorage: () => storage });
    const b = createDraftStore({ token: "BBBBBBBBBBBB", getStorage: () => storage });
    a.update((d) => addUnits(d, A));
    expect(b.getSnapshot().draft.lines).toHaveLength(0);
    expect(storage.data.has(draftStorageKey("AAAAAAAAAAAA"))).toBe(true);
  });

  it("pedido esvaziado apaga a entrada guardada", () => {
    const storage = memoryStorage();
    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    store.update((d) => addUnits(d, A));
    store.update((d) => removeUnit(d, A));
    expect(storage.data.has(draftStorageKey(TOKEN))).toBe(false);
  });

  it("conteúdo guardado e quebrado vira pedido vazio, sem lançar", () => {
    const storage = memoryStorage({ [draftStorageKey(TOKEN)]: "{lixo" });
    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    expect(store.getSnapshot().draft.lines).toHaveLength(0);
  });

  it("clear() zera o pedido e o que estava guardado", () => {
    const storage = memoryStorage();
    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    store.update((d) => addUnits(d, A));
    store.clear();
    expect(store.getSnapshot().draft.lines).toHaveLength(0);
    expect(storage.data.has(draftStorageKey(TOKEN))).toBe(false);
  });
});

describe("rascunho com storage que lança (modo privado, bloqueado, cota cheia)", () => {
  it("getStorage que lança: o pedido vive na memória e nada quebra", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: throwing });
    expect(store.getSnapshot().draft.lines).toHaveLength(0);
    store.update((d) => addUnits(d, A));
    store.update((d) => addUnits(d, A));
    expect(quantityOf(store.getSnapshot().draft, A)).toBe(2);
    expect(isUuid(store.getIdempotencyKey())).toBe(true);
    store.clear();
    expect(store.getSnapshot().draft.lines).toHaveLength(0);
  });

  it("getItem, setItem e removeItem que lançam: idem", () => {
    const storage = {
      getItem: vi.fn(throwing),
      setItem: vi.fn(throwing),
      removeItem: vi.fn(throwing),
    };
    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    store.update((d) => addUnits(d, A));
    expect(quantityOf(store.getSnapshot().draft, A)).toBe(1);
    store.update((d) => removeUnit(d, A));
    expect(store.getSnapshot().draft.lines).toHaveLength(0);
  });

  it("sem storage nenhum (undefined)", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    store.update((d) => addUnits(d, B));
    expect(quantityOf(store.getSnapshot().draft, B)).toBe(1);
  });
});

describe("rascunho: avisos aos ouvintes", () => {
  it("avisa a cada mudança e não avisa quando nada mudou", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.update((d) => addUnits(d, A));
    expect(listener).toHaveBeenCalledTimes(1);
    store.update((d) => d); // sem mudança
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    store.update((d) => addUnits(d, A));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("o instantâneo só muda de objeto quando o pedido muda (exigência do useSyncExternalStore)", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    store.update((d) => addUnits(d, A));
    expect(store.getSnapshot()).not.toBe(before);
  });

  it("no servidor o pedido é sempre vazio", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    store.update((d) => addUnits(d, A));
    expect(store.getServerSnapshot()).toBe(SERVER_SNAPSHOT);
    expect(store.getServerSnapshot().draft.lines).toHaveLength(0);
  });

  it("os métodos funcionam soltos, sem `this` (é assim que o React os usa)", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    const { getSnapshot, subscribe } = store;
    const listener = vi.fn();
    subscribe(listener);
    store.update((d) => addUnits(d, A));
    expect(quantityOf(getSnapshot().draft, A)).toBe(1);
    expect(listener).toHaveBeenCalled();
  });
});

describe("rascunho: sem corrida entre a hidratação e a leitura do storage", () => {
  // Suspeita do CP3: a conferência voltava ao cardápio por ler o pedido guardado tarde demais. O store
  // lê o storage de forma SÍNCRONA na primeira leitura do navegador, então não há janela em que um
  // pedido guardado apareça vazio depois da hidratação.
  it("a leitura do servidor (hidratação) não contamina a do navegador: o guardado aparece na primeira leitura", () => {
    const storage = memoryStorage();
    createDraftStore({ token: TOKEN, getStorage: () => storage }).update((d) => addUnits(d, A));

    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    expect(store.getServerSnapshot().draft.lines).toHaveLength(0); // hidratando: vazio
    expect(store.getServerSnapshot()).toBe(SERVER_SNAPSHOT);
    expect(store.getSnapshot().draft.lines).toHaveLength(1); // logo depois: o guardado, na 1ª leitura
    expect(storage.getItem).toHaveBeenCalledTimes(2); // 1 de preparo + 1 do store novo
  });

  it("reconcile() antes de qualquer leitura já enxerga o guardado (o efeito da conferência chama primeiro)", () => {
    const storage = memoryStorage();
    createDraftStore({ token: TOKEN, getStorage: () => storage }).update((d) => addUnits(d, A));

    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    const removed = store.reconcile({ [A]: {} });
    expect(removed).toEqual([]);
    expect(store.getSnapshot().draft.lines).toHaveLength(1);
  });

  it("cardápio sem nenhuma das bebidas guardadas (ids de outro banco): esvazia COM aviso, nunca em silêncio", () => {
    const storage = memoryStorage();
    createDraftStore({ token: TOKEN, getStorage: () => storage }).update((d) => addUnits(d, A));

    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    expect(store.reconcile({ [B]: {} })).toEqual([A]);
    expect(store.getSnapshot().removedCount).toBe(1);
    expect(store.getSnapshot().draft.lines).toHaveLength(0);
  });

  it("outra aba mexeu no pedido: reloadFromStorage relê o que há lá (nunca um vazio do cache)", () => {
    const storage = memoryStorage();
    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    expect(store.getSnapshot().draft.lines).toHaveLength(0);

    createDraftStore({ token: TOKEN, getStorage: () => storage }).update((d) => addUnits(d, B));
    store.reloadFromStorage();
    expect(quantityOf(store.getSnapshot().draft, B)).toBe(1);
  });
});

describe("rascunho: reconciliação com o cardápio", () => {
  it("tira as bebidas que sumiram, avisa quantas e guarda o resultado", () => {
    const storage = memoryStorage();
    const store = createDraftStore({ token: TOKEN, getStorage: () => storage });
    store.update((d) => addUnits(addUnits(d, A), B));

    const removed = store.reconcile({ [B]: {} });
    expect(removed).toEqual([A]);
    expect(store.getSnapshot().draft.lines.map((l) => l.productId)).toEqual([B]);
    expect(store.getSnapshot().removedCount).toBe(1);

    const reloaded = createDraftStore({ token: TOKEN, getStorage: () => storage });
    expect(reloaded.getSnapshot().draft.lines.map((l) => l.productId)).toEqual([B]);

    store.dismissRemovedNotice();
    expect(store.getSnapshot().removedCount).toBe(0);
  });

  it("sem nada a tirar, não muda o instantâneo", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    store.update((d) => addUnits(d, A));
    const before = store.getSnapshot();
    expect(store.reconcile({ [A]: {} })).toEqual([]);
    expect(store.getSnapshot()).toBe(before);
  });
});

describe("chave de idempotência", () => {
  it("é a mesma enquanto o conteúdo do pedido não muda (todo 'Tentar de novo')", () => {
    const store = createDraftStore({
      token: TOKEN,
      getStorage: () => memoryStorage(),
      generateId: counterIds(),
    });
    store.update((d) => addUnits(d, A));
    const first = store.getIdempotencyKey();
    expect(store.getIdempotencyKey()).toBe(first);
    expect(store.getIdempotencyKey()).toBe(first);
  });

  it("muda quando bebida, quantidade ou observação mudam", () => {
    const store = createDraftStore({
      token: TOKEN,
      getStorage: () => undefined,
      generateId: counterIds(),
    });
    store.update((d) => addUnits(d, A));
    const k1 = store.getIdempotencyKey();
    store.update((d) => addUnits(d, A));
    const k2 = store.getIdempotencyKey();
    store.update((d) => addUnits(d, B));
    const k3 = store.getIdempotencyKey();
    store.update((d) => withNote(d, "sem gelo"));
    const k4 = store.getIdempotencyKey();
    expect(new Set([k1, k2, k3, k4]).size).toBe(4);
  });

  it("voltar ao mesmo conteúdo anterior NÃO reaproveita a chave antiga (só vale a última)", () => {
    const store = createDraftStore({
      token: TOKEN,
      getStorage: () => undefined,
      generateId: counterIds(),
    });
    store.update((d) => addUnits(d, A));
    const k1 = store.getIdempotencyKey();
    store.update((d) => addUnits(d, B));
    store.getIdempotencyKey();
    store.update((d) => removeUnit(d, B));
    expect(store.getIdempotencyKey()).not.toBe(k1);
  });

  it("sobrevive a recarregar a página: o 'Tentar de novo' depois do reload usa a mesma chave", () => {
    const storage = memoryStorage();
    const first = createDraftStore({ token: TOKEN, getStorage: () => storage });
    first.update((d) => addUnits(d, A));
    const key = first.getIdempotencyKey();

    const reloaded = createDraftStore({ token: TOKEN, getStorage: () => storage });
    expect(reloaded.getIdempotencyKey()).toBe(key);
  });

  it("depois de enviar (clear), o pedido seguinte ganha chave nova", () => {
    const store = createDraftStore({
      token: TOKEN,
      getStorage: () => undefined,
      generateId: counterIds(),
    });
    store.update((d) => addUnits(d, A));
    const first = store.getIdempotencyKey();
    store.clear();
    store.update((d) => addUnits(d, A)); // o mesmo conteúdo de antes
    expect(store.getIdempotencyKey()).not.toBe(first);
  });

  it("é sempre um uuid", () => {
    const store = createDraftStore({ token: TOKEN, getStorage: () => undefined });
    store.update((d) => addUnits(d, A));
    expect(isUuid(store.getIdempotencyKey())).toBe(true);
  });
});
