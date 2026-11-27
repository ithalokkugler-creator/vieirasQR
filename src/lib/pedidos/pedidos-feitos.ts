import { isUuid } from "./client-id";

/**
 * Os pedidos feitos NESTE aparelho (public_id, token da mesa, quando). Só no navegador.
 *
 * Serve à faixa "pedido em andamento" do cardápio e a saber se ESTE aparelho fez o pedido (só ele pode
 * cancelar). Não é a fonte da verdade: a tela de acompanhamento usa só o public_id do endereço, então
 * perder esta lista (modo privado, navegador embutido) não quebra nada, só some a faixa e o "Cancelar".
 *
 * Mesmo cuidado de sempre com o storage: tudo em try/catch, e sem storage a lista vive na memória.
 */

export const PLACED_ORDERS_KEY = "vieirasqr:pedidos";
export const MAX_PLACED_ORDERS = 20;

export type PlacedOrder = {
  public_id: string;
  token: string;
  /** Quando o pedido foi feito, pelo relógio do aparelho (só para a janela de 4 h da faixa). */
  created_at: string;
  /** Total que a tela de conferência mostrava ao enviar (centavos): se o do pedido for outro, o C4 avisa. */
  expected_cents?: number;
  /** Número da ficha aberta para este aparelho nesta comanda, quando houver. */
  tab_number?: number | null;
  /** Já visto entregue ou cancelado: a faixa não consulta mais. */
  final?: true;
};

/** A faixa "pedido em andamento" olha só os pedidos das últimas 4 horas, no máximo 3. */
export const BANNER_MAX_AGE_MS = 4 * 60 * 60 * 1000;
export const BANNER_MAX_ORDERS = 3;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function parsePlacedOrders(raw: string | null | undefined): PlacedOrder[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const result: PlacedOrder[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const { public_id, token, created_at, expected_cents, tab_number, final } = item as Record<
      string,
      unknown
    >;
    if (!isUuid(public_id) || typeof token !== "string" || typeof created_at !== "string") continue;
    if (Number.isNaN(Date.parse(created_at))) continue;
    const order: PlacedOrder = { public_id, token, created_at };
    if (typeof expected_cents === "number" && Number.isSafeInteger(expected_cents)) {
      order.expected_cents = expected_cents;
    }
    if (tab_number === null) {
      order.tab_number = null;
    } else if (
      typeof tab_number === "number" &&
      Number.isSafeInteger(tab_number) &&
      tab_number > 0
    ) {
      order.tab_number = tab_number;
    }
    if (final === true) order.final = true;
    result.push(order);
  }
  return result;
}

/**
 * Quais pedidos a faixa do cardápio deve consultar: desta mesa, ainda não vistos como finalizados,
 * das últimas 4 horas (pelo relógio do aparelho; pedido "do futuro" além de 1 h não vale), os 3 mais
 * recentes primeiro.
 */
export function selectBannerOrders(
  orders: readonly PlacedOrder[],
  token: string,
  nowMs: number,
): PlacedOrder[] {
  return orders
    .filter((order) => {
      if (order.token !== token || order.final) return false;
      const age = nowMs - Date.parse(order.created_at);
      return age <= BANNER_MAX_AGE_MS && age >= -60 * 60 * 1000;
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, BANNER_MAX_ORDERS);
}

export function createPlacedOrdersStore(getStorage: () => StorageLike | undefined) {
  let memory: PlacedOrder[] | null = null;

  function read(): PlacedOrder[] {
    if (memory !== null) return memory;
    let raw: string | null = null;
    try {
      raw = getStorage()?.getItem(PLACED_ORDERS_KEY) ?? null;
    } catch {
      raw = null;
    }
    memory = parsePlacedOrders(raw);
    return memory;
  }

  return {
    /** Do mais recente para o mais antigo. */
    list(): PlacedOrder[] {
      return [...read()];
    },

    /** Guarda um pedido novo (no topo da lista). O mesmo public_id não entra duas vezes. */
    add(order: PlacedOrder) {
      const next = [order, ...read().filter((o) => o.public_id !== order.public_id)].slice(
        0,
        MAX_PLACED_ORDERS,
      );
      memory = next;
      save(next);
    },

    /** Este pedido foi visto entregue ou cancelado: a faixa não precisa mais consultá-lo. */
    markFinal(publicId: string) {
      const current = read();
      if (!current.some((o) => o.public_id === publicId && !o.final)) return;
      const next = current.map((o) =>
        o.public_id === publicId ? { ...o, final: true as const } : o,
      );
      memory = next;
      save(next);
    },

    /** Este aparelho fez este pedido? (só o aparelho que fez pode cancelar) */
    has(publicId: string): boolean {
      return read().some((o) => o.public_id === publicId);
    },

    /** O pedido guardado, se houver. */
    find(publicId: string): PlacedOrder | undefined {
      return read().find((o) => o.public_id === publicId);
    },
  };

  function save(next: PlacedOrder[]) {
    try {
      getStorage()?.setItem(PLACED_ORDERS_KEY, JSON.stringify(next));
    } catch {
      // sem gravar: fica só na memória desta página
    }
  }
}

const browserStore = createPlacedOrdersStore(() =>
  typeof window === "undefined" ? undefined : window.localStorage,
);

export const listPlacedOrders = () => browserStore.list();
export const addPlacedOrder = (order: PlacedOrder) => browserStore.add(order);
export const hasPlacedOrder = (publicId: string) => browserStore.has(publicId);
export const findPlacedOrder = (publicId: string) => browserStore.find(publicId);
export const markPlacedOrderFinal = (publicId: string) => browserStore.markFinal(publicId);
