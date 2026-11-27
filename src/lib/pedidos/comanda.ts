import type { Catalog } from "./catalogo";
import type { MissingItemReason, MissingItemStatus, ServiceCallKind } from "./contratos";
import { addUnits, MAX_DISTINCT_DRINKS, MAX_QUANTITY, quantityOf, type Draft } from "./montagem";

/**
 * Regras puras da folha "Minha comanda" (cliente), sem React e sem Next:
 * validação da resposta de GET /api/comanda, visão Sua ficha / Toda a mesa, janela de 2 min para
 * bebidas a caminho, itens elegíveis para aviso de falta e montagem de "Pedir de novo".
 */

export const TWO_MINUTES_MS = 120_000;

export type ComandaMissingReport = {
  id: string;
  reason: MissingItemReason;
  missing_quantity: number;
  note: string | null;
  status: MissingItemStatus;
  created_at: string;
  resolved_at: string | null;
};

export type ComandaOrderItem = {
  id: string;
  product_id: string;
  name: string;
  quantity: number;
  unit_price_cents: number;
  missing_report: ComandaMissingReport | null;
};

export type ComandaOrder = {
  public_id: string;
  daily_number: number;
  source: "qr" | "staff" | "test";
  tab_id: string | null;
  tab_number: number | null;
  tab_label: string | null;
  is_mine: boolean;
  is_cancelled: boolean;
  cancel_reason: string | null;
  total_cents: number;
  created_at: string;
  items: ComandaOrderItem[];
};

export type ComandaTab = {
  id: string;
  tab_number: number;
  label: string | null;
  is_mine: boolean;
  opened_at: string;
  closed_at: string | null;
  orders_count: number;
  total_cents: number;
};

export type ComandaSession = {
  id: string;
  opened_at: string;
  orders_count: number;
  total_cents: number;
};

export type ComandaMyTab = {
  id: string;
  tab_number: number;
  label: string | null;
  opened_at: string;
  orders_count: number;
  total_cents: number;
};

export type ComandaOpenCall = {
  id: string;
  kind: ServiceCallKind;
  tab_id: string | null;
  tab_number: number | null;
  tab_label: string | null;
  is_mine: boolean;
  created_at: string;
};

export type ComandaData = {
  server_time: string;
  table_number: number;
  service_fee_percent: number;
  session: ComandaSession | null;
  my_tab: ComandaMyTab | null;
  tabs: ComandaTab[];
  open_calls: ComandaOpenCall[];
  orders: ComandaOrder[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isNullableText = (value: unknown): value is string | null => value === null || isText(value);
const isInt = (value: unknown): value is number => Number.isInteger(value);
const isBool = (value: unknown): value is boolean => typeof value === "boolean";

function parseMissingReport(raw: unknown): ComandaMissingReport | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const { id, reason, missing_quantity, note, status, created_at, resolved_at } = raw;
  if (!isText(id) || (reason !== "missing" && reason !== "wrong_item")) return undefined;
  if (!isInt(missing_quantity) || !isNullableText(note)) return undefined;
  if (status !== "open" && status !== "resolved") return undefined;
  if (!isText(created_at) || !isNullableText(resolved_at)) return undefined;
  return { id, reason, missing_quantity, note, status, created_at, resolved_at };
}

function parseOrderItem(raw: unknown): ComandaOrderItem | null {
  if (!isRecord(raw)) return null;
  const { id, product_id, name, quantity, unit_price_cents, missing_report } = raw;
  if (!isText(id) || !isText(product_id) || !isText(name)) return null;
  if (!isInt(quantity) || !isInt(unit_price_cents)) return null;
  const parsedReport = parseMissingReport(missing_report);
  if (parsedReport === undefined) return null;
  return {
    id,
    product_id,
    name,
    quantity,
    unit_price_cents,
    missing_report: parsedReport,
  };
}

/** Valida e lê a resposta de GET /api/comanda sem depender de Zod no navegador. */
export function parseComandaData(raw: unknown): ComandaData | null {
  if (!isRecord(raw)) return null;
  const {
    server_time,
    table_number,
    service_fee_percent,
    session,
    my_tab,
    tabs,
    open_calls,
    orders,
  } = raw;
  if (!isText(server_time) || !isInt(table_number)) return null;
  if (typeof service_fee_percent !== "number" || !Number.isFinite(service_fee_percent)) return null;
  if (!Array.isArray(tabs) || !Array.isArray(open_calls) || !Array.isArray(orders)) return null;

  let parsedSession: ComandaSession | null = null;
  if (session !== null) {
    if (!isRecord(session)) return null;
    if (
      !isText(session.id) ||
      !isText(session.opened_at) ||
      !isInt(session.orders_count) ||
      !isInt(session.total_cents)
    ) {
      return null;
    }
    parsedSession = {
      id: session.id,
      opened_at: session.opened_at,
      orders_count: session.orders_count,
      total_cents: session.total_cents,
    };
  }

  let parsedMyTab: ComandaMyTab | null = null;
  if (my_tab !== null) {
    if (!isRecord(my_tab)) return null;
    if (
      !isText(my_tab.id) ||
      !isInt(my_tab.tab_number) ||
      !isNullableText(my_tab.label) ||
      !isText(my_tab.opened_at) ||
      !isInt(my_tab.orders_count) ||
      !isInt(my_tab.total_cents)
    ) {
      return null;
    }
    parsedMyTab = {
      id: my_tab.id,
      tab_number: my_tab.tab_number,
      label: my_tab.label,
      opened_at: my_tab.opened_at,
      orders_count: my_tab.orders_count,
      total_cents: my_tab.total_cents,
    };
  }

  const parsedTabs: ComandaTab[] = [];
  for (const t of tabs) {
    if (!isRecord(t)) return null;
    if (
      !isText(t.id) ||
      !isInt(t.tab_number) ||
      !isNullableText(t.label) ||
      !isBool(t.is_mine) ||
      !isText(t.opened_at) ||
      !isNullableText(t.closed_at) ||
      !isInt(t.orders_count) ||
      !isInt(t.total_cents)
    ) {
      return null;
    }
    parsedTabs.push({
      id: t.id,
      tab_number: t.tab_number,
      label: t.label,
      is_mine: t.is_mine,
      opened_at: t.opened_at,
      closed_at: t.closed_at,
      orders_count: t.orders_count,
      total_cents: t.total_cents,
    });
  }

  const parsedCalls: ComandaOpenCall[] = [];
  for (const c of open_calls) {
    if (!isRecord(c)) return null;
    if (
      !isText(c.id) ||
      (c.kind !== "waiter" && c.kind !== "bill") ||
      !isNullableText(c.tab_id) ||
      !(c.tab_number === null || isInt(c.tab_number)) ||
      !isNullableText(c.tab_label) ||
      !isBool(c.is_mine) ||
      !isText(c.created_at)
    ) {
      return null;
    }
    parsedCalls.push({
      id: c.id,
      kind: c.kind,
      tab_id: c.tab_id,
      tab_number: c.tab_number,
      tab_label: c.tab_label,
      is_mine: c.is_mine,
      created_at: c.created_at,
    });
  }

  const parsedOrders: ComandaOrder[] = [];
  for (const o of orders) {
    if (!isRecord(o)) return null;
    if (
      !isText(o.public_id) ||
      !isInt(o.daily_number) ||
      (o.source !== "qr" && o.source !== "staff" && o.source !== "test") ||
      !isNullableText(o.tab_id) ||
      !(o.tab_number === null || isInt(o.tab_number)) ||
      !isNullableText(o.tab_label) ||
      !isBool(o.is_mine) ||
      !isBool(o.is_cancelled) ||
      !isNullableText(o.cancel_reason) ||
      !isInt(o.total_cents) ||
      !isText(o.created_at) ||
      !Array.isArray(o.items)
    ) {
      return null;
    }
    const items: ComandaOrderItem[] = [];
    for (const rawItem of o.items) {
      const item = parseOrderItem(rawItem);
      if (!item) return null;
      items.push(item);
    }
    parsedOrders.push({
      public_id: o.public_id,
      daily_number: o.daily_number,
      source: o.source,
      tab_id: o.tab_id,
      tab_number: o.tab_number,
      tab_label: o.tab_label,
      is_mine: o.is_mine,
      is_cancelled: o.is_cancelled,
      cancel_reason: o.cancel_reason,
      total_cents: o.total_cents,
      created_at: o.created_at,
      items,
    });
  }

  return {
    server_time,
    table_number,
    service_fee_percent,
    session: parsedSession,
    my_tab: parsedMyTab,
    tabs: parsedTabs,
    open_calls: parsedCalls,
    orders: parsedOrders,
  };
}

/** Pedido feito há menos de 2 min (usando o relógio do servidor). */
export function isOrderWithinTwoMinutes(createdAtIso: string, serverTimeIso: string): boolean {
  const created = Date.parse(createdAtIso);
  const server = Date.parse(serverTimeIso);
  if (Number.isNaN(created) || Number.isNaN(server)) return false;
  return server - created < TWO_MINUTES_MS;
}

/** Itens que ainda não têm um aviso de falta/errado em aberto. */
export function eligibleMissingItems(order: Pick<ComandaOrder, "items">): ComandaOrderItem[] {
  return order.items.filter(
    (item) => !item.missing_report || item.missing_report.status !== "open",
  );
}

/** A ficha deste pedido foi fechada pelo balcão? (pedidos de balcão sem ficha ficam abertos até fechar a mesa). */
export function isOrderTabClosed(
  order: Pick<ComandaOrder, "tab_id">,
  tabs: readonly Pick<ComandaTab, "id" | "closed_at">[],
): boolean {
  if (order.tab_id === null) return false;
  const tab = tabs.find((t) => t.id === order.tab_id);
  return tab !== undefined && tab.closed_at !== null;
}

/** Pode abrir "Faltou alguma bebida?" se o pedido não foi cancelado, sua ficha está aberta e há itens sem aviso aberto. */
export function canReportOrderMissing(
  order: Pick<ComandaOrder, "is_cancelled" | "tab_id" | "items">,
  tabs: readonly Pick<ComandaTab, "id" | "closed_at">[],
): boolean {
  if (order.is_cancelled) return false;
  if (isOrderTabClosed(order, tabs)) return false;
  return eligibleMissingItems(order).length > 0;
}

/** Mostra o alternador "Sua ficha" / "Toda a mesa" quando há mais movimentação além de `my_tab`. */
export function shouldShowViewToggle(data: ComandaData): boolean {
  if (!data.session) return false;
  if (data.my_tab === null) return true;
  if (data.tabs.length >= 2) return true;
  return data.orders.some((order) => order.tab_id !== data.my_tab!.id);
}

/** Soma pedidos lançados direto no balcão (sem ficha) na comanda aberta. */
export function counterOrdersSummary(
  orders: readonly Pick<ComandaOrder, "tab_id" | "is_cancelled" | "total_cents">[],
): {
  hasCounterOrders: boolean;
  totalCents: number;
} {
  let hasCounterOrders = false;
  let totalCents = 0;
  for (const order of orders) {
    if (order.tab_id !== null) continue;
    hasCounterOrders = true;
    if (!order.is_cancelled) totalCents += order.total_cents;
  }
  return { hasCounterOrders, totalCents };
}

export type ReorderPlan = {
  draft: Draft;
  /** Quantos itens do pedido existem no cardápio atual e estão disponíveis. */
  availableMatches: number;
  /** Quantas unidades foram efetivamente adicionadas ao rascunho. */
  addedUnits: number;
  /** Nomes dos itens do pedido que estão esgotados ou saíram do cardápio. */
  unavailableNames: string[];
  /** Algum item novo não coube pelo teto de 15 bebidas diferentes. */
  skippedMaxDistinct: boolean;
  /** Alguma quantidade foi limitada ao teto de 20 unidades por bebida. */
  cappedAtLimit: boolean;
};

/**
 * Monta "Pedir de novo": percorre os itens do pedido, busca no cardápio atual e soma apenas os
 * disponíveis ao rascunho existente, respeitando o teto de 20 unidades por bebida e 15 bebidas.
 */
export function applyReorderToDraft(
  draft: Draft,
  orderItems: readonly Pick<ComandaOrderItem, "product_id" | "name" | "quantity">[],
  catalog: Catalog,
): ReorderPlan {
  let next = draft;
  let availableMatches = 0;
  let addedUnits = 0;
  const unavailableNames: string[] = [];
  let skippedMaxDistinct = false;
  let cappedAtLimit = false;

  for (const item of orderItems) {
    const product = catalog[item.product_id];
    if (!product || product.soldOut) {
      unavailableNames.push(item.name);
      continue;
    }

    const currentQty = quantityOf(next, item.product_id);
    if (currentQty === 0 && next.lines.length >= MAX_DISTINCT_DRINKS) {
      skippedMaxDistinct = true;
      continue;
    }

    availableMatches++;
    const room = MAX_QUANTITY - currentQty;
    if (room <= 0) {
      cappedAtLimit = true;
      continue;
    }

    const toAdd = Math.min(item.quantity, room);
    if (toAdd < item.quantity) cappedAtLimit = true;
    if (toAdd > 0) {
      next = addUnits(next, item.product_id, toAdd);
      addedUnits += toAdd;
    }
  }

  return {
    draft: next,
    availableMatches,
    addedUnits,
    unavailableNames,
    skippedMaxDistinct,
    cappedAtLimit,
  };
}
