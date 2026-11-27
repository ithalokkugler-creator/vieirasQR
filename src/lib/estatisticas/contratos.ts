import { z } from "zod";

/**
 * Contratos das funções de estatística do banco (migração 20261120100000): `stats_report` e
 * `stats_export`. Devolvem jsonb: `{ ok: true, ... }` ou `{ ok: false, code }`. Mesmo padrão dos
 * contratos do balcão e da gestão: o que fugir destes schemas é erro INTERNO (servidor.ts).
 * Sem "strict": campo a mais que o banco passe a devolver não quebra a tela.
 */

const int = z.number().int();
const intOuNulo = int.nullable();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CODIGOS_DE_RECUSA = [
  "sem_permissao",
  "somente_dono",
  "parametros_ausentes",
  "periodo_invalido",
  "periodo_longo",
  "muitas_linhas",
] as const;
export type CodigoDeRecusa = (typeof CODIGOS_DE_RECUSA)[number];

export const recusaSchema = z.object({
  ok: z.literal(false),
  code: z.enum(CODIGOS_DE_RECUSA),
});

const numerosSchema = z.object({
  drinks: int,
  sales_cents: int,
  sales_qr_cents: int,
  sales_staff_cents: int,
  orders: int,
  orders_qr: int,
  orders_staff: int,
  avg_deliver_s: intOuNulo,
  cancelled: int,
});
export type Numeros = z.infer<typeof numerosSchema>;

const produtoVendidoSchema = z.object({
  product_id: z.guid(),
  name: z.string(),
  image_thumb_path: z.string().nullable(),
  quantity: int,
  value_cents: int,
});
export type ProdutoVendido = z.infer<typeof produtoVendidoSchema>;

const chamadoPorTipoSchema = z.object({
  count: int,
  resolved: int,
  avg_resolve_s: intOuNulo,
});

export const relatorioSchema = z.object({
  ok: z.literal(true),
  period: z.object({
    from: dia,
    to: dia,
    days: int,
    previous_from: dia,
    previous_to: dia,
  }),
  restaurant: z.object({
    timezone: z.string(),
    business_day_cutoff: z.string(),
    cutoff_hour: int,
    late_after_s: int,
  }),
  overview: z.object({ current: numerosSchema, previous: numerosSchema }),
  by_day: z.array(z.object({ day: dia, drinks: int, sales_cents: int, orders: int })),
  top_by_quantity: z.array(produtoVendidoSchema),
  top_by_value: z.array(produtoVendidoSchema),
  least_sold: z.array(
    z.object({
      product_id: z.guid(),
      name: z.string(),
      image_thumb_path: z.string().nullable(),
      quantity: int,
    }),
  ),
  by_hour: z.array(z.object({ dow: int.min(0).max(6), hour: int.min(0).max(23), drinks: int })),
  by_table: z.array(
    z.object({
      table_number: int,
      orders: int,
      sessions: int.optional(),
      tabs: int.optional(),
      drinks: int,
      value_cents: int,
    }),
  ),
  by_category: z.array(
    z.object({ category_id: z.guid(), name: z.string(), drinks: int, value_cents: int }),
  ),
  service: z.object({
    delivered: int,
    avg_accept_s: intOuNulo,
    avg_deliver_s: intOuNulo,
    late: int,
    late_after_s: int,
    cancelled: int,
    cancelled_by_client: int,
    cancelled_by_staff: int,
    cancel_reasons: z.array(
      z.object({
        cancelled_by: z.enum(["client", "staff"]).nullable(),
        reason: z.string().nullable(),
        count: int,
      }),
    ),
  }),
  ticket: z.object({
    orders: int,
    sales_cents: int,
    per_order_cents: intOuNulo,
    sessions: int,
    per_session_cents: intOuNulo,
    tabs: int.optional(),
    per_tab_cents: intOuNulo.optional(),
    avg_tabs_per_session: z.number().nullable().optional(),
    shared_sessions: int.optional(),
  }),
  calls: z.object({
    total: int,
    open: int,
    waiter: chamadoPorTipoSchema,
    bill: chamadoPorTipoSchema,
  }),
  missing_reports: z
    .object({
      total: int,
      open: int,
      resolved: int,
      missing_count: int,
      wrong_item_count: int,
      avg_resolve_s: intOuNulo,
      top_products: z.array(
        z.object({
          product_id: z.guid(),
          name: z.string(),
          image_thumb_path: z.string().nullable(),
          reports: int,
          missing_quantity: int,
        }),
      ),
    })
    .optional(),
});
export type Relatorio = z.infer<typeof relatorioSchema>;

export const resultadoDoRelatorioSchema = z.union([relatorioSchema, recusaSchema]);

export const linhaDaPlanilhaSchema = z.object({
  order_number: int,
  day: dia,
  created_at_local: z.string(),
  table_number: z.number().int().nullable(),
  session_code: z.string().nullable().optional(),
  tab_label: z.string().optional(),
  source: z.enum(["qr", "staff", "test"]),
  product_name: z.string(),
  category: z.string().nullable(),
  quantity: int,
  unit_price_cents: int,
  total_cents: int,
  deliver_s: intOuNulo,
});
export type LinhaDaPlanilha = z.infer<typeof linhaDaPlanilhaSchema>;

export const resultadoDaPlanilhaSchema = z.union([
  z.object({ ok: z.literal(true), rows: z.array(linhaDaPlanilhaSchema) }),
  recusaSchema,
]);
