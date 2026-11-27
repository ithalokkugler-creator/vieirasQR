import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  archiveCategoryResultSchema,
  archiveProductResultSchema,
  CODIGOS_RECUSA,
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
} from "@/lib/gestao/contratos";
import { caminhosDaFoto } from "@/lib/gestao/foto";
import { createDb, type Session, type TestDb } from "./helpers/db";
import { BALCAO_ID, DONO_ID, VIEIRAS_ID } from "./helpers/fixtures";

/**
 * Os contratos Zod de src/lib/gestao/contratos.ts contra o que o BANCO devolve de verdade (PGlite com as
 * migrações): se uma função mudar o formato, este teste e o serviço de servidor quebram juntos.
 */

let db: TestDb;
beforeAll(async () => {
  db = await createDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

async function become(s: Session, who: string) {
  await s.exec("reset role");
  await s.rows("select set_config('request.jwt.claims', '', true)");
  if (who === "postgres") return;
  await s.exec("set local role authenticated");
  await s.rows("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: who, role: "authenticated" }),
  ]);
}
async function call(s: Session, who: string, sql: string, params: unknown[] = []) {
  await become(s, who);
  return (await s.first<{ r: unknown }>(`select ${sql} as r`, params))!.r;
}
function confere<S extends z.ZodType>(schema: S, valor: unknown): z.output<S> {
  const r = schema.safeParse(valor);
  expect(r.success, JSON.stringify([valor, r.success ? null : r.error.issues])).toBe(true);
  return (r as { data: z.output<S> }).data;
}

describe("contratos x banco", () => {
  it("sucesso e recusa de cada uma das 17 funções passam pelo contrato", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const S = BALCAO_ID;
      const D = DONO_ID;
      // Sem delegação, BALCAO_ID recebe acesso_nao_liberado no cardápio (exceto set_product_available)
      const semDelegacao = confere(
        createCategoryResultSchema,
        await call(s, S, "public.create_category('Bloqueada')"),
      );
      expect(semDelegacao).toEqual({ ok: false, code: "acesso_nao_liberado" });

      const cat = (await call(s, D, "public.create_category('Petiscos', 'beer')")) as {
        id: string;
      };
      confere(createCategoryResultSchema, cat);
      confere(createCategoryResultSchema, await call(s, D, "public.create_category('')"));
      confere(
        updateCategoryResultSchema,
        await call(s, D, "public.update_category($1::uuid, 'Petiscos 2')", [cat.id]),
      );
      confere(
        updateCategoryResultSchema,
        await call(s, D, "public.update_category($1::uuid, 'X')", [randomUUID()]),
      );

      await become(s, "postgres");
      const ids = (
        await s.rows<{ id: string }>(
          "select id from public.categories where restaurant_id = $1 and archived_at is null order by sort_order",
          [VIEIRAS_ID],
        )
      ).map((r) => r.id);
      confere(
        reorderCategoriesResultSchema,
        await call(s, D, "public.reorder_categories($1::uuid[])", [[...ids].reverse()]),
      );
      confere(
        reorderCategoriesResultSchema,
        await call(s, D, "public.reorder_categories($1::uuid[])", [[]]),
      );

      const prod = (await call(
        s,
        D,
        "public.create_product($1::uuid, 'Batata', 'Porção', 2500, false, true, true, 'foto própria', 'https://x.com/a')",
        [cat.id],
      )) as { id: string };
      confere(createProductResultSchema, prod);
      confere(
        createProductResultSchema,
        await call(s, D, "public.create_product($1::uuid, 'Batata', null, 0)", [cat.id]),
      );
      confere(
        updateProductResultSchema,
        await call(
          s,
          D,
          "public.update_product($1::uuid, $2::uuid, 'Batata média', null, 2600, false, true, true)",
          [prod.id, cat.id],
        ),
      );
      confere(
        updateProductResultSchema,
        await call(
          s,
          D,
          "public.update_product($1::uuid, $2::uuid, 'X', null, 0, false, true, true)",
          [prod.id, cat.id],
        ),
      );
      // set_product_available continua liberada para BALCAO_ID sem delegação
      confere(
        setProductAvailableResultSchema,
        await call(s, S, "public.set_product_available($1::uuid, false)", [prod.id]),
      );
      confere(
        reorderProductsResultSchema,
        await call(s, D, "public.reorder_products($1::uuid, $2::uuid[])", [cat.id, [prod.id]]),
      );
      confere(
        reorderProductsResultSchema,
        await call(s, D, "public.reorder_products($1::uuid, $2::uuid[])", [cat.id, []]),
      );

      const { miniatura, cheia } = caminhosDaFoto(VIEIRAS_ID, prod.id);
      await become(s, "postgres");
      for (const nome of [miniatura, cheia]) {
        await s.exec(`insert into storage.objects (bucket_id, name) values ('bebidas', '${nome}')`);
      }
      const foto = confere(
        setProductImageResultSchema,
        await call(s, D, "public.set_product_image($1::uuid, $2, $3)", [prod.id, miniatura, cheia]),
      );
      expect(foto).toMatchObject({ ok: true, changed: true });
      confere(
        setProductImageResultSchema,
        await call(s, D, "public.set_product_image($1::uuid, null, null)", [prod.id]),
      );
      confere(
        setProductImageResultSchema,
        await call(s, D, "public.set_product_image($1::uuid, 'x', 'y')", [prod.id]),
      );

      confere(
        archiveProductResultSchema,
        await call(s, D, "public.archive_product($1::uuid)", [prod.id]),
      );
      confere(
        archiveProductResultSchema,
        await call(s, D, "public.archive_product($1::uuid)", [randomUUID()]),
      );
      confere(
        archiveCategoryResultSchema,
        await call(s, D, "public.archive_category($1::uuid)", [cat.id]),
      );
      confere(
        archiveCategoryResultSchema,
        await call(s, D, "public.archive_category($1::uuid)", [ids[0]]),
      );

      confere(setNoticeResultSchema, await call(s, D, "public.set_notice('Happy hour', true)"));
      confere(setNoticeResultSchema, await call(s, D, "public.set_notice(null, true)"));
      confere(setNoticeResultSchema, await call(s, S, "public.set_notice('Bloqueado', true)"));

      const mesa = (await call(s, D, "public.create_table(6, 'rect')")) as { id: string };
      confere(createTableResultSchema, mesa);
      confere(createTableResultSchema, await call(s, D, "public.create_table(99)"));
      confere(
        updateTableSeatsResultSchema,
        await call(s, D, "public.update_table_seats($1::uuid, 8)", [mesa.id]),
      );
      confere(
        updateTableSeatsResultSchema,
        await call(s, D, "public.update_table_seats($1::uuid, 0)", [mesa.id]),
      );
      confere(
        setTableActiveResultSchema,
        await call(s, D, "public.set_table_active($1::uuid, false)", [mesa.id]),
      );
      confere(
        regenerateTableTokenResultSchema,
        await call(s, D, "public.regenerate_table_token($1::uuid)", [mesa.id]),
      );
      confere(
        regenerateTableTokenResultSchema,
        await call(s, S, "public.regenerate_table_token($1::uuid)", [mesa.id]),
      );

      confere(
        setOrderingEnabledResultSchema,
        await call(s, D, "public.set_ordering_enabled(false)"),
      );
      confere(
        setOpeningHoursResultSchema,
        await call(s, D, "public.set_opening_hours($1::jsonb)", [
          JSON.stringify({ fri: [{ open: "18:00", close: "03:00" }] }),
        ]),
      );
      confere(setOpeningHoursResultSchema, await call(s, D, "public.set_opening_hours(null)"));
      confere(
        setOpeningHoursResultSchema,
        await call(s, D, "public.set_opening_hours($1::jsonb)", [JSON.stringify({ mon: [] })]),
      );
    });
  });

  it("todo código de recusa que as migrações usam está na lista do contrato (e vice-versa não sobra código morto)", async () => {
    const fontes = (
      await db.admin.rows<{ src: string }>(`
      select pg_get_functiondef(p.oid) as src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in (
        'create_category','update_category','reorder_categories','archive_category','create_product',
        'update_product','archive_product','reorder_products','set_product_available','set_product_image',
        'set_notice','create_table','update_table_seats','set_table_active','regenerate_table_token',
        'set_ordering_enabled','set_opening_hours')`)
    )
      .map((r) => r.src)
      .join("\n");
    const usados = new Set([...fontes.matchAll(/'code', '([a-z_]+)'/g)].map((m) => m[1]));
    for (const codigo of usados) expect(CODIGOS_RECUSA, codigo).toContain(codigo);
    for (const codigo of CODIGOS_RECUSA) expect([...usados], codigo).toContain(codigo);
  });
});
