import type { OrderStatusOk } from "./contratos";

/**
 * Regras da tela de acompanhamento (C4), sem React e sem navegador: o que mostrar para cada estado do
 * pedido, quando avisar de demora e o que a resposta de GET /api/pedidos/[id] precisa ter. Tudo aqui
 * é testável sem tela.
 *
 * Importante: a demora é medida com `created_at` e `server_time`, que vêm do banco. O relógio do
 * celular nunca entra na conta (pode estar adiantado ou atrasado). O que se soma ao `server_time` é só
 * o tempo decorrido desde que a resposta chegou, medido num relógio monotônico (performance.now).
 */

export type OrderStatus = OrderStatusOk["status"];

/** O estado do pedido como a tela usa: a resposta de get_order_status sem o campo `ok`. */
export type OrderView = Omit<OrderStatusOk, "ok">;

/** Fuso das horas mostradas (o do restaurante; o padrão do banco). Fixo para o servidor e o celular escreverem o mesmo texto. */
export const CLOCK_TIMEZONE = "America/Sao_Paulo";

/** Pendente há mais que isto: "Está demorando mais que o normal" (preparação, seção 2.4). */
export const DELAY_AFTER_MS = 4 * 60 * 1000;

export const POLL_INTERVAL_MS = 5000;

export function isFinalStatus(status: OrderStatus): boolean {
  return status === "delivered" || status === "cancelled";
}

/** O que o servidor lê do banco -> o que vai para a tela (sem o `ok`, campo por campo). */
export function toOrderView(order: OrderStatusOk): OrderView {
  return {
    public_id: order.public_id,
    status: order.status,
    daily_number: order.daily_number,
    table_number: order.table_number,
    total_cents: order.total_cents,
    created_at: order.created_at,
    accepted_at: order.accepted_at,
    delivered_at: order.delivered_at,
    cancelled_at: order.cancelled_at,
    cancel_reason: order.cancel_reason,
    cancelled_by: order.cancelled_by,
    items: order.items.map(({ name, quantity }) => ({ name, quantity })),
    server_time: order.server_time,
  };
}

// ---------------------------------------------------------------------------------------
// Leitura da resposta da rota (o navegador não confia no que chega: confere o formato)
// ---------------------------------------------------------------------------------------
const STATUSES: readonly string[] = ["pending", "preparing", "delivered", "cancelled"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isNullableText = (value: unknown): value is string | null => value === null || isText(value);
const isInt = (value: unknown): value is number => Number.isInteger(value);

/** Resposta de GET /api/pedidos/[id] -> OrderView. Qualquer coisa fora do formato: nulo. */
export function parseOrderView(data: unknown): OrderView | null {
  if (!isRecord(data)) return null;
  const {
    public_id,
    status,
    daily_number,
    table_number,
    total_cents,
    created_at,
    accepted_at,
    delivered_at,
    cancelled_at,
    cancel_reason,
    cancelled_by,
    items,
    server_time,
  } = data;

  if (!isText(public_id) || !isText(status) || !STATUSES.includes(status)) return null;
  if (!isInt(daily_number) || !isInt(table_number) || !isInt(total_cents)) return null;
  if (!isText(created_at) || !isText(server_time)) return null;
  if (!isNullableText(accepted_at) || !isNullableText(delivered_at)) return null;
  if (!isNullableText(cancelled_at) || !isNullableText(cancel_reason)) return null;
  if (cancelled_by !== null && cancelled_by !== "client" && cancelled_by !== "staff") return null;
  if (!Array.isArray(items)) return null;

  const list: { name: string; quantity: number }[] = [];
  for (const item of items) {
    if (!isRecord(item) || !isText(item.name) || !isInt(item.quantity)) return null;
    list.push({ name: item.name, quantity: item.quantity });
  }

  return {
    public_id,
    status: status as OrderStatus,
    daily_number,
    table_number,
    total_cents,
    created_at,
    accepted_at,
    delivered_at,
    cancelled_at,
    cancel_reason,
    cancelled_by,
    items: list,
    server_time,
  };
}

// ---------------------------------------------------------------------------------------
// Demora
// ---------------------------------------------------------------------------------------
/**
 * Há quanto tempo o pedido existe, pelo relógio do servidor: (server_time - created_at) mais o que já
 * passou desde que esta resposta chegou (`sinceReceivedMs`, de um relógio monotônico do celular, que
 * só mede duração). Datas ilegíveis ou no futuro: zero.
 */
export function orderAgeMs(order: OrderView, sinceReceivedMs = 0): number {
  const created = Date.parse(order.created_at);
  const server = Date.parse(order.server_time);
  if (Number.isNaN(created) || Number.isNaN(server)) return 0;
  return Math.max(0, server - created) + Math.max(0, sinceReceivedMs);
}

/** Pendente há mais de 4 minutos (e só pendente: depois que o balcão começa, não há "demora" a avisar). */
export function isOrderDelayed(order: OrderView, sinceReceivedMs = 0): boolean {
  return order.status === "pending" && orderAgeMs(order, sinceReceivedMs) > DELAY_AFTER_MS;
}

// ---------------------------------------------------------------------------------------
// Linha do tempo
// ---------------------------------------------------------------------------------------
export type StepKey = "sent" | "preparing" | "delivered";
export type StepState = "done" | "current" | "todo";
export type TimelineStep = {
  key: StepKey;
  label: string;
  state: StepState;
  /** "21:46" quando o passo já aconteceu; "agora" no passo em andamento; nulo quando falta. */
  time: string | null;
};

/** "21:46" no fuso do restaurante. Data ilegível: nulo. */
export function formatClock(iso: string | null, timeZone: string = CLOCK_TIMEZONE): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/**
 * Enviado -> Preparando -> Entregue na mesa. pending = Enviado em andamento; preparing = Enviado
 * feito e Preparando em andamento ("agora"); delivered = tudo feito. Cancelado não tem linha do
 * tempo (a tela mostra a faixa do motivo no lugar): devolve lista vazia.
 */
export function timelineSteps(order: OrderView): TimelineStep[] {
  if (order.status === "cancelled") return [];

  const sentTime = formatClock(order.created_at);
  const prepTime = formatClock(order.accepted_at);
  const deliveredTime = formatClock(order.delivered_at);

  switch (order.status) {
    case "pending":
      return [
        { key: "sent", label: "Enviado", state: "current", time: sentTime },
        { key: "preparing", label: "Preparando", state: "todo", time: null },
        { key: "delivered", label: "Entregue na mesa", state: "todo", time: null },
      ];
    case "preparing":
      return [
        { key: "sent", label: "Enviado", state: "done", time: sentTime },
        { key: "preparing", label: "Preparando", state: "current", time: "agora" },
        { key: "delivered", label: "Entregue na mesa", state: "todo", time: null },
      ];
    case "delivered":
      return [
        { key: "sent", label: "Enviado", state: "done", time: sentTime },
        { key: "preparing", label: "Preparando", state: "done", time: prepTime },
        { key: "delivered", label: "Entregue na mesa", state: "done", time: deliveredTime },
      ];
  }
}

// ---------------------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------------------
export const ACOMPANHAR = {
  titulo: "Pedido enviado!",
  semFazerMais: "Você não precisa fazer mais nada. Vamos levar as bebidas até você.",
  demora: "Está demorando mais que o normal. Se preferir, chame um atendente.",
  entregue: "Entregue. Bom proveito!",
  cancelouVoce: "Você cancelou este pedido.",
  semConexao: "Sem conexão, tentando de novo",
  confirmarCancelar: "Cancelar este pedido?",
  naoCancelarPorAqui: "Não conseguimos cancelar por aqui. Chame um atendente.",
} as const;

/** Faixa do pedido cancelado: pelo cliente ou pelo balcão (com o motivo, se houver). */
export function cancelledMessage(order: OrderView): string {
  if (order.cancelled_by === "client") return ACOMPANHAR.cancelouVoce;
  const reason = order.cancel_reason?.trim().replace(/[.\s]+$/, "") ?? "";
  return reason === ""
    ? "Não conseguimos atender este pedido. Fale com um atendente."
    : `Não conseguimos atender este pedido: ${reason}. Fale com um atendente.`;
}

/** O que o leitor de tela ouve quando o estado muda (aria-live). */
export function statusAnnouncement(status: OrderStatus): string {
  switch (status) {
    case "pending":
      return "Seu pedido foi enviado.";
    case "preparing":
      return "Seu pedido está sendo preparado.";
    case "delivered":
      return "Seu pedido foi entregue na mesa. Bom proveito!";
    case "cancelled":
      return "Seu pedido foi cancelado.";
  }
}

/** "Cancelar pedido" só aparece enquanto está pendente E se este aparelho fez o pedido. */
export function canCancelOrder(status: OrderStatus, madeOnThisDevice: boolean): boolean {
  return status === "pending" && madeOnThisDevice;
}

// ---------------------------------------------------------------------------------------
// Faixa "pedido em andamento" do cardápio
// ---------------------------------------------------------------------------------------
export function bannerText(open: OrderView[]): string | null {
  if (open.length === 0) return null;
  if (open.length > 1) return `Você tem ${open.length} pedidos em andamento. Tocar para ver`;
  return open[0].status === "preparing"
    ? "Seu pedido está sendo preparado. Tocar para ver"
    : "Seu pedido foi enviado. Tocar para ver";
}

/** Dos pedidos consultados, os que ainda andam (pendente ou em preparo), o mais recente primeiro. */
export function openOrders(orders: OrderView[]): OrderView[] {
  return orders
    .filter((order) => !isFinalStatus(order.status))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
