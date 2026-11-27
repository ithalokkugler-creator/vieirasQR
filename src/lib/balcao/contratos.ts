import { z } from "zod";
import { orderingStateSchema, orderStatusSchema } from "@/lib/pedidos/contratos";

/**
 * Contratos das 12 funções de banco do balcão (migrações 20261118100200 e 20261118100300). Todas
 * devolvem jsonb: `{ ok: true, ... }` ou `{ ok: false, code, ... }`. Estes schemas descrevem
 * exatamente isso, no mesmo padrão de src/lib/pedidos/contratos.ts: o que fugir deles é erro INTERNO
 * (servico.ts), nunca algo que a tela mostre.
 *
 * Sem "strict": campo a mais que o banco passe a devolver não quebra o painel.
 * Sem dependência de Next: roda no servidor (ações, primeira renderização) e no navegador (rebusca).
 */

const uuid = z.guid(); // o Postgres gera os ids; aqui só importa o formato
const timestamp = z.string().min(1);
const int = z.number().int();

export { orderStatusSchema, orderingStateSchema };
export type { OrderStatus } from "@/lib/pedidos/contratos";

// ---------------------------------------------------------------------------------------
// Recusas de negócio (compartilhadas)
// ---------------------------------------------------------------------------------------
export const semPermissaoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("sem_permissao"),
});
export const naoEncontradoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("nao_encontrado"),
});
export const parametrosAusentesSchema = z.object({
  ok: z.literal(false),
  code: z.literal("parametros_ausentes"),
});
export const estadoInvalidoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("estado_invalido"),
  status: orderStatusSchema,
});
export const naoCancelavelSchema = z.object({
  ok: z.literal(false),
  code: z.literal("nao_cancelavel"),
  status: orderStatusSchema,
});
export const prazoExpiradoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("prazo_expirado"),
  delivered_at: timestamp,
});
export const motivoInvalidoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("motivo_invalido"),
});
export const textoLongoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("texto_longo"),
});
export const pedidosAbertosSchema = z.object({
  ok: z.literal(false),
  code: z.literal("pedidos_abertos"),
  open_orders: int,
});
export const minutosInvalidosSchema = z.object({
  ok: z.literal(false),
  code: z.literal("minutos_invalidos"),
});
export const semBebidasSchema = z.object({
  ok: z.literal(false),
  code: z.literal("sem_bebidas"),
});
export const mesaInvalidaSchema = z.object({
  ok: z.literal(false),
  code: z.literal("mesa_invalida"),
  reason: z.enum(["nao_encontrada", "inativa"]),
});
export const esgotadoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("esgotado"),
  items: z
    .array(
      z.object({
        product_id: uuid,
        name: z.string(),
        reason: z.enum(["esgotado", "removida"]),
      }),
    )
    .min(1),
});
export const PEDIDO_INVALIDO_REASONS = [
  "parametros_ausentes",
  "chave_reutilizada",
  "itens_formato",
  "lista_vazia",
  "muitas_bebidas",
  "bebida_invalida",
  "itens_repetidos",
  "quantidade_invalida",
  "observacao_longa",
  "bebida_inexistente",
  "total_alto",
] as const;
export const pedidoInvalidoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("pedido_invalido"),
  reason: z.enum(PEDIDO_INVALIDO_REASONS),
});
export const fichaInvalidaSchema = z.object({
  ok: z.literal(false),
  code: z.literal("ficha_invalida"),
});
export const apelidoLongoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("apelido_longo"),
});
export const fichaFechadaSchema = z.object({
  ok: z.literal(false),
  code: z.literal("ficha_fechada"),
});
export const mesmaFichaSchema = z.object({
  ok: z.literal(false),
  code: z.literal("mesma_ficha"),
});
export const comandasDiferentesSchema = z.object({
  ok: z.literal(false),
  code: z.literal("comandas_diferentes"),
});
export const comandaFechadaSchema = z.object({
  ok: z.literal(false),
  code: z.literal("comanda_fechada"),
});
export const motivoObrigatorioSchema = z.object({
  ok: z.literal(false),
  code: z.literal("motivo_obrigatorio"),
});
export const motivoLongoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("motivo_longo"),
});
export const itensInvalidosSchema = z.object({
  ok: z.literal(false),
  code: z.literal("itens_invalidos"),
});
export const foraDoPrazoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("fora_do_prazo"),
});
export const itemInvalidoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("item_invalido"),
});
export const pedidoInvalidoSemMotivoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("pedido_invalido"),
});

// ---------------------------------------------------------------------------------------
// advance_order(p_public_id, p_expected_status)
// ---------------------------------------------------------------------------------------
export const advanceOrderOkSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.literal(true),
    public_id: uuid,
    from_status: orderStatusSchema,
    status: orderStatusSchema,
    seen_at: timestamp.nullable(),
    accepted_at: timestamp.nullable(),
    delivered_at: timestamp.nullable(),
  }),
  // dois painéis: o estado já era outro
  z.object({
    ok: z.literal(true),
    changed: z.literal(false),
    public_id: uuid,
    status: orderStatusSchema,
  }),
]);
export const advanceOrderResultSchema = z.union([
  advanceOrderOkSchema,
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
  estadoInvalidoSchema,
]);
export type AdvanceOrderResult = z.infer<typeof advanceOrderResultSchema>;

// ---------------------------------------------------------------------------------------
// mark_order_seen(p_public_id)
// ---------------------------------------------------------------------------------------
export const markOrderSeenResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    public_id: uuid,
    seen_at: timestamp.nullable(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
]);
export type MarkOrderSeenResult = z.infer<typeof markOrderSeenResultSchema>;

// ---------------------------------------------------------------------------------------
// staff_cancel_order(p_public_id, p_reason, p_note)
// ---------------------------------------------------------------------------------------
export const CANCEL_REASONS = ["esgotou", "mesa_vazia_ou_engano", "outro"] as const;
export const cancelReasonSchema = z.enum(CANCEL_REASONS);
export type CancelReason = z.infer<typeof cancelReasonSchema>;
/** O banco limita a observação do motivo "outro" a 80 caracteres. */
export const CANCEL_NOTE_MAX = 80;

export const staffCancelOrderResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    public_id: uuid,
    status: z.literal("cancelled"),
    cancel_reason: z.string().nullable(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  motivoInvalidoSchema,
  textoLongoSchema,
  naoEncontradoSchema,
  naoCancelavelSchema,
]);
export type StaffCancelOrderResult = z.infer<typeof staffCancelOrderResultSchema>;

// ---------------------------------------------------------------------------------------
// undo_delivery(p_public_id)
// ---------------------------------------------------------------------------------------
export const undoDeliveryResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    public_id: uuid,
    status: z.literal("preparing"),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
  prazoExpiradoSchema,
  estadoInvalidoSchema,
]);
export type UndoDeliveryResult = z.infer<typeof undoDeliveryResultSchema>;

// ---------------------------------------------------------------------------------------
// resolve_service_call(p_call_id)
// ---------------------------------------------------------------------------------------
export const resolveServiceCallResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    id: uuid,
    status: z.enum(["open", "done"]),
    resolved_at: timestamp.nullable(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
]);
export type ResolveServiceCallResult = z.infer<typeof resolveServiceCallResultSchema>;

// ---------------------------------------------------------------------------------------
// close_table_session(p_table_id, p_force)
// ---------------------------------------------------------------------------------------
export const closeTableSessionResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    closed: z.literal(true),
    session_id: uuid,
    table_number: int,
    orders_count: int,
    total_cents: int,
    open_orders: int,
    forced: z.boolean(),
  }),
  // outro painel já fechou
  z.object({ ok: z.literal(true), closed: z.literal(false), reason: z.string() }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
  pedidosAbertosSchema,
]);
export type CloseTableSessionResult = z.infer<typeof closeTableSessionResultSchema>;

// ---------------------------------------------------------------------------------------
// set_table_ordering_blocked(p_table_id, p_blocked)
// ---------------------------------------------------------------------------------------
export const setTableOrderingBlockedResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    table_id: uuid,
    table_number: int,
    ordering_blocked: z.boolean(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
]);
export type SetTableOrderingBlockedResult = z.infer<typeof setTableOrderingBlockedResultSchema>;

// ---------------------------------------------------------------------------------------
// set_ordering_paused(p_minutes)
// ---------------------------------------------------------------------------------------
export const PAUSE_MINUTES = [10, 20, 30] as const;
export type PauseMinutes = (typeof PAUSE_MINUTES)[number];

export const setOrderingPausedResultSchema = z.union([
  z.object({ ok: z.literal(true), paused_until: timestamp.nullable() }),
  semPermissaoSchema,
  minutosInvalidosSchema,
]);
export type SetOrderingPausedResult = z.infer<typeof setOrderingPausedResultSchema>;

// ---------------------------------------------------------------------------------------
// staff_place_order(p_table_id, p_items, p_note, p_idempotency_key, p_tab_id)
// ---------------------------------------------------------------------------------------
export const staffPlaceOrderResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    public_id: uuid,
    daily_number: int,
    total_cents: int,
    table_number: int,
    tab_id: uuid.nullable().optional(),
    tab_number: int.nullable().optional(),
    created_at: timestamp,
    replayed: z.boolean(),
  }),
  semPermissaoSchema,
  mesaInvalidaSchema,
  fichaInvalidaSchema,
  esgotadoSchema,
  pedidoInvalidoSchema,
]);
export type StaffPlaceOrderResult = z.infer<typeof staffPlaceOrderResultSchema>;

// ---------------------------------------------------------------------------------------
// create_test_order()
// ---------------------------------------------------------------------------------------
export const createTestOrderResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    public_id: uuid,
    daily_number: int,
    total_cents: int,
    table_number: int,
    created_at: timestamp,
    replayed: z.boolean(),
  }),
  semPermissaoSchema,
  semBebidasSchema,
  esgotadoSchema,
  pedidoInvalidoSchema,
]);
export type CreateTestOrderResult = z.infer<typeof createTestOrderResultSchema>;

// ---------------------------------------------------------------------------------------
// record_panel_heartbeat(p_as_counter)
// ---------------------------------------------------------------------------------------
export const recordPanelHeartbeatResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    server_time: timestamp,
    recorded: z.boolean().optional(),
    reason: z.literal("owner_not_counter").nullable().optional(),
  }),
  semPermissaoSchema,
]);
export type RecordPanelHeartbeatResult = z.infer<typeof recordPanelHeartbeatResultSchema>;

// ---------------------------------------------------------------------------------------
// Fichas (close_table_tab, rename_table_tab, merge_table_tabs, create_manual_tab)
// ---------------------------------------------------------------------------------------
export const closeTableTabResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    closed: z.literal(true),
    tab_id: uuid,
    tab_number: int,
    session_id: uuid,
    table_number: int,
    orders_count: int,
    total_cents: int,
    open_orders: int,
    forced: z.boolean(),
  }),
  z.object({ ok: z.literal(true), closed: z.literal(false), reason: z.string() }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
  pedidosAbertosSchema,
]);
export type CloseTableTabResult = z.infer<typeof closeTableTabResultSchema>;

export const renameTableTabResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    id: uuid,
    tab_number: int,
    label: z.string().nullable(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  apelidoLongoSchema,
  naoEncontradoSchema,
  fichaFechadaSchema,
]);
export type RenameTableTabResult = z.infer<typeof renameTableTabResultSchema>;

export const mergeTableTabsResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    source_tab_id: uuid,
    source_tab_number: int,
    target_tab_id: uuid,
    target_tab_number: int,
    moved_orders: int,
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  mesmaFichaSchema,
  naoEncontradoSchema,
  comandasDiferentesSchema,
  comandaFechadaSchema,
  fichaFechadaSchema,
]);
export type MergeTableTabsResult = z.infer<typeof mergeTableTabsResultSchema>;

export const createManualTabResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    id: uuid,
    session_id: uuid,
    table_id: uuid,
    table_number: int,
    tab_number: int,
    label: z.string().nullable(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  apelidoLongoSchema,
  mesaInvalidaSchema,
]);
export type CreateManualTabResult = z.infer<typeof createManualTabResultSchema>;

// ---------------------------------------------------------------------------------------
// Faltas e ajuste auditado de itens (resolve_missing_item_report, staff_update_order_items)
// ---------------------------------------------------------------------------------------
export const resolveMissingItemReportResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    id: uuid,
    status: z.enum(["open", "resolved"]),
    resolved_at: timestamp.nullable(),
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  naoEncontradoSchema,
]);
export type ResolveMissingItemReportResult = z.infer<typeof resolveMissingItemReportResultSchema>;

export const staffUpdateOrderItemsResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.literal(true),
    public_id: uuid,
    status: orderStatusSchema,
    total_cents: int,
    cancelled: z.boolean(),
  }),
  z.object({
    ok: z.literal(true),
    changed: z.literal(false),
    public_id: uuid,
    status: orderStatusSchema,
    total_cents: int,
  }),
  semPermissaoSchema,
  parametrosAusentesSchema,
  motivoObrigatorioSchema,
  motivoLongoSchema,
  itensInvalidosSchema,
  naoEncontradoSchema,
  pedidoInvalidoSemMotivoSchema,
  estadoInvalidoSchema,
  foraDoPrazoSchema,
  itemInvalidoSchema,
]);
export type StaffUpdateOrderItemsResult = z.infer<typeof staffUpdateOrderItemsResultSchema>;

// ---------------------------------------------------------------------------------------
// get_panel_snapshot()
// ---------------------------------------------------------------------------------------
export const ORDER_SOURCES = ["qr", "staff", "test"] as const;
export const orderSourceSchema = z.enum(ORDER_SOURCES);
export type OrderSource = z.infer<typeof orderSourceSchema>;

export const panelOrderItemSchema = z.object({
  id: uuid.optional(),
  name: z.string(),
  quantity: int,
  unit_price_cents: int,
  is_alcoholic: z.boolean(),
  image_thumb_path: z.string().nullable(),
});

export const panelOrderSchema = z.object({
  public_id: uuid,
  daily_number: int,
  table_id: uuid,
  table_number: int,
  session_id: uuid.nullable(),
  tab_id: uuid.nullable().optional(),
  tab_number: int.nullable().optional(),
  tab_label: z.string().nullable().optional(),
  /** a fila só tem pedidos abertos */
  status: z.enum(["pending", "preparing"]),
  source: orderSourceSchema,
  note: z.string().nullable(),
  total_cents: int,
  created_at: timestamp,
  seen_at: timestamp.nullable(),
  accepted_at: timestamp.nullable(),
  items: z.array(panelOrderItemSchema),
});
export type PanelOrder = z.infer<typeof panelOrderSchema>;

export const panelServiceCallSchema = z.object({
  id: uuid,
  kind: z.enum(["waiter", "bill"]),
  table_id: uuid,
  table_number: int,
  tab_id: uuid.nullable().optional(),
  tab_number: int.nullable().optional(),
  tab_label: z.string().nullable().optional(),
  created_at: timestamp,
});
export type PanelServiceCall = z.infer<typeof panelServiceCallSchema>;

export const panelMissingReportSchema = z.object({
  id: uuid,
  order_public_id: uuid,
  daily_number: int,
  order_item_id: uuid,
  product_id: uuid,
  product_name: z.string(),
  unit_price_cents: int,
  ordered_quantity: int,
  missing_quantity: int,
  reason: z.enum(["missing", "wrong_item"]),
  note: z.string().nullable(),
  table_id: uuid,
  table_number: int,
  session_id: uuid,
  tab_id: uuid.nullable(),
  tab_number: int.nullable(),
  tab_label: z.string().nullable(),
  created_at: timestamp,
});
export type PanelMissingReport = z.infer<typeof panelMissingReportSchema>;

export const panelHistoryItemSchema = z.object({
  id: uuid.optional(),
  name: z.string(),
  quantity: int,
  unit_price_cents: int.optional(),
});

export const panelHistoryEntrySchema = z.object({
  public_id: uuid,
  daily_number: int,
  table_number: int,
  session_id: uuid.nullable().optional(),
  tab_id: uuid.nullable().optional(),
  tab_number: int.nullable().optional(),
  tab_label: z.string().nullable().optional(),
  status: z.enum(["delivered", "cancelled"]),
  source: orderSourceSchema,
  total_cents: int,
  created_at: timestamp,
  accepted_at: timestamp.nullable(),
  delivered_at: timestamp.nullable(),
  cancelled_at: timestamp.nullable(),
  cancel_reason: z.string().nullable(),
  cancelled_by: z.enum(["client", "staff"]).nullable(),
  can_undo: z.boolean(),
  items: z.array(panelHistoryItemSchema),
});
export type PanelHistoryEntry = z.infer<typeof panelHistoryEntrySchema>;

export const panelSessionTabSchema = z.object({
  id: uuid,
  tab_number: int,
  label: z.string().nullable(),
  opened_at: timestamp,
  closed_at: timestamp.nullable(),
  orders_count: int,
  open_orders: int,
  total_cents: int,
});
export type PanelSessionTab = z.infer<typeof panelSessionTabSchema>;

export const panelTableSessionSchema = z.object({
  id: uuid,
  opened_at: timestamp,
  orders_count: int,
  open_orders: int,
  total_cents: int,
  tabs: z.array(panelSessionTabSchema).optional(),
});

export const panelTableSchema = z.object({
  id: uuid,
  number: int,
  active: z.boolean(),
  ordering_blocked: z.boolean(),
  seats: int,
  session: panelTableSessionSchema.nullable(),
});
export type PanelTable = z.infer<typeof panelTableSchema>;

export const panelRestaurantSchema = z.object({
  id: uuid,
  name: z.string(),
  timezone: z.string(),
  simple_mode: z.boolean(),
  warn_after_s: int.positive(),
  late_after_s: int.positive(),
  ordering_enabled: z.boolean(),
  paused_until: timestamp.nullable(),
  require_live_panel: z.boolean().optional(),
  panel_last_seen_at: timestamp.nullable().optional(),
  panel_last_seen_by_role: z.enum(["owner", "staff"]).nullable().optional(),
  panel_online: z.boolean().optional(),
  ordering: orderingStateSchema,
});
export type PanelRestaurant = z.infer<typeof panelRestaurantSchema>;

export const panelPermissionsSchema = z.object({
  role: z.enum(["owner", "staff"]),
  can_manage_menu: z.boolean(),
  can_manage_tables_qr: z.boolean(),
  staff_can_manage_menu: z.boolean(),
  staff_menu_access_until: timestamp.nullable(),
  staff_can_manage_tables_qr: z.boolean(),
  staff_tables_qr_access_until: timestamp.nullable(),
});
export type PanelPermissions = z.infer<typeof panelPermissionsSchema>;

export const panelSnapshotOkSchema = z.object({
  ok: z.literal(true),
  server_time: timestamp,
  business_day: z.string(),
  restaurant: panelRestaurantSchema,
  permissions: panelPermissionsSchema.optional(),
  orders: z.array(panelOrderSchema),
  service_calls: z.array(panelServiceCallSchema),
  missing_reports: z.array(panelMissingReportSchema).optional(),
  history: z.array(panelHistoryEntrySchema),
  stats: z.object({
    delivered: int,
    cancelled: int,
    avg_delivery_seconds: z.number().nullable(),
    open_pending: int,
    open_preparing: int,
  }),
  sold_out: z.array(z.object({ id: uuid, name: z.string() })),
  tables: z.array(panelTableSchema),
});
export type PanelSnapshot = z.infer<typeof panelSnapshotOkSchema>;

export const panelSnapshotResultSchema = z.union([panelSnapshotOkSchema, semPermissaoSchema]);
export type PanelSnapshotResult = z.infer<typeof panelSnapshotResultSchema>;

// ---------------------------------------------------------------------------------------
// Avisos do canal privado balcao:<restaurant_id> (só avisam; o conteúdo nunca é confiado)
// ---------------------------------------------------------------------------------------
export const BALCAO_EVENTS = [
  "order_changed",
  "service_call_changed",
  "settings_changed",
  "table_session_changed",
  "missing_item_changed",
] as const;
export type BalcaoEvent = (typeof BALCAO_EVENTS)[number];

/** Nome do canal privado de um restaurante. */
export function balcaoTopic(restaurantId: string): string {
  return `balcao:${restaurantId}`;
}
