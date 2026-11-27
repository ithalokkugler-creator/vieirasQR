import { z } from "zod";

/**
 * Contratos das 17 funções de banco da gestão (migrações 20261119100200 e 20261119100300). Todas
 * devolvem jsonb: `{ ok: true, ... }` ou `{ ok: false, code, ... }`. Mesmo padrão de
 * src/lib/balcao/contratos.ts: o que fugir destes schemas é erro INTERNO (servico.ts), nunca algo que
 * a tela mostre. Sem "strict": campo a mais que o banco passe a devolver não quebra a gestão.
 *
 * Os limites de negócio (40 caracteres no nome, preço máximo etc.) ficam no banco, que é quem manda;
 * as constantes abaixo só espelham esses números para a tela mostrar contador e para o Zod das ações
 * recusar cedo o que o banco recusaria de qualquer jeito.
 */

const uuid = z.guid();

export const LIMITES = {
  nomeBebida: 40,
  descricaoBebida: 80,
  nomeCategoria: 30,
  aviso: 80,
  creditoFoto: 200,
  origemFoto: 500,
  precoMaximoCentavos: 500_000,
  lugaresMaximo: 30,
} as const;

export const ICONES_CATEGORIA = [
  "beer",
  "tap",
  "cocktail",
  "shot",
  "wine",
  "soda",
  "juice",
  "water",
  "coffee",
  "energy",
  "other",
] as const;

/** Todo código de recusa que as funções da gestão devolvem. */
export const CODIGOS_RECUSA = [
  "sem_permissao",
  "somente_dono",
  "acesso_nao_liberado",
  "parametros_ausentes",
  "nao_encontrado",
  "nome_vazio",
  "nome_longo",
  "nome_repetido",
  "descricao_longa",
  "preco_invalido",
  "categoria_invalida",
  "icone_invalido",
  "credito_longo",
  "origem_invalida",
  "lista_desatualizada",
  "categoria_com_bebidas",
  "arquivo_invalido",
  "arquivo_ausente",
  "aviso_longo",
  "aviso_vazio",
  "lugares_invalidos",
  "limite_de_mesas",
  "pedidos_abertos",
  "horario_invalido",
  "horario_sem_dias",
] as const;
export type CodigoRecusa = (typeof CODIGOS_RECUSA)[number];

export const recusaSchema = z.object({
  ok: z.literal(false),
  code: z.enum(CODIGOS_RECUSA),
  /** categoria_com_bebidas: quantas bebidas ainda estão nela. */
  products: z.number().int().optional(),
  /** pedidos_abertos: pedidos esperando ou em preparo na mesa. */
  open_orders: z.number().int().optional(),
});
export type RecusaGestao = z.infer<typeof recusaSchema>;

function resultado<S extends z.ZodType>(sucesso: S) {
  return z.union([sucesso, recusaSchema]);
}

const mudou = { ok: z.literal(true), changed: z.boolean() } as const;

// ---------------------------------------------------------------------------------------
// categorias
// ---------------------------------------------------------------------------------------
export const createCategoryResultSchema = resultado(
  z.object({ ok: z.literal(true), id: uuid, name: z.string(), sort_order: z.number().int() }),
);
export const updateCategoryResultSchema = resultado(
  z.object({ ...mudou, id: uuid, name: z.string() }),
);
export const reorderCategoriesResultSchema = resultado(z.object({ ...mudou }));
export const archiveCategoryResultSchema = resultado(
  z.object({ ...mudou, id: uuid, name: z.string() }),
);

// ---------------------------------------------------------------------------------------
// bebidas
// ---------------------------------------------------------------------------------------
export const createProductResultSchema = resultado(
  z.object({ ok: z.literal(true), id: uuid, name: z.string(), sort_order: z.number().int() }),
);
export const updateProductResultSchema = resultado(
  z.object({ ...mudou, id: uuid, name: z.string() }),
);
export const archiveProductResultSchema = resultado(
  z.object({ ...mudou, id: uuid, name: z.string() }),
);
export const reorderProductsResultSchema = resultado(z.object({ ...mudou }));
export const setProductAvailableResultSchema = resultado(
  z.object({ ...mudou, id: uuid, name: z.string(), is_available: z.boolean() }),
);
export const setProductImageResultSchema = resultado(
  z.object({
    ...mudou,
    id: uuid,
    name: z.string(),
    image_thumb_path: z.string().nullable(),
    image_full_path: z.string().nullable(),
    old_thumb_path: z.string().nullable(),
    old_full_path: z.string().nullable(),
  }),
);

// ---------------------------------------------------------------------------------------
// aviso e funcionamento
// ---------------------------------------------------------------------------------------
export const setNoticeResultSchema = resultado(
  z.object({ ...mudou, notice_text: z.string().nullable(), notice_active: z.boolean() }),
);
export const setOrderingEnabledResultSchema = resultado(
  z.object({ ...mudou, ordering_enabled: z.boolean() }),
);

export const DIAS_DA_SEMANA = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DiaDaSemana = (typeof DIAS_DA_SEMANA)[number];

const hora = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
export const faixaSchema = z.object({ open: hora, close: hora });
export type Faixa = z.infer<typeof faixaSchema>;

/** Horário por dia da semana; dia sem chave (ou lista vazia) = fechado. Nulo = sempre aberto. */
export const horarioSchema = z
  .object({
    mon: z.array(faixaSchema).max(3),
    tue: z.array(faixaSchema).max(3),
    wed: z.array(faixaSchema).max(3),
    thu: z.array(faixaSchema).max(3),
    fri: z.array(faixaSchema).max(3),
    sat: z.array(faixaSchema).max(3),
    sun: z.array(faixaSchema).max(3),
  })
  .partial();
export type Horario = z.infer<typeof horarioSchema>;

export const setOpeningHoursResultSchema = resultado(
  z.object({ ...mudou, opening_hours: horarioSchema.nullable() }),
);

// ---------------------------------------------------------------------------------------
// mesas
// ---------------------------------------------------------------------------------------
export const FORMAS_DE_MESA = ["round", "square", "rect"] as const;

export const createTableResultSchema = resultado(
  z.object({
    ok: z.literal(true),
    id: uuid,
    number: z.number().int(),
    seats: z.number().int(),
    shape: z.enum(FORMAS_DE_MESA),
    qr_token: z.string(),
  }),
);
export const updateTableSeatsResultSchema = resultado(
  z.object({ ...mudou, id: uuid, number: z.number().int(), seats: z.number().int() }),
);
export const setTableActiveResultSchema = resultado(
  z.object({ ...mudou, id: uuid, number: z.number().int(), active: z.boolean() }),
);
export const regenerateTableTokenResultSchema = resultado(
  z.object({ ok: z.literal(true), id: uuid, number: z.number().int(), qr_token: z.string() }),
);

export type CreateCategoryResult = z.infer<typeof createCategoryResultSchema>;
export type UpdateCategoryResult = z.infer<typeof updateCategoryResultSchema>;
export type ReorderCategoriesResult = z.infer<typeof reorderCategoriesResultSchema>;
export type ArchiveCategoryResult = z.infer<typeof archiveCategoryResultSchema>;
export type CreateProductResult = z.infer<typeof createProductResultSchema>;
export type UpdateProductResult = z.infer<typeof updateProductResultSchema>;
export type ArchiveProductResult = z.infer<typeof archiveProductResultSchema>;
export type ReorderProductsResult = z.infer<typeof reorderProductsResultSchema>;
export type SetProductAvailableResult = z.infer<typeof setProductAvailableResultSchema>;
export type SetProductImageResult = z.infer<typeof setProductImageResultSchema>;
export type SetNoticeResult = z.infer<typeof setNoticeResultSchema>;
export type SetOrderingEnabledResult = z.infer<typeof setOrderingEnabledResultSchema>;
export type SetOpeningHoursResult = z.infer<typeof setOpeningHoursResultSchema>;
export type CreateTableResult = z.infer<typeof createTableResultSchema>;
export type UpdateTableSeatsResult = z.infer<typeof updateTableSeatsResultSchema>;
export type SetTableActiveResult = z.infer<typeof setTableActiveResultSchema>;
export type RegenerateTableTokenResult = z.infer<typeof regenerateTableTokenResultSchema>;
