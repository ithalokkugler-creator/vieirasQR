import type { z } from "zod";
import {
  cancelOrderResultSchema,
  menuResultSchema,
  orderStatusResultSchema,
  placeOrderResultSchema,
  reportMissingItemsResultSchema,
  serviceCallResultSchema,
  setClientTabLabelResultSchema,
  tableClientHistoryResultSchema,
  tableLookupResultSchema,
  type CancelOrderResult,
  type MenuResult,
  type MissingItemReason,
  type OrderStatusResult,
  type PlaceOrderResult,
  type ReportMissingItemsResult,
  type ServiceCallKind,
  type ServiceCallResult,
  type SetClientTabLabelResult,
  type TableClientHistoryResult,
  type TableLookupResult,
} from "./contratos";

/**
 * Cliente das funções de banco do pedido. Cada método chama UMA função (RPC) e devolve o resultado
 * já validado pelo contrato (contratos.ts).
 *
 * Duas famílias de resultado, de propósito:
 *   - recusa de negócio ({ ok: false, code }): volta como valor, para o chamador traduzir em HTTP e texto;
 *   - qualquer outra coisa (erro do banco, rede, resposta fora do contrato): lança
 *     PedidosInternalError depois de registrar o detalhe no log do servidor. Quem captura (rotas,
 *     páginas) mostra só a mensagem genérica. O detalhe NUNCA vai para o cliente.
 *
 * Este arquivo não importa "server-only" nem o cliente admin: recebe uma função `call`. Quem monta
 * o `call` com a chave secret é src/lib/pedidos/servidor.ts (esse sim, só do servidor). Assim dá
 * para testar com um `call` simulado.
 */

export type RpcName =
  | "place_order"
  | "get_order_status"
  | "cancel_order_by_client"
  | "create_service_call"
  | "get_table_by_token"
  | "get_menu"
  | "get_table_client_history"
  | "report_missing_items"
  | "set_client_tab_label";

export type RpcCall = (
  fn: RpcName,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;

export class PedidosInternalError extends Error {
  constructor(
    message: string,
    readonly fn: RpcName,
  ) {
    super(message);
    this.name = "PedidosInternalError";
  }
}

export type PlaceOrderInput = {
  token: string;
  clientId: string;
  idempotencyKey: string;
  items: { product_id: string; quantity: number }[];
  note?: string | null;
};

export type ReportMissingItemsInput = {
  token: string;
  clientId: string;
  orderPublicId: string;
  items: { order_item_id: string; missing_quantity: number }[];
  reason: MissingItemReason;
  note?: string | null;
};

export type SetClientTabLabelInput = {
  token: string;
  clientId: string;
  label: string | null;
};

export type PedidosService = {
  placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult>;
  getOrderStatus(publicId: string): Promise<OrderStatusResult>;
  cancelOrderByClient(publicId: string, clientId: string): Promise<CancelOrderResult>;
  createServiceCall(input: {
    token: string;
    clientId: string;
    kind: ServiceCallKind;
  }): Promise<ServiceCallResult>;
  getTableByToken(token: string): Promise<TableLookupResult>;
  getMenu(restaurantId: string): Promise<MenuResult>;
  getTableClientHistory(token: string, clientId?: string | null): Promise<TableClientHistoryResult>;
  reportMissingItems(input: ReportMissingItemsInput): Promise<ReportMissingItemsResult>;
  setClientTabLabel(input: SetClientTabLabelInput): Promise<SetClientTabLabelResult>;
};

export function createPedidosService(call: RpcCall): PedidosService {
  async function run<S extends z.ZodType>(
    fn: RpcName,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.output<S>> {
    let response: Awaited<ReturnType<RpcCall>>;
    try {
      response = await call(fn, args);
    } catch (error) {
      // Rede caída, DNS, timeout... O detalhe fica no log.
      console.error(`[pedidos] ${fn}: falha ao chamar o banco`, error);
      throw new PedidosInternalError("falha ao chamar o banco", fn);
    }

    if (response.error) {
      console.error(
        `[pedidos] ${fn}: erro do banco (${response.error.code ?? "sem código"}): ${response.error.message}`,
      );
      throw new PedidosInternalError("erro do banco", fn);
    }

    const parsed = schema.safeParse(response.data);
    if (!parsed.success) {
      // Só o tipo de cada problema e os valores de ok/code/reason (são rótulos fixos do contrato, não
      // dados do cliente). O resto da resposta pode ter dados do pedido e não vai para o log.
      const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.code}`);
      const labels = describeLabels(response.data);
      console.error(
        `[pedidos] ${fn}: resposta fora do contrato (${problems.join("; ")})${labels ? ` [${labels}]` : ""}`,
      );
      throw new PedidosInternalError("resposta fora do contrato", fn);
    }
    return parsed.data;
  }

  return {
    placeOrder: (input) =>
      run(
        "place_order",
        {
          p_token: input.token,
          p_client_id: input.clientId,
          p_idempotency_key: input.idempotencyKey,
          p_items: input.items,
          p_note: input.note ?? null,
        },
        placeOrderResultSchema,
      ),
    getOrderStatus: (publicId) =>
      run("get_order_status", { p_public_id: publicId }, orderStatusResultSchema),
    cancelOrderByClient: (publicId, clientId) =>
      run(
        "cancel_order_by_client",
        { p_public_id: publicId, p_client_id: clientId },
        cancelOrderResultSchema,
      ),
    createServiceCall: ({ token, clientId, kind }) =>
      run(
        "create_service_call",
        { p_token: token, p_client_id: clientId, p_kind: kind },
        serviceCallResultSchema,
      ),
    getTableByToken: (token) =>
      run("get_table_by_token", { p_token: token }, tableLookupResultSchema),
    getMenu: (restaurantId) => run("get_menu", { p_restaurant_id: restaurantId }, menuResultSchema),
    getTableClientHistory: (token, clientId) =>
      run(
        "get_table_client_history",
        { p_token: token, p_client_id: clientId ?? null },
        tableClientHistoryResultSchema,
      ),
    reportMissingItems: (input) =>
      run(
        "report_missing_items",
        {
          p_token: input.token,
          p_client_id: input.clientId,
          p_order_public_id: input.orderPublicId,
          p_items: input.items,
          p_reason: input.reason,
          p_note: input.note ?? null,
        },
        reportMissingItemsResultSchema,
      ),
    setClientTabLabel: (input) =>
      run(
        "set_client_tab_label",
        {
          p_token: input.token,
          p_client_id: input.clientId,
          p_label: input.label,
        },
        setClientTabLabelResultSchema,
      ),
  };
}

/** ok/code/reason da resposta, se forem os textos curtos de sempre; senão, nada. */
function describeLabels(data: unknown): string {
  if (typeof data !== "object" || data === null) return typeof data;
  const record = data as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["ok", "code", "reason"] as const) {
    const value = record[key];
    if (typeof value === "boolean" || (typeof value === "string" && /^[a-z_]{1,40}$/.test(value))) {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return parts.join(" ");
}
