import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import type { Database } from "@/lib/database.types";
import {
  archiveCategoryResultSchema,
  archiveProductResultSchema,
  createCategoryResultSchema,
  createProductResultSchema,
  createTableResultSchema,
  regenerateTableTokenResultSchema,
  reorderCategoriesResultSchema,
  reorderProductsResultSchema,
  setNoticeResultSchema,
  setOpeningHoursResultSchema,
  setOrderingEnabledResultSchema,
  setProductAvailableResultSchema,
  setProductImageResultSchema,
  setTableActiveResultSchema,
  updateCategoryResultSchema,
  updateProductResultSchema,
  updateTableSeatsResultSchema,
  type Horario,
} from "./contratos";

/**
 * Cliente das funções de banco da gestão. Cada método chama UMA função (RPC) COM A SESSÃO DO
 * FUNCIONÁRIO (cliente do usuário, nunca a chave secret: as mudanças ficam na auditoria com quem
 * fez, e `service_role` nem tem permissão de executá-las) e devolve o resultado já validado pelo
 * contrato (contratos.ts). Mesmo desenho de src/lib/balcao/servico.ts:
 *   - recusa de negócio ({ ok: false, code }): volta como valor, para a ação traduzir em mensagem;
 *   - qualquer outra coisa (erro do banco, rede, resposta fora do contrato): lança
 *     GestaoInternalError depois de registrar o detalhe no log (sem dado do restaurante).
 */

export type GestaoRpcName =
  | "create_category"
  | "update_category"
  | "reorder_categories"
  | "archive_category"
  | "create_product"
  | "update_product"
  | "archive_product"
  | "reorder_products"
  | "set_product_available"
  | "set_product_image"
  | "set_notice"
  | "create_table"
  | "update_table_seats"
  | "set_table_active"
  | "regenerate_table_token"
  | "set_ordering_enabled"
  | "set_opening_hours";

export type GestaoRpcCall = (
  fn: GestaoRpcName,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;

export class GestaoInternalError extends Error {
  constructor(
    message: string,
    readonly fn: GestaoRpcName,
  ) {
    super(message);
    this.name = "GestaoInternalError";
  }
}

export type DadosDaBebida = {
  categoryId: string;
  name: string;
  description?: string | null;
  priceCents: number;
  isAlcoholic: boolean;
  isFeatured: boolean;
  isAvailable: boolean;
  imageCredit?: string | null;
  imageSourceUrl?: string | null;
};

function argumentosDaBebida(d: DadosDaBebida) {
  return {
    p_category_id: d.categoryId,
    p_name: d.name,
    p_description: d.description ?? null,
    p_price_cents: d.priceCents,
    p_is_alcoholic: d.isAlcoholic,
    p_is_featured: d.isFeatured,
    p_is_available: d.isAvailable,
    p_image_credit: d.imageCredit ?? null,
    p_image_source_url: d.imageSourceUrl ?? null,
  };
}

export function createGestaoService(call: GestaoRpcCall) {
  async function run<S extends z.ZodType>(
    fn: GestaoRpcName,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.output<S>> {
    let response: Awaited<ReturnType<GestaoRpcCall>>;
    try {
      response = await call(fn, args);
    } catch (error) {
      console.error(`[gestao] ${fn}: falha ao chamar o banco`, error);
      throw new GestaoInternalError("falha ao chamar o banco", fn);
    }

    if (response.error) {
      console.error(
        `[gestao] ${fn}: erro do banco (${response.error.code ?? "sem código"}): ${response.error.message}`,
      );
      throw new GestaoInternalError("erro do banco", fn);
    }

    const parsed = schema.safeParse(response.data);
    if (!parsed.success) {
      // Só o tipo de cada problema e os rótulos ok/code (textos fixos do contrato).
      const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.code}`);
      console.error(
        `[gestao] ${fn}: resposta fora do contrato (${problems.join("; ")})${rotulos(response.data)}`,
      );
      throw new GestaoInternalError("resposta fora do contrato", fn);
    }
    return parsed.data;
  }

  return {
    createCategory: (name: string, icon?: string | null) =>
      run("create_category", { p_name: name, p_icon: icon ?? null }, createCategoryResultSchema),
    updateCategory: (id: string, name: string, icon?: string | null) =>
      run(
        "update_category",
        { p_id: id, p_name: name, p_icon: icon ?? null },
        updateCategoryResultSchema,
      ),
    reorderCategories: (ids: string[]) =>
      run("reorder_categories", { p_ids: ids }, reorderCategoriesResultSchema),
    archiveCategory: (id: string) =>
      run("archive_category", { p_id: id }, archiveCategoryResultSchema),

    createProduct: (dados: DadosDaBebida) =>
      run("create_product", argumentosDaBebida(dados), createProductResultSchema),
    updateProduct: (id: string, dados: DadosDaBebida) =>
      run("update_product", { p_id: id, ...argumentosDaBebida(dados) }, updateProductResultSchema),
    archiveProduct: (id: string) =>
      run("archive_product", { p_id: id }, archiveProductResultSchema),
    reorderProducts: (categoryId: string, ids: string[]) =>
      run(
        "reorder_products",
        { p_category_id: categoryId, p_ids: ids },
        reorderProductsResultSchema,
      ),
    setProductAvailable: (id: string, available: boolean) =>
      run(
        "set_product_available",
        { p_id: id, p_available: available },
        setProductAvailableResultSchema,
      ),
    setProductImage: (productId: string, thumbPath: string | null, fullPath: string | null) =>
      run(
        "set_product_image",
        { p_product_id: productId, p_thumb_path: thumbPath, p_full_path: fullPath },
        setProductImageResultSchema,
      ),

    setNotice: (text: string | null, active: boolean) =>
      run("set_notice", { p_text: text, p_active: active }, setNoticeResultSchema),

    createTable: (seats = 4, shape: "round" | "square" | "rect" = "square") =>
      run("create_table", { p_seats: seats, p_shape: shape }, createTableResultSchema),
    updateTableSeats: (tableId: string, seats: number) =>
      run(
        "update_table_seats",
        { p_table_id: tableId, p_seats: seats },
        updateTableSeatsResultSchema,
      ),
    setTableActive: (tableId: string, active: boolean) =>
      run(
        "set_table_active",
        { p_table_id: tableId, p_active: active },
        setTableActiveResultSchema,
      ),
    regenerateTableToken: (tableId: string) =>
      run("regenerate_table_token", { p_table_id: tableId }, regenerateTableTokenResultSchema),

    setOrderingEnabled: (enabled: boolean) =>
      run("set_ordering_enabled", { p_enabled: enabled }, setOrderingEnabledResultSchema),
    setOpeningHours: (hours: Horario | null) =>
      run("set_opening_hours", { p_hours: hours }, setOpeningHoursResultSchema),
  };
}

export type GestaoService = ReturnType<typeof createGestaoService>;

/** Liga o serviço a um cliente Supabase do USUÁRIO (servidor). */
export function rpcDoUsuario(client: SupabaseClient<Database>): GestaoRpcCall {
  return async (fn, args) => {
    const { data, error } = await client.rpc(fn as never, args as never);
    return { data, error: error ? { message: error.message, code: error.code } : null };
  };
}

/** ok/code da resposta, se forem os textos curtos de sempre; senão, nada. */
function rotulos(data: unknown): string {
  if (typeof data !== "object" || data === null) return ` [${typeof data}]`;
  const record = data as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["ok", "code"] as const) {
    const value = record[key];
    if (typeof value === "boolean" || (typeof value === "string" && /^[a-z_]{1,40}$/.test(value))) {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return parts.length ? ` [${parts.join(" ")}]` : "";
}
