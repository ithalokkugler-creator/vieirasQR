import { z } from "zod";

/**
 * Contratos das 6 funções de banco do pedido do cliente (migrações 20261117130200,
 * 20261117130300 e 20261117140000). Todas devolvem jsonb: `{ ok: true, ... }` ou
 * `{ ok: false, code, reason?, ... }`. Estes schemas descrevem exatamente isso; o que fugir
 * deles é erro INTERNO (veja cliente.ts): nunca é repassado ao celular do cliente.
 *
 * Os schemas não são "strict": campos a mais que o banco passe a devolver não quebram o site.
 */

const uuid = z.guid(); // o Postgres gera os ids; aqui só importa o formato
const timestamp = z.string().min(1);
const int = z.number().int();

export const ORDER_STATUSES = ["pending", "preparing", "delivered", "cancelled"] as const;
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

const cancelledBySchema = z.enum(["client", "staff"]);

// ---------------------------------------------------------------------------------------
// Recusas de negócio
// ---------------------------------------------------------------------------------------
export const mesaInvalidaSchema = z.object({
  ok: z.literal(false),
  code: z.literal("mesa_invalida"),
  reason: z.enum(["nao_encontrada", "inativa", "bloqueada"]),
});

export const pedidosFechadosSchema = z.object({
  ok: z.literal(false),
  code: z.literal("pedidos_fechados"),
  reason: z.enum(["desligado", "pausado", "fora_do_horario", "painel_offline"]),
  paused_until: timestamp.optional(),
  next_open_at: timestamp.nullable().optional(),
  timezone: z.string().optional(),
});

export const muitosPedidosSchema = z.object({
  ok: z.literal(false),
  code: z.literal("muitos_pedidos"),
  reason: z.enum(["aparelho", "mesa"]),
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

export const naoEncontradoSchema = z.object({
  ok: z.literal(false),
  code: z.literal("nao_encontrado"),
});

export const naoCancelavelSchema = z.object({
  ok: z.literal(false),
  code: z.literal("nao_cancelavel"),
  status: orderStatusSchema,
  cancelled_by: cancelledBySchema.nullable(),
});

// ---------------------------------------------------------------------------------------
// place_order
// ---------------------------------------------------------------------------------------
export const placeOrderOkSchema = z.object({
  ok: z.literal(true),
  public_id: uuid,
  daily_number: int,
  total_cents: int,
  table_number: int,
  tab_id: uuid.nullable().optional(),
  tab_number: int.nullable().optional(),
  created_at: timestamp,
  replayed: z.boolean(),
});

export const placeOrderResultSchema = z.union([
  placeOrderOkSchema,
  mesaInvalidaSchema,
  pedidosFechadosSchema,
  muitosPedidosSchema,
  esgotadoSchema,
  pedidoInvalidoSchema,
]);
export type PlaceOrderResult = z.infer<typeof placeOrderResultSchema>;

// ---------------------------------------------------------------------------------------
// get_order_status
// ---------------------------------------------------------------------------------------
export const orderStatusOkSchema = z.object({
  ok: z.literal(true),
  public_id: uuid,
  status: orderStatusSchema,
  daily_number: int,
  table_number: int,
  total_cents: int,
  created_at: timestamp,
  accepted_at: timestamp.nullable(),
  delivered_at: timestamp.nullable(),
  cancelled_at: timestamp.nullable(),
  cancel_reason: z.string().nullable(),
  cancelled_by: cancelledBySchema.nullable(),
  items: z.array(z.object({ name: z.string(), quantity: int })),
  server_time: timestamp,
});
export type OrderStatusOk = z.infer<typeof orderStatusOkSchema>;

export const orderStatusResultSchema = z.union([orderStatusOkSchema, naoEncontradoSchema]);
export type OrderStatusResult = z.infer<typeof orderStatusResultSchema>;

// ---------------------------------------------------------------------------------------
// cancel_order_by_client
// ---------------------------------------------------------------------------------------
export const cancelOrderOkSchema = z.object({
  ok: z.literal(true),
  status: z.literal("cancelled"),
  cancelled_by: z.literal("client"),
  replayed: z.boolean(),
});

export const cancelOrderResultSchema = z.union([
  cancelOrderOkSchema,
  naoEncontradoSchema,
  naoCancelavelSchema,
]);
export type CancelOrderResult = z.infer<typeof cancelOrderResultSchema>;

// ---------------------------------------------------------------------------------------
// create_service_call
// ---------------------------------------------------------------------------------------
export const SERVICE_CALL_KINDS = ["waiter", "bill"] as const;
export const serviceCallKindSchema = z.enum(SERVICE_CALL_KINDS);
export type ServiceCallKind = z.infer<typeof serviceCallKindSchema>;

export const serviceCallOkSchema = z.object({
  ok: z.literal(true),
  kind: serviceCallKindSchema,
  table_number: int,
  tab_id: uuid.nullable().optional(),
  tab_number: int.nullable().optional(),
  created_at: timestamp,
  already_open: z.boolean(),
});

const mesaInvalidaSemBloqueioSchema = mesaInvalidaSchema.extend({
  reason: z.enum(["nao_encontrada", "inativa"]),
});

export const serviceCallResultSchema = z.union([
  serviceCallOkSchema,
  mesaInvalidaSemBloqueioSchema,
  pedidoInvalidoSchema,
]);
export type ServiceCallResult = z.infer<typeof serviceCallResultSchema>;

// ---------------------------------------------------------------------------------------
// get_table_by_token
// ---------------------------------------------------------------------------------------
export const orderingStateSchema = z.union([
  z.object({ accepting: z.literal(true) }),
  z.object({
    accepting: z.literal(false),
    reason: z.enum(["desligado", "pausado", "fora_do_horario", "painel_offline", "mesa_bloqueada"]),
    paused_until: timestamp.optional(),
    next_open_at: timestamp.nullable().optional(),
    timezone: z.string().optional(),
  }),
]);
export type OrderingState = z.infer<typeof orderingStateSchema>;

export const tableLookupOkSchema = z.object({
  ok: z.literal(true),
  restaurant_id: uuid,
  restaurant_name: z.string(),
  table_number: int,
  ordering: orderingStateSchema,
});
export type TableLookupOk = z.infer<typeof tableLookupOkSchema>;

export const tableLookupResultSchema = z.union([
  tableLookupOkSchema,
  mesaInvalidaSemBloqueioSchema,
]);
export type TableLookupResult = z.infer<typeof tableLookupResultSchema>;

// ---------------------------------------------------------------------------------------
// get_menu
// ---------------------------------------------------------------------------------------
export const menuProductSchema = z.object({
  id: uuid,
  name: z.string(),
  description: z.string().nullable(),
  price_cents: int,
  image_thumb_path: z.string().nullable(),
  image_full_path: z.string().nullable(),
  image_credit: z.string().nullable(),
  image_source_url: z.string().nullable(),
  is_available: z.boolean(),
  is_alcoholic: z.boolean(),
  is_featured: z.boolean(),
  sort_order: int,
});
export type MenuProduct = z.infer<typeof menuProductSchema>;

export const menuCategorySchema = z.object({
  id: uuid,
  name: z.string(),
  icon: z.string().nullable(),
  sort_order: int,
  products: z.array(menuProductSchema),
});
export type MenuCategory = z.infer<typeof menuCategorySchema>;

export const menuOkSchema = z.object({
  ok: z.literal(true),
  restaurant: z.object({
    id: uuid,
    name: z.string(),
    logo_path: z.string().nullable(),
    accent_color: z.string().nullable(),
    notice: z.string().nullable(),
    // numeric(5,2) chega como número JSON (10, 12.5)
    service_fee_percent: z.number(),
  }),
  categories: z.array(menuCategorySchema),
});
export type MenuOk = z.infer<typeof menuOkSchema>;

export const menuResultSchema = z.union([menuOkSchema, naoEncontradoSchema]);
export type MenuResult = z.infer<typeof menuResultSchema>;

// ---------------------------------------------------------------------------------------
// get_table_client_history, report_missing_items e set_client_tab_label
// ---------------------------------------------------------------------------------------
export const MISSING_ITEM_REASONS = ["missing", "wrong_item"] as const;
export const missingItemReasonSchema = z.enum(MISSING_ITEM_REASONS);
export type MissingItemReason = z.infer<typeof missingItemReasonSchema>;

export const MISSING_ITEM_STATUSES = ["open", "resolved"] as const;
export const missingItemStatusSchema = z.enum(MISSING_ITEM_STATUSES);
export type MissingItemStatus = z.infer<typeof missingItemStatusSchema>;

export const clientMissingReportSchema = z.object({
  id: uuid,
  reason: missingItemReasonSchema,
  missing_quantity: int,
  note: z.string().nullable(),
  status: missingItemStatusSchema,
  created_at: timestamp,
  resolved_at: timestamp.nullable(),
});
export type ClientMissingReport = z.infer<typeof clientMissingReportSchema>;

export const clientHistoryOrderItemSchema = z.object({
  id: uuid,
  product_id: uuid,
  name: z.string(),
  quantity: int,
  unit_price_cents: int,
  missing_report: clientMissingReportSchema.nullable(),
});
export type ClientHistoryOrderItem = z.infer<typeof clientHistoryOrderItemSchema>;

export const clientHistoryOrderSchema = z.object({
  public_id: uuid,
  daily_number: int,
  status: orderStatusSchema,
  source: z.enum(["qr", "staff", "test"]),
  tab_id: uuid.nullable(),
  tab_number: int.nullable(),
  tab_label: z.string().nullable(),
  is_mine: z.boolean(),
  total_cents: int,
  created_at: timestamp,
  accepted_at: timestamp.nullable(),
  delivered_at: timestamp.nullable(),
  cancelled_at: timestamp.nullable(),
  cancel_reason: z.string().nullable(),
  cancelled_by: cancelledBySchema.nullable(),
  items: z.array(clientHistoryOrderItemSchema),
});
export type ClientHistoryOrder = z.infer<typeof clientHistoryOrderSchema>;

export const clientSessionTabSchema = z.object({
  id: uuid,
  tab_number: int,
  label: z.string().nullable(),
  is_mine: z.boolean(),
  opened_at: timestamp,
  closed_at: timestamp.nullable(),
  orders_count: int,
  total_cents: int,
});
export type ClientSessionTab = z.infer<typeof clientSessionTabSchema>;

export const clientOpenCallSchema = z.object({
  id: uuid,
  kind: serviceCallKindSchema,
  tab_id: uuid.nullable(),
  tab_number: int.nullable(),
  tab_label: z.string().nullable(),
  is_mine: z.boolean(),
  created_at: timestamp,
});
export type ClientOpenCall = z.infer<typeof clientOpenCallSchema>;

export const tableClientHistoryOkSchema = z.object({
  ok: z.literal(true),
  server_time: timestamp,
  table_number: int,
  service_fee_percent: z.number(),
  session: z
    .object({
      id: uuid,
      opened_at: timestamp,
      orders_count: int,
      total_cents: int,
    })
    .nullable(),
  my_tab: z
    .object({
      id: uuid,
      tab_number: int,
      label: z.string().nullable(),
      opened_at: timestamp,
      orders_count: int,
      total_cents: int,
    })
    .nullable(),
  tabs: z.array(clientSessionTabSchema),
  orders: z.array(clientHistoryOrderSchema),
  open_calls: z.array(clientOpenCallSchema),
});
export type TableClientHistoryOk = z.infer<typeof tableClientHistoryOkSchema>;

export const tableClientHistoryResultSchema = z.union([
  tableClientHistoryOkSchema,
  mesaInvalidaSemBloqueioSchema,
]);
export type TableClientHistoryResult = z.infer<typeof tableClientHistoryResultSchema>;

export const reportMissingItemsResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    created_count: int,
    already_open_count: int,
    report_ids: z.array(uuid),
  }),
  z.object({ ok: z.literal(false), code: z.literal("parametros_ausentes") }),
  mesaInvalidaSemBloqueioSchema,
  z.object({ ok: z.literal(false), code: z.literal("nota_longa") }),
  z.object({
    ok: z.literal(false),
    code: z.literal("itens_invalidos"),
    reason: z.enum([
      "itens_formato",
      "lista_vazia",
      "muitos_itens",
      "item_invalido",
      "quantidade_invalida",
      "itens_repetidos",
    ]),
  }),
  naoEncontradoSchema,
  z.object({ ok: z.literal(false), code: z.literal("comanda_fechada") }),
  z.object({ ok: z.literal(false), code: z.literal("pedido_cancelado") }),
  z.object({ ok: z.literal(false), code: z.literal("ficha_fechada") }),
  z.object({ ok: z.literal(false), code: z.literal("muitos_avisos") }),
]);
export type ReportMissingItemsResult = z.infer<typeof reportMissingItemsResultSchema>;

export const setClientTabLabelResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    tab_id: uuid,
    tab_number: int,
    label: z.string().nullable(),
  }),
  z.object({
    ok: z.literal(false),
    code: z.literal("pedido_invalido"),
    reason: z.literal("parametros_ausentes"),
  }),
  z.object({ ok: z.literal(false), code: z.literal("apelido_longo") }),
  mesaInvalidaSemBloqueioSchema,
  z.object({ ok: z.literal(false), code: z.literal("ficha_nao_encontrada") }),
]);
export type SetClientTabLabelResult = z.infer<typeof setClientTabLabelResultSchema>;
