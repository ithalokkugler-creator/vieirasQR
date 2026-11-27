import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import type { Database } from "@/lib/database.types";
import {
  advanceOrderResultSchema,
  closeTableSessionResultSchema,
  closeTableTabResultSchema,
  createManualTabResultSchema,
  createTestOrderResultSchema,
  markOrderSeenResultSchema,
  mergeTableTabsResultSchema,
  panelSnapshotResultSchema,
  recordPanelHeartbeatResultSchema,
  renameTableTabResultSchema,
  resolveMissingItemReportResultSchema,
  resolveServiceCallResultSchema,
  setOrderingPausedResultSchema,
  setTableOrderingBlockedResultSchema,
  staffCancelOrderResultSchema,
  staffPlaceOrderResultSchema,
  staffUpdateOrderItemsResultSchema,
  undoDeliveryResultSchema,
  type AdvanceOrderResult,
  type CancelReason,
  type OrderStatus,
  type PanelSnapshotResult,
} from "./contratos";

/**
 * Cliente das funções de banco do balcão. Cada método chama UMA função (RPC) COM A SESSÃO DO
 * FUNCIONÁRIO (cliente do usuário, nunca a chave secret: as funções gravam quem fez a partir de
 * auth.uid() e `service_role` nem tem permissão de executá-las) e devolve o resultado já validado
 * pelo contrato (contratos.ts).
 *
 * Duas famílias de resultado, como em src/lib/pedidos/servico.ts:
 *   - recusa de negócio ({ ok: false, code }): volta como valor, para a ação traduzir em mensagem;
 *   - qualquer outra coisa (erro do banco, rede, resposta fora do contrato): lança
 *     BalcaoInternalError depois de registrar o detalhe no log. Quem captura mostra só a mensagem
 *     genérica.
 *
 * Funciona no servidor (ações, primeira renderização) e no navegador (rebusca, batimento): recebe
 * uma função `call`, então também dá para testar com uma simulada.
 */

export type BalcaoRpcName =
  | "get_panel_snapshot"
  | "advance_order"
  | "mark_order_seen"
  | "staff_cancel_order"
  | "undo_delivery"
  | "resolve_service_call"
  | "close_table_session"
  | "set_table_ordering_blocked"
  | "set_ordering_paused"
  | "staff_place_order"
  | "create_test_order"
  | "record_panel_heartbeat"
  | "close_table_tab"
  | "rename_table_tab"
  | "merge_table_tabs"
  | "create_manual_tab"
  | "resolve_missing_item_report"
  | "staff_update_order_items";

export type BalcaoRpcCall = (
  fn: BalcaoRpcName,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;

export class BalcaoInternalError extends Error {
  constructor(
    message: string,
    readonly fn: BalcaoRpcName,
  ) {
    super(message);
    this.name = "BalcaoInternalError";
  }
}

export type StaffPlaceOrderInput = {
  tableId: string;
  items: { product_id: string; quantity: number }[];
  note?: string | null;
  idempotencyKey: string;
  tabId?: string | null;
};

export function createBalcaoService(call: BalcaoRpcCall) {
  async function run<S extends z.ZodType>(
    fn: BalcaoRpcName,
    args: Record<string, unknown>,
    schema: S,
    signal?: AbortSignal,
  ): Promise<z.output<S>> {
    let response: Awaited<ReturnType<BalcaoRpcCall>>;
    try {
      response = await call(fn, args, signal);
    } catch (error) {
      if (signal?.aborted) throw new BalcaoInternalError("requisição cancelada", fn);
      console.error(`[balcao] ${fn}: falha ao chamar o banco`, error);
      throw new BalcaoInternalError("falha ao chamar o banco", fn);
    }

    if (response.error) {
      // Requisição cancelada pelo próprio painel (rebusca abandonada, tela que desliga): não é falha do banco.
      if (signal?.aborted) throw new BalcaoInternalError("requisição cancelada", fn);
      console.error(
        `[balcao] ${fn}: erro do banco (${response.error.code ?? "sem código"}): ${response.error.message}`,
      );
      throw new BalcaoInternalError("erro do banco", fn);
    }

    const parsed = schema.safeParse(response.data);
    if (!parsed.success) {
      // Só o tipo de cada problema e os rótulos ok/code/reason (textos fixos do contrato). O resto da
      // resposta tem dados de pedidos e fica fora do log.
      const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.code}`);
      const labels = describeLabels(response.data);
      console.error(
        `[balcao] ${fn}: resposta fora do contrato (${problems.join("; ")})${labels ? ` [${labels}]` : ""}`,
      );
      throw new BalcaoInternalError("resposta fora do contrato", fn);
    }
    return parsed.data;
  }

  return {
    getPanelSnapshot: (signal?: AbortSignal): Promise<PanelSnapshotResult> =>
      run("get_panel_snapshot", {}, panelSnapshotResultSchema, signal),
    advanceOrder: (
      publicId: string,
      expectedStatus?: OrderStatus | null,
    ): Promise<AdvanceOrderResult> =>
      run(
        "advance_order",
        { p_public_id: publicId, p_expected_status: expectedStatus ?? null },
        advanceOrderResultSchema,
      ),
    markOrderSeen: (publicId: string) =>
      run("mark_order_seen", { p_public_id: publicId }, markOrderSeenResultSchema),
    staffCancelOrder: (publicId: string, reason: CancelReason, note?: string | null) =>
      run(
        "staff_cancel_order",
        { p_public_id: publicId, p_reason: reason, p_note: note ?? null },
        staffCancelOrderResultSchema,
      ),
    undoDelivery: (publicId: string) =>
      run("undo_delivery", { p_public_id: publicId }, undoDeliveryResultSchema),
    resolveServiceCall: (callId: string) =>
      run("resolve_service_call", { p_call_id: callId }, resolveServiceCallResultSchema),
    closeTableSession: (tableId: string, force = false) =>
      run(
        "close_table_session",
        { p_table_id: tableId, p_force: force },
        closeTableSessionResultSchema,
      ),
    setTableOrderingBlocked: (tableId: string, blocked: boolean) =>
      run(
        "set_table_ordering_blocked",
        { p_table_id: tableId, p_blocked: blocked },
        setTableOrderingBlockedResultSchema,
      ),
    setOrderingPaused: (minutes: 0 | 10 | 20 | 30) =>
      run("set_ordering_paused", { p_minutes: minutes }, setOrderingPausedResultSchema),
    staffPlaceOrder: (input: StaffPlaceOrderInput) =>
      run(
        "staff_place_order",
        {
          p_table_id: input.tableId,
          p_items: input.items,
          p_note: input.note ?? null,
          p_idempotency_key: input.idempotencyKey,
          p_tab_id: input.tabId ?? null,
        },
        staffPlaceOrderResultSchema,
      ),
    createTestOrder: () => run("create_test_order", {}, createTestOrderResultSchema),
    recordPanelHeartbeat: (signal?: AbortSignal, asCounter = false) =>
      run(
        "record_panel_heartbeat",
        { p_as_counter: asCounter },
        recordPanelHeartbeatResultSchema,
        signal,
      ),
    closeTableTab: (tabId: string, force = false) =>
      run("close_table_tab", { p_tab_id: tabId, p_force: force }, closeTableTabResultSchema),
    renameTableTab: (tabId: string, label: string | null) =>
      run("rename_table_tab", { p_tab_id: tabId, p_label: label }, renameTableTabResultSchema),
    mergeTableTabs: (sourceTabId: string, targetTabId: string) =>
      run(
        "merge_table_tabs",
        { p_source_tab_id: sourceTabId, p_target_tab_id: targetTabId },
        mergeTableTabsResultSchema,
      ),
    createManualTab: (tableId: string, label?: string | null) =>
      run(
        "create_manual_tab",
        { p_table_id: tableId, p_label: label ?? null },
        createManualTabResultSchema,
      ),
    resolveMissingItemReport: (reportId: string) =>
      run(
        "resolve_missing_item_report",
        { p_report_id: reportId },
        resolveMissingItemReportResultSchema,
      ),
    staffUpdateOrderItems: (
      publicId: string,
      items: { order_item_id: string; quantity: number }[],
      reason: string,
    ) =>
      run(
        "staff_update_order_items",
        { p_public_id: publicId, p_items: items, p_reason: reason },
        staffUpdateOrderItemsResultSchema,
      ),
  };
}

export type BalcaoService = ReturnType<typeof createBalcaoService>;

/** Liga o serviço a um cliente Supabase do USUÁRIO (servidor ou navegador). */
export function rpcDoUsuario(client: SupabaseClient<Database>): BalcaoRpcCall {
  return async (fn, args, signal) => {
    let query = client.rpc(fn, args as never);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    return { data, error: error ? { message: error.message, code: error.code } : null };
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
