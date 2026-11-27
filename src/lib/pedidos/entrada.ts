import { z } from "zod";
import { missingItemReasonSchema, serviceCallKindSchema } from "./contratos";

/**
 * Corpo das requisições. Estes schemas só garantem FORMA e tipo (texto, uuid, inteiro) e põem tetos
 * grosseiros contra abuso. Os limites de negócio (1 a 20 por bebida, até 15 bebidas, observação
 * de 140 caracteres) ficam SÓ no banco (place_order), que é a fonte única e devolve a recusa com
 * texto próprio (pedido_invalido: quantidade_invalida, muitas_bebidas, observacao_longa...).
 *
 * Campos desconhecidos são descartados (o Zod "strip"): só product_id e quantity seguem para o
 * banco, nunca um preço enviado pelo celular.
 *
 * Os ids usam z.guid() (formato 8-4-4-4-12 em hexadecimal): é o que o Postgres aceita, sem exigir
 * uma versão de UUID específica.
 */

const guid = z.guid();

export const placeOrderBodySchema = z.object({
  token: z.string().max(64),
  client_id: guid,
  idempotency_key: guid,
  items: z
    .array(z.object({ product_id: guid, quantity: z.number().int().min(-1000).max(1000) }))
    .max(100),
  note: z.string().max(1000).nullish(),
});
export type PlaceOrderBody = z.infer<typeof placeOrderBodySchema>;

export const cancelBodySchema = z.object({ client_id: guid });

export const serviceCallBodySchema = z.object({
  token: z.string().max(64),
  client_id: guid,
  kind: serviceCallKindSchema,
});

export const reportMissingItemsBodySchema = z.object({
  token: z.string().max(64),
  client_id: guid,
  order_public_id: guid,
  items: z
    .array(z.object({ order_item_id: guid, missing_quantity: z.number().int().min(1).max(20) }))
    .min(1)
    .max(15),
  reason: missingItemReasonSchema.default("missing"),
  note: z.string().max(200).nullish(),
});
export type ReportMissingItemsBody = z.infer<typeof reportMissingItemsBodySchema>;

export const setTabLabelBodySchema = z.object({
  token: z.string().max(64),
  client_id: guid,
  label: z.string().max(60).nullable(),
});
export type SetTabLabelBody = z.infer<typeof setTabLabelBodySchema>;

export const orderIdSchema = guid;
