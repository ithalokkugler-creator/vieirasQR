import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  createVieirasOrder,
  DONO_ID,
  OUTRO_DONO_ID,
  OUTRO_FUNC_ID,
  OUTRO_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

/**
 * Gestão (etapa 4, CP1): funções de cardápio, aviso, mesas e funcionamento, os limites no banco, a
 * auditoria, o aviso em tempo real do balcão e as policies do Storage das fotos (bucket "bebidas").
 * Quem chama cada função: funcionário ativo (cardápio e aviso), dono (mesas e funcionamento). Funcionário
 * de outro restaurante, inativo, anon e service_role também são testados.
 */

type Res = {
  ok: boolean;
  code?: string;
  changed?: boolean;
  id?: string;
  [key: string]: unknown;
};

let db: TestDb;
let cervejas: string; // categoria do Vieiras
let drinks: string;
let brahma: string; // bebida do Vieiras
const outroProduto = "d0000000-0000-4000-8000-000000000001";
const outraCategoria = "c0000000-0000-4000-8000-000000000001";
const outraMesa = "f0000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  cervejas = (await db.admin.first<{ id: string }>(
    "select id from public.categories where restaurant_id = $1 and name = 'Cervejas'",
    [VIEIRAS_ID],
  ))!.id;
  drinks = (await db.admin.first<{ id: string }>(
    "select id from public.categories where restaurant_id = $1 and name = 'Drinks'",
    [VIEIRAS_ID],
  ))!.id;
  brahma = (await db.admin.first<{ id: string }>(
    "select id from public.products where restaurant_id = $1 and name = 'Brahma 600 ml'",
    [VIEIRAS_ID],
  ))!.id;
}, 120_000);
afterAll(async () => {
  await db?.close();
});

async function become(s: Session, who: string) {
  await s.exec("reset role");
  await s.rows("select set_config('request.jwt.claims', '', true)");
  if (who === "postgres") return;
  if (who === "anon" || who === "service_role") {
    await s.exec(`set local role ${who}`);
    await s.rows("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: who }),
    ]);
    return;
  }
  await s.exec("set local role authenticated");
  await s.rows("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: who, role: "authenticated" }),
  ]);
}

async function call(s: Session, who: string, sql: string, params: unknown[] = []): Promise<Res> {
  await become(s, who);
  return (await s.first<{ r: Res }>(`select ${sql} as r`, params))!.r;
}

/** Roda `fn` como postgres numa transação que se desfaz no fim. */
const tx = <T>(fn: (s: Session) => Promise<T>) => db.as({ role: "postgres" }, fn);

const STAFF = BALCAO_ID;
const OWNER = DONO_ID;

async function liberarDelegacao(
  s: Session,
  ownerId: string,
  area: "menu" | "tables_qr" = "menu",
  limparLogs = true,
) {
  const res = await call(s, ownerId, "public.set_staff_delegation($1, true, null)", [area]);
  expect(res.ok).toBe(true);
  if (limparLogs) {
    await become(s, "postgres");
    await s.exec("delete from public.audit_log; delete from realtime.messages;");
  }
}

async function nomeBebidas(s: Session, categoria: string): Promise<string[]> {
  await become(s, "postgres");
  return (
    await s.rows<{ name: string }>(
      "select name from public.products where category_id = $1 and archived_at is null order by sort_order, name",
      [categoria],
    )
  ).map((r) => r.name);
}

// ------------------------------------------------------------------------------------------
describe("quem pode chamar cada função", () => {
  const CARDAPIO = [
    "public.create_category('X')",
    `public.update_category('${randomUUID()}', 'X')`,
    "public.reorder_categories(array[]::uuid[])",
    `public.archive_category('${randomUUID()}')`,
    `public.create_product('${randomUUID()}', 'X', null, 100)`,
    `public.update_product('${randomUUID()}', '${randomUUID()}', 'X', null, 100, false, false, true)`,
    `public.archive_product('${randomUUID()}')`,
    `public.reorder_products('${randomUUID()}', array[]::uuid[])`,
    `public.set_product_available('${randomUUID()}', true)`,
    `public.set_product_image('${randomUUID()}', null, null)`,
    "public.set_notice('x', false)",
  ];
  const MESAS = [
    "public.create_table(4, 'square')",
    `public.update_table_seats('${randomUUID()}', 4)`,
    `public.set_table_active('${randomUUID()}', true)`,
    `public.regenerate_table_token('${randomUUID()}')`,
  ];
  const FUNCIONAMENTO = ["public.set_ordering_enabled(true)", "public.set_opening_hours(null)"];
  const DONO = [...MESAS, ...FUNCIONAMENTO];
  const CARDAPIO_COM_DELEGACAO = CARDAPIO.filter(
    (c) => !c.startsWith("public.set_product_available"),
  );

  it("anon e service_role não executam nenhuma das 17 funções (permission denied)", async () => {
    await tx(async (s) => {
      for (const chamada of [...CARDAPIO, ...DONO]) {
        for (const who of ["anon", "service_role"]) {
          await become(s, who);
          const erro = await s.fails(`select ${chamada}`);
          expect(erro.code, `${who}: ${chamada}`).toBe("42501");
        }
      }
    });
  });

  it("nenhuma função da gestão é executável por PUBLIC", async () => {
    const rows = await db.admin.rows<{ proname: string }>(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('create_category','update_category','reorder_categories','archive_category',
          'create_product','update_product','archive_product','reorder_products','set_product_available',
          'set_product_image','set_notice','create_table','update_table_seats','set_table_active',
          'regenerate_table_token','set_ordering_enabled','set_opening_hours')
        and (has_function_privilege('public', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'))`);
    expect(rows).toEqual([]);
  });

  it("funcionário desativado recebe sem_permissao em tudo", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${STAFF}'`);
      for (const chamada of [...CARDAPIO, ...DONO]) {
        expect(await call(s, STAFF, chamada), chamada).toEqual({
          ok: false,
          code: "sem_permissao",
        });
      }
    });
  });

  it("funcionário comum: sem delegação só muda disponibilidade; cardápio e mesas exigem delegação e funcionamento recebe somente_dono", async () => {
    await tx(async (s) => {
      for (const chamada of [...CARDAPIO_COM_DELEGACAO, ...MESAS]) {
        expect(await call(s, STAFF, chamada), chamada).toEqual({
          ok: false,
          code: "acesso_nao_liberado",
        });
      }
      for (const chamada of FUNCIONAMENTO) {
        expect(await call(s, STAFF, chamada), chamada).toEqual({
          ok: false,
          code: "somente_dono",
        });
      }
      expect(
        (await call(s, STAFF, "public.set_product_available($1::uuid, false)", [brahma])).ok,
      ).toBe(true);

      await liberarDelegacao(s, OWNER, "menu");
      expect((await call(s, STAFF, "public.create_category('Petiscos')")).ok).toBe(true);
      expect((await call(s, STAFF, "public.set_notice('Happy hour até 19h', true)")).ok).toBe(true);
      expect(await call(s, STAFF, "public.create_table(6, 'round')")).toEqual({
        ok: false,
        code: "acesso_nao_liberado",
      });
      for (const chamada of FUNCIONAMENTO) {
        expect(await call(s, STAFF, chamada), chamada).toEqual({
          ok: false,
          code: "somente_dono",
        });
      }

      await liberarDelegacao(s, OWNER, "tables_qr");
      expect((await call(s, STAFF, "public.create_table(6, 'round')")).ok).toBe(true);
      for (const chamada of FUNCIONAMENTO) {
        expect(await call(s, STAFF, chamada), chamada).toEqual({
          ok: false,
          code: "somente_dono",
        });
      }
    });
  });

  it("o dono faz tudo que o funcionário faz e também mesas e funcionamento", async () => {
    await tx(async (s) => {
      expect((await call(s, OWNER, "public.create_category('Petiscos')")).ok).toBe(true);
      expect((await call(s, OWNER, "public.set_notice(null, false)")).ok).toBe(true);
      expect((await call(s, OWNER, "public.create_table(6, 'round')")).ok).toBe(true);
      expect((await call(s, OWNER, "public.set_ordering_enabled(false)")).ok).toBe(true);
    });
  });

  it("funcionário e dono de OUTRO restaurante não alcançam nada do Vieiras (nao_encontrado)", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OUTRO_DONO_ID, "menu");
      for (const who of [OUTRO_FUNC_ID, OUTRO_DONO_ID]) {
        for (const chamada of [
          ["public.update_category($1::uuid, 'Hack')", cervejas],
          ["public.archive_category($1::uuid)", cervejas],
          ["public.archive_product($1::uuid)", brahma],
          ["public.set_product_available($1::uuid, false)", brahma],
          ["public.set_product_image($1::uuid, null, null)", brahma],
          ["public.reorder_products($1::uuid, array[]::uuid[])", cervejas],
        ] as const) {
          expect(await call(s, who, chamada[0], [chamada[1]]), `${who} ${chamada[0]}`).toEqual({
            ok: false,
            code: "nao_encontrado",
          });
        }
        expect(
          await call(
            s,
            who,
            "public.update_product($1::uuid, $2::uuid, 'Hack', null, 100, false, false, true)",
            [brahma, outraCategoria],
          ),
        ).toEqual({ ok: false, code: "nao_encontrado" });
        // categoria do Vieiras como destino de uma bebida do outro restaurante
        expect(
          await call(s, who, "public.create_product($1::uuid, 'Invasora', null, 100)", [cervejas]),
        ).toEqual({ ok: false, code: "categoria_invalida" });
      }
      for (const [chamada, id] of [
        ["public.update_table_seats($1::uuid, 8)", null],
        ["public.set_table_active($1::uuid, false)", null],
        ["public.regenerate_table_token($1::uuid)", null],
      ] as const) {
        const mesa = await (async () => {
          await become(s, "postgres");
          return (await s.first<{ id: string }>(
            "select id from public.tables where restaurant_id = $1 and number = 1",
            [VIEIRAS_ID],
          ))!.id;
        })();
        expect(await call(s, OUTRO_DONO_ID, chamada, [id ?? mesa]), chamada).toEqual({
          ok: false,
          code: "nao_encontrado",
        });
      }
      // nada do Vieiras mudou
      await become(s, "postgres");
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.audit_log where restaurant_id = $1",
          [VIEIRAS_ID],
        ))!.n,
      ).toBe(0);
    });
  });

  it("as funções do outro restaurante agem só no restaurante de quem chama", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OUTRO_DONO_ID, "menu");
      const r = await call(s, OUTRO_FUNC_ID, "public.create_category('Doces')");
      expect(r.ok).toBe(true);
      await become(s, "postgres");
      const row = await s.first<{ restaurant_id: string }>(
        "select restaurant_id from public.categories where id = $1",
        [r.id],
      );
      expect(row!.restaurant_id).toBe(OUTRO_ID);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("categorias", () => {
  it("cria no fim da lista, com ícone padrão, e recusa nome vazio, longo, repetido e ícone ruim", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const r = await call(s, STAFF, "public.create_category('  Petiscos  ')");
      expect(r).toMatchObject({ ok: true, name: "Petiscos", sort_order: 120 });
      await become(s, "postgres");
      expect(
        (await s.first<{ icon: string }>("select icon from public.categories where id = $1", [
          r.id,
        ]))!.icon,
      ).toBe("other");

      expect(await call(s, STAFF, "public.create_category('   ')")).toEqual({
        ok: false,
        code: "nome_vazio",
      });
      expect(await call(s, STAFF, "public.create_category(null)")).toEqual({
        ok: false,
        code: "nome_vazio",
      });
      expect(await call(s, STAFF, `public.create_category('${"a".repeat(31)}')`)).toEqual({
        ok: false,
        code: "nome_longo",
      });
      expect((await call(s, STAFF, `public.create_category('${"a".repeat(30)}')`)).ok).toBe(true);
      expect(await call(s, STAFF, "public.create_category('PETISCOS')")).toEqual({
        ok: false,
        code: "nome_repetido",
      });
      expect(await call(s, STAFF, "public.create_category('Novo', 'foguete')")).toEqual({
        ok: false,
        code: "icone_invalido",
      });
      expect((await call(s, STAFF, "public.create_category('Cervejas')")).code).toBe(
        "nome_repetido",
      );
    });
  });

  it("renomeia, troca o ícone, não repete nome e diz changed=false quando nada muda", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      expect(
        await call(s, STAFF, "public.update_category($1::uuid, 'Cervejas')", [cervejas]),
      ).toMatchObject({ ok: true, changed: false, name: "Cervejas" });
      expect(
        await call(s, STAFF, "public.update_category($1::uuid, 'Cervejas geladas', 'tap')", [
          cervejas,
        ]),
      ).toMatchObject({ ok: true, changed: true, name: "Cervejas geladas" });
      expect(
        await call(s, STAFF, "public.update_category($1::uuid, 'drinks')", [cervejas]),
      ).toEqual({
        ok: false,
        code: "nome_repetido",
      });
      expect(await call(s, STAFF, "public.update_category($1::uuid, '')", [cervejas])).toEqual({
        ok: false,
        code: "nome_vazio",
      });
      expect(
        await call(s, STAFF, "public.update_category($1::uuid, 'X', 'nada')", [cervejas]),
      ).toEqual({ ok: false, code: "icone_invalido" });
      expect(await call(s, STAFF, "public.update_category(null, 'X')")).toEqual({
        ok: false,
        code: "parametros_ausentes",
      });
    });
  });

  it("reordena: a lista precisa ser exatamente o conjunto atual (senão lista_desatualizada)", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      await become(s, "postgres");
      const ids = (
        await s.rows<{ id: string }>(
          "select id from public.categories where restaurant_id = $1 order by sort_order",
          [VIEIRAS_ID],
        )
      ).map((r) => r.id);
      const invertida = [...ids].reverse();
      expect(await call(s, STAFF, "public.reorder_categories($1::uuid[])", [invertida])).toEqual({
        ok: true,
        changed: true,
      });
      await become(s, "postgres");
      const depois = (
        await s.rows<{ id: string }>(
          "select id from public.categories where restaurant_id = $1 order by sort_order",
          [VIEIRAS_ID],
        )
      ).map((r) => r.id);
      expect(depois).toEqual(invertida);
      // mesma ordem de novo: nada mudou
      expect(await call(s, STAFF, "public.reorder_categories($1::uuid[])", [invertida])).toEqual({
        ok: true,
        changed: false,
      });
      // faltando uma, sobrando uma de outro restaurante, repetida: nada muda
      for (const ruim of [
        ids.slice(1),
        [...ids, outraCategoria],
        [...ids.slice(1), ids[1]],
        [...ids.slice(1), randomUUID()],
      ]) {
        expect(await call(s, STAFF, "public.reorder_categories($1::uuid[])", [ruim])).toEqual({
          ok: false,
          code: "lista_desatualizada",
        });
      }
      expect(await call(s, STAFF, "public.reorder_categories(null)")).toEqual({
        ok: false,
        code: "parametros_ausentes",
      });
    });
  });

  it("arquiva só categoria sem bebidas; o nome fica livre; some do cardápio do cliente", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      expect(await call(s, STAFF, "public.archive_category($1::uuid)", [cervejas])).toEqual({
        ok: false,
        code: "categoria_com_bebidas",
        products: 5,
      });
      const nova = await call(s, STAFF, "public.create_category('Petiscos')");
      expect(await call(s, STAFF, "public.archive_category($1::uuid)", [nova.id])).toMatchObject({
        ok: true,
        changed: true,
        name: "Petiscos",
      });
      // repetir (outro painel): ok sem mudar
      expect(await call(s, STAFF, "public.archive_category($1::uuid)", [nova.id])).toMatchObject({
        ok: true,
        changed: false,
      });
      await become(s, "postgres");
      const linha = await s.first<{ active: boolean; archived_at: string | null }>(
        "select active, archived_at from public.categories where id = $1",
        [nova.id],
      );
      expect(linha!.active).toBe(false);
      expect(linha!.archived_at).not.toBeNull();
      // o nome volta a ficar livre
      expect((await call(s, STAFF, "public.create_category('Petiscos')")).ok).toBe(true);
      // arquivada não aceita bebida nova nem renomear
      expect(
        await call(s, STAFF, "public.create_product($1::uuid, 'Batata', null, 1000)", [nova.id]),
      ).toEqual({ ok: false, code: "categoria_invalida" });
      expect(await call(s, STAFF, "public.update_category($1::uuid, 'Outro')", [nova.id])).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
    });
  });

  it("archived_at e active só mudam pelas funções: UPDATE direto do funcionário em archived_at é negado", async () => {
    await tx(async (s) => {
      await become(s, STAFF);
      const erro = await s.fails(
        `update public.categories set archived_at = now() where id = '${cervejas}'`,
      );
      expect(erro.code).toBe("42501");
      // e o CHECK vale para quem escreve de outro jeito
      await become(s, "postgres");
      const erro2 = await s.fails(
        `update public.categories set archived_at = now() where id = '${cervejas}'`,
      );
      expect(erro2.code).toBe("23514");
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("bebidas", () => {
  it("cria no fim da categoria, normaliza texto e guarda os campos", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const r = await call(
        s,
        STAFF,
        `public.create_product($1::uuid, '  Stella Artois 330 ml ', '  Long neck, bem gelada ', 1300, true, true, true, 'foto própria', 'https://exemplo.com/foto')`,
        [cervejas],
      );
      expect(r).toMatchObject({ ok: true, name: "Stella Artois 330 ml", sort_order: 60 });
      await become(s, "postgres");
      expect(
        await s.first(
          "select name, description, price_cents, is_alcoholic, is_featured, is_available, image_credit, image_source_url, restaurant_id, archived_at from public.products where id = $1",
          [r.id],
        ),
      ).toEqual({
        name: "Stella Artois 330 ml",
        description: "Long neck, bem gelada",
        price_cents: 1300,
        is_alcoholic: true,
        is_featured: true,
        is_available: true,
        image_credit: "foto própria",
        image_source_url: "https://exemplo.com/foto",
        restaurant_id: VIEIRAS_ID,
        archived_at: null,
      });
      expect((await nomeBebidas(s, cervejas)).at(-1)).toBe("Stella Artois 330 ml");
    });
  });

  it("recusa com o código certo cada dado ruim (e nada é gravado)", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const cria = (
        nome: string,
        desc: string,
        preco: string,
        extra = "false, false, true, null, null",
      ) =>
        call(s, STAFF, `public.create_product($1::uuid, ${nome}, ${desc}, ${preco}, ${extra})`, [
          cervejas,
        ]);
      expect((await cria("'  '", "null", "100")).code).toBe("nome_vazio");
      expect((await cria(`'${"a".repeat(41)}'`, "null", "100")).code).toBe("nome_longo");
      expect((await cria("'Nova'", `'${"a".repeat(81)}'`, "100")).code).toBe("descricao_longa");
      expect((await cria("'Nova'", "null", "0")).code).toBe("preco_invalido");
      expect((await cria("'Nova'", "null", "-5")).code).toBe("preco_invalido");
      expect((await cria("'Nova'", "null", "500001")).code).toBe("preco_invalido");
      expect((await cria("'Nova'", "null", "null")).code).toBe("preco_invalido");
      expect(
        (await cria("'Nova'", "null", "100", `false, false, true, '${"a".repeat(201)}', null`))
          .code,
      ).toBe("credito_longo");
      expect(
        (await cria("'Nova'", "null", "100", "false, false, true, null, 'ftp://x.com/a'")).code,
      ).toBe("origem_invalida");
      expect(
        (await cria("'Nova'", "null", "100", "false, false, true, null, 'https://a b'")).code,
      ).toBe("origem_invalida");
      expect((await cria("'brahma 600 ML'", "null", "100")).code).toBe("nome_repetido");
      expect((await call(s, STAFF, "public.create_product(null, 'Nova', null, 100)")).code).toBe(
        "parametros_ausentes",
      );
      expect((await cria("'Nova'", "null", "500000")).ok).toBe(true); // o teto vale
      expect((await cria("'Nova'", "null", "100")).code).toBe("nome_repetido");
      await become(s, "postgres");
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.products where name = 'Nova'",
        ))!.n,
      ).toBe(1);
    });
  });

  it("o mesmo nome pode existir em categorias diferentes", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      expect(
        (
          await call(s, STAFF, "public.create_product($1::uuid, 'Brahma 600 ml', null, 1400)", [
            drinks,
          ])
        ).ok,
      ).toBe(true);
    });
  });

  it("edita o formulário inteiro; sem mudança devolve changed=false; trocar de categoria vai para o fim", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const base = [
        brahma,
        cervejas,
        "Brahma 600 ml",
        "Garrafa de 600 ml, bem gelada",
        1400,
        true,
        true,
        true,
        null,
        null,
      ];
      const igual = await call(
        s,
        STAFF,
        "public.update_product($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10)",
        base,
      );
      expect(igual).toMatchObject({ ok: true, changed: false });

      const mudou = await call(
        s,
        STAFF,
        "public.update_product($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10)",
        [brahma, cervejas, "Brahma Duplo Malte 600 ml", null, 1550, true, false, true, null, null],
      );
      expect(mudou).toMatchObject({ ok: true, changed: true, name: "Brahma Duplo Malte 600 ml" });
      await become(s, "postgres");
      expect(
        await s.first(
          "select name, description, price_cents, is_featured from public.products where id = $1",
          [brahma],
        ),
      ).toEqual({
        name: "Brahma Duplo Malte 600 ml",
        description: null,
        price_cents: 1550,
        is_featured: false,
      });

      const movida = await call(
        s,
        STAFF,
        "public.update_product($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10)",
        [brahma, drinks, "Brahma Duplo Malte 600 ml", null, 1550, true, false, true, null, null],
      );
      expect(movida.ok).toBe(true);
      expect((await nomeBebidas(s, drinks)).at(-1)).toBe("Brahma Duplo Malte 600 ml");
      expect(await nomeBebidas(s, cervejas)).not.toContain("Brahma Duplo Malte 600 ml");

      // nome de outra bebida da mesma categoria
      expect(
        (
          await call(
            s,
            STAFF,
            "public.update_product($1::uuid, $2::uuid, 'Caipivodka', null, 1550, true, false, true)",
            [brahma, drinks],
          )
        ).code,
      ).toBe("nome_repetido");
      expect(
        (
          await call(
            s,
            STAFF,
            "public.update_product($1::uuid, $2::uuid, 'X', null, 0, true, false, true)",
            [brahma, drinks],
          )
        ).code,
      ).toBe("preco_invalido");
    });
  });

  it("apagar é arquivar: some do cardápio e da lista, mas pedidos e itens continuam intactos", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      await become(s, "postgres");
      const { orderId, productId } = await createVieirasOrder(s, 1);
      const antes = await s.first("select total_cents from public.orders where id = $1", [orderId]);

      expect(await call(s, STAFF, "public.archive_product($1::uuid)", [productId])).toMatchObject({
        ok: true,
        changed: true,
        name: "Brahma 600 ml",
      });
      expect(await call(s, STAFF, "public.archive_product($1::uuid)", [productId])).toMatchObject({
        ok: true,
        changed: false,
      });

      await become(s, "postgres");
      expect(
        await s.first("select total_cents from public.orders where id = $1", [orderId]),
      ).toEqual(antes);
      const item = await s.first<{ product_name: string; unit_price_cents: number }>(
        "select product_name, unit_price_cents from public.order_items where order_id = $1",
        [orderId],
      );
      expect(item).toEqual({ product_name: "Brahma 600 ml", unit_price_cents: 1400 });
      expect(
        await s.first("select count(*)::int n from public.products where id = $1", [productId]),
      ).toEqual({ n: 1 });

      // some do cardápio do cliente (get_menu é só do servidor)
      await s.exec("reset role");
      const menu = (await s.first<{ m: { categories: { products: { name: string }[] }[] } }>(
        "select public.get_menu($1) as m",
        [VIEIRAS_ID],
      ))!.m;
      expect(menu.categories.flatMap((c) => c.products).map((p) => p.name)).not.toContain(
        "Brahma 600 ml",
      );
      // arquivada não edita, não liga, não ordena
      expect(
        (await call(s, STAFF, "public.set_product_available($1::uuid, false)", [productId])).code,
      ).toBe("nao_encontrado");
      expect(
        (
          await call(
            s,
            STAFF,
            "public.update_product($1::uuid, $2::uuid, 'X', null, 100, false, false, true)",
            [productId, cervejas],
          )
        ).code,
      ).toBe("nao_encontrado");
    });
  });

  it("reordena as bebidas de uma categoria (lista completa e só dela)", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const nomes = await nomeBebidas(s, cervejas);
      await become(s, "postgres");
      const ids = (
        await s.rows<{ id: string }>(
          "select id from public.products where category_id = $1 and archived_at is null order by sort_order, name",
          [cervejas],
        )
      ).map((r) => r.id);
      const invertida = [...ids].reverse();
      expect(
        await call(s, STAFF, "public.reorder_products($1::uuid, $2::uuid[])", [
          cervejas,
          invertida,
        ]),
      ).toEqual({ ok: true, changed: true });
      expect(await nomeBebidas(s, cervejas)).toEqual([...nomes].reverse());

      for (const ruim of [ids.slice(1), [...ids, brahma], []]) {
        expect(
          (await call(s, STAFF, "public.reorder_products($1::uuid, $2::uuid[])", [cervejas, ruim]))
            .code,
        ).toBe("lista_desatualizada");
      }
      // bebida de outra categoria não vale
      const deDrinks = await s.first<{ id: string }>(
        "select id from public.products where category_id = $1 limit 1",
        [drinks],
      );
      expect(
        (
          await call(s, STAFF, "public.reorder_products($1::uuid, $2::uuid[])", [
            cervejas,
            [...ids.slice(1), deDrinks!.id],
          ])
        ).code,
      ).toBe("lista_desatualizada");
    });
  });

  it("Disponível/Esgotado: age na hora, é idempotente e avisa o balcão (Esgotados) sem dados", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      await s.exec("delete from realtime.messages");
      const r = await call(s, STAFF, "public.set_product_available($1::uuid, false)", [brahma]);
      expect(r).toMatchObject({
        ok: true,
        changed: true,
        is_available: false,
        name: "Brahma 600 ml",
      });
      await become(s, "postgres");
      const msgs = await s.rows<{ topic: string; event: string; payload: Record<string, unknown> }>(
        "select topic, event, payload from realtime.messages",
      );
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toMatchObject({
        topic: `balcao:${VIEIRAS_ID}`,
        event: "settings_changed",
        payload: { scope: "menu", op: "update" },
      });
      expect(Object.keys(msgs[0].payload).sort()).toEqual(["id", "op", "scope"]);
      expect(JSON.stringify(msgs[0])).not.toContain(brahma);

      // o painel enxerga o esgotado no retrato
      const snap = await call(s, STAFF, "public.get_panel_snapshot()");
      expect(snap.sold_out).toEqual([{ id: brahma, name: "Brahma 600 ml" }]);

      // repetir: outro painel já fez
      await become(s, "postgres");
      await s.exec("delete from realtime.messages");
      expect(
        await call(s, STAFF, "public.set_product_available($1::uuid, false)", [brahma]),
      ).toMatchObject({
        ok: true,
        changed: false,
      });
      await become(s, "postgres");
      expect(await s.rows("select 1 from realtime.messages")).toEqual([]);

      expect(
        await call(s, STAFF, "public.set_product_available($1::uuid, true)", [brahma]),
      ).toMatchObject({
        ok: true,
        changed: true,
        is_available: true,
      });
      expect(
        (await call(s, STAFF, "public.set_product_available($1::uuid, null)", [brahma])).code,
      ).toBe("parametros_ausentes");
    });
  });

  it("arquivar e renomear também avisam o balcão; mudar só o preço não", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      await become(s, "postgres");
      await s.exec("delete from realtime.messages");
      await call(
        s,
        STAFF,
        "public.update_product($1::uuid, $2::uuid, 'Brahma 600 ml', 'Garrafa de 600 ml, bem gelada', 1450, true, true, true)",
        [brahma, cervejas],
      );
      await become(s, "postgres");
      expect(await s.rows("select 1 from realtime.messages")).toEqual([]);
      await call(s, STAFF, "public.archive_product($1::uuid)", [brahma]);
      await become(s, "postgres");
      expect((await s.rows("select 1 from realtime.messages")).length).toBe(1);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("limites e integridade no banco (valem também para escrita direta)", () => {
  it("nome (40), descrição (80), categoria (30) e aviso (80) têm CHECK", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      const falha = (sql: string) => s.fails(sql);
      expect(
        (
          await falha(
            `update public.products set name = '${"a".repeat(41)}' where id = '${brahma}'`,
          )
        ).code,
      ).toBe("23514");
      expect(
        (
          await falha(
            `update public.products set description = '${"a".repeat(81)}' where id = '${brahma}'`,
          )
        ).code,
      ).toBe("23514");
      expect(
        (
          await falha(
            `update public.categories set name = '${"a".repeat(31)}' where id = '${cervejas}'`,
          )
        ).code,
      ).toBe("23514");
      expect(
        (await falha(`update public.restaurants set notice_text = '${"a".repeat(81)}'`)).code,
      ).toBe("23514");
      expect(
        (
          await falha(
            `update public.products set image_source_url = 'javascript:alert(1)' where id = '${brahma}'`,
          )
        ).code,
      ).toBe("23514");
    });
  });

  it("o funcionário, por UPDATE direto, também esbarra nos limites (sem delegação 42501; liberado o CHECK barra)", async () => {
    await tx(async (s) => {
      await become(s, STAFF);
      const bloqueado = await s.fails(
        `update public.restaurants set notice_text = 'Aviso sem delegação', notice_active = true`,
      );
      expect(bloqueado.code).toBe("42501");

      await liberarDelegacao(s, OWNER, "menu");
      await become(s, STAFF);
      const erro = await s.fails(
        `update public.restaurants set notice_text = '${"a".repeat(81)}', notice_active = true`,
      );
      expect(erro.code).toBe("23514");
    });
  });

  it("a foto só pode apontar para a pasta da própria bebida, e as duas versões andam juntas", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      const pasta = `${VIEIRAS_ID}/${brahma}`;
      const hex = "a".repeat(32);
      const ok = `update public.products set image_thumb_path = '${pasta}/${hex}-320.webp', image_full_path = '${pasta}/${hex}-960.webp' where id = '${brahma}'`;
      expect(await s.affected(ok)).toBe(1);
      for (const ruim of [
        `update public.products set image_thumb_path = '${OUTRO_ID}/${brahma}/${hex}-320.webp', image_full_path = '${OUTRO_ID}/${brahma}/${hex}-960.webp' where id = '${brahma}'`,
        `update public.products set image_thumb_path = '${pasta}/${hex}-320.webp', image_full_path = null where id = '${brahma}'`,
        `update public.products set image_thumb_path = null, image_full_path = '${pasta}/${hex}-960.webp' where id = '${brahma}'`,
        `update public.products set image_thumb_path = 'qualquer/coisa.webp', image_full_path = 'qualquer/coisa.webp' where id = '${brahma}'`,
      ]) {
        expect((await s.fails(ruim)).code, ruim).toBe("23514");
      }
    });
  });

  it("duas bebidas do mesmo nome na mesma categoria não existem (índice), mas arquivada libera o nome", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      const erro = await s.fails(
        `insert into public.products (restaurant_id, category_id, name, price_cents) values ('${VIEIRAS_ID}', '${cervejas}', 'BRAHMA 600 ML', 100)`,
      );
      expect(erro.code).toBe("23505");
      await s.exec(`update public.products set archived_at = now() where id = '${brahma}'`);
      expect(
        await s.affected(
          `insert into public.products (restaurant_id, category_id, name, price_cents) values ('${VIEIRAS_ID}', '${cervejas}', 'Brahma 600 ml', 100)`,
        ),
      ).toBe(1);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("foto: set_product_image e as policies do Storage", () => {
  const hex = (c: string) => c.repeat(32);
  const caminhos = (produto: string, h: string, restaurante = VIEIRAS_ID) => ({
    thumb: `${restaurante}/${produto}/${h}-320.webp`,
    full: `${restaurante}/${produto}/${h}-960.webp`,
  });
  const meta = JSON.stringify({ mimetype: "image/webp", size: 20000 });

  async function enviar(s: Session, who: string, nome: string): Promise<number> {
    await become(s, who);
    return s.affected(
      "insert into storage.objects (bucket_id, name, owner, metadata) values ('bebidas', $1, $2, $3::jsonb)",
      [nome, who === "postgres" ? null : who, meta],
    );
  }

  it("o balde existe: público, só image/webp, até 512 KB", async () => {
    const b = await db.admin.first(
      "select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'bebidas'",
    );
    expect(b).toEqual({
      id: "bebidas",
      public: true,
      file_size_limit: 524288,
      allowed_mime_types: ["image/webp"],
    });
  });

  it("funcionário envia para a pasta do próprio restaurante e da bebida somente quando cardápio liberado, só no formato certo", async () => {
    await tx(async (s) => {
      const c = caminhos(brahma, hex("a"));
      await become(s, STAFF);
      expect(
        (
          await s.fails(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('bebidas', $1, $2, $3::jsonb)",
            [c.thumb, STAFF, meta],
          )
        ).code,
      ).toBe("42501");

      await liberarDelegacao(s, OWNER, "menu");
      expect(await enviar(s, STAFF, c.thumb)).toBe(1);
      expect(await enviar(s, STAFF, c.full)).toBe(1);
      expect(await enviar(s, OWNER, caminhos(brahma, hex("b")).thumb)).toBe(1);

      for (const ruim of [
        `${VIEIRAS_ID}/${brahma}/${hex("c")}-640.webp`, // tamanho que não existe
        `${VIEIRAS_ID}/${brahma}/${hex("c")}-320.png`,
        `${VIEIRAS_ID}/${brahma}/curto-320.webp`,
        `${VIEIRAS_ID}/${brahma}/${"C".repeat(32)}-320.webp`,
        `${VIEIRAS_ID}/${brahma}/sub/${hex("c")}-320.webp`,
        `${VIEIRAS_ID}/${hex("c")}-320.webp`, // sem pasta da bebida
        `${VIEIRAS_ID}/${randomUUID()}/${hex("c")}-320.webp`, // bebida que não existe
        `${brahma}/${VIEIRAS_ID}/${hex("c")}-320.webp`, // pastas trocadas
        `../${hex("c")}-320.webp`,
        `${hex("c")}-320.webp`,
      ]) {
        await become(s, STAFF);
        const erro = await s.fails(
          "insert into storage.objects (bucket_id, name) values ('bebidas', $1)",
          [ruim],
        );
        expect(erro.code, ruim).toBe("42501");
      }
      // outro balde: nenhuma policy vale
      await become(s, STAFF);
      await become(s, "postgres");
      await s.exec("insert into storage.buckets (id, name) values ('outro', 'outro')");
      await become(s, STAFF);
      expect(
        (
          await s.fails("insert into storage.objects (bucket_id, name) values ('outro', $1)", [
            caminhos(brahma, hex("d")).thumb,
          ])
        ).code,
      ).toBe("42501");
    });
  });

  it("funcionário de OUTRO restaurante, funcionário desativado e anon NÃO enviam, apagam nem leem", async () => {
    await tx(async (s) => {
      const c = caminhos(brahma, hex("a"));
      await enviar(s, "postgres", c.thumb);

      for (const who of [OUTRO_FUNC_ID, OUTRO_DONO_ID]) {
        await become(s, who);
        expect(
          (
            await s.fails("insert into storage.objects (bucket_id, name) values ('bebidas', $1)", [
              caminhos(brahma, hex("e")).thumb,
            ])
          ).code,
        ).toBe("42501");
        // na própria pasta, mas de uma bebida do Vieiras: também não
        expect(
          (
            await s.fails("insert into storage.objects (bucket_id, name) values ('bebidas', $1)", [
              `${OUTRO_ID}/${brahma}/${hex("e")}-320.webp`,
            ])
          ).code,
        ).toBe("42501");
        // vê e apaga zero linhas do Vieiras
        expect(await s.rows("select 1 from storage.objects where name = $1", [c.thumb])).toEqual(
          [],
        );
        expect(await s.affected("delete from storage.objects where name = $1", [c.thumb])).toBe(0);
        expect(
          await s.affected("update storage.objects set metadata = '{}'::jsonb where name = $1", [
            c.thumb,
          ]),
        ).toBe(0);
      }

      await become(s, "anon");
      expect(
        (
          await s.fails("insert into storage.objects (bucket_id, name) values ('bebidas', $1)", [
            caminhos(brahma, hex("e")).thumb,
          ])
        ).code,
      ).toBe("42501");
      expect(await s.rows("select 1 from storage.objects")).toEqual([]);
      expect(await s.affected("delete from storage.objects")).toBe(0);

      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${STAFF}'`);
      await become(s, STAFF);
      expect(
        (
          await s.fails("insert into storage.objects (bucket_id, name) values ('bebidas', $1)", [
            caminhos(brahma, hex("e")).thumb,
          ])
        ).code,
      ).toBe("42501");
      expect(await s.affected("delete from storage.objects where name = $1", [c.thumb])).toBe(0);
    });
  });

  it("funcionário do restaurante lê e apaga os arquivos da própria pasta quando cardápio liberado", async () => {
    await tx(async (s) => {
      const c = caminhos(brahma, hex("a"));
      await enviar(s, OWNER, c.thumb);
      await become(s, STAFF);
      expect(await s.rows("select name from storage.objects")).toEqual([]);
      expect(await s.affected("delete from storage.objects where name = $1", [c.thumb])).toBe(0);

      await liberarDelegacao(s, OWNER, "menu");
      await become(s, STAFF);
      expect((await s.rows("select name from storage.objects")).length).toBe(1);
      expect(await s.affected("delete from storage.objects where name = $1", [c.thumb])).toBe(1);
    });
  });

  it("set_product_image: grava depois do envio, devolve os caminhos antigos e valida tudo", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const um = caminhos(brahma, hex("1"));
      const dois = caminhos(brahma, hex("2"));

      // arquivos ainda não enviados
      expect(
        (
          await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [
            brahma,
            um.thumb,
            um.full,
          ])
        ).code,
      ).toBe("arquivo_ausente");

      await enviar(s, STAFF, um.thumb);
      // só um dos dois enviado
      expect(
        (
          await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [
            brahma,
            um.thumb,
            um.full,
          ])
        ).code,
      ).toBe("arquivo_ausente");
      await enviar(s, STAFF, um.full);

      const r1 = await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [
        brahma,
        um.thumb,
        um.full,
      ]);
      expect(r1).toMatchObject({
        ok: true,
        changed: true,
        image_thumb_path: um.thumb,
        image_full_path: um.full,
        old_thumb_path: null,
        old_full_path: null,
      });
      // repetir: nada muda e nada para apagar
      expect(
        await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [
          brahma,
          um.thumb,
          um.full,
        ]),
      ).toMatchObject({ ok: true, changed: false, old_thumb_path: null });

      await enviar(s, STAFF, dois.thumb);
      await enviar(s, STAFF, dois.full);
      expect(
        await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [
          brahma,
          dois.thumb,
          dois.full,
        ]),
      ).toMatchObject({
        ok: true,
        changed: true,
        old_thumb_path: um.thumb,
        old_full_path: um.full,
      });

      // formatos que o banco recusa
      const invalidos: [string | null, string | null][] = [
        [dois.thumb, null],
        [null, dois.full],
        [dois.thumb, um.full], // nomes-base diferentes
        [dois.full, dois.thumb], // trocados
        [
          `${OUTRO_ID}/${brahma}/${hex("3")}-320.webp`,
          `${OUTRO_ID}/${brahma}/${hex("3")}-960.webp`,
        ],
        [
          `${VIEIRAS_ID}/${randomUUID()}/${hex("3")}-320.webp`,
          `${VIEIRAS_ID}/${randomUUID()}/${hex("3")}-960.webp`,
        ],
        ["x.webp", "y.webp"],
      ];
      for (const [t, f] of invalidos) {
        expect(
          (await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [brahma, t, f])).code,
          `${t} ${f}`,
        ).toBe("arquivo_invalido");
      }

      // tirar a foto
      expect(
        await call(s, STAFF, "public.set_product_image($1::uuid, null, null)", [brahma]),
      ).toMatchObject({
        ok: true,
        changed: true,
        image_thumb_path: null,
        old_thumb_path: dois.thumb,
        old_full_path: dois.full,
      });
      expect(
        await call(s, STAFF, "public.set_product_image($1::uuid, null, null)", [brahma]),
      ).toMatchObject({ ok: true, changed: false });
    });
  });

  it("arquivo enviado por outro restaurante para a pasta dele não vira foto de bebida do Vieiras", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      await liberarDelegacao(s, OUTRO_DONO_ID, "menu");
      const doOutro = caminhos(outroProduto, hex("9"), OUTRO_ID);
      await enviar(s, OUTRO_FUNC_ID, doOutro.thumb);
      await enviar(s, OUTRO_FUNC_ID, doOutro.full);
      expect(
        (
          await call(s, STAFF, "public.set_product_image($1::uuid, $2, $3)", [
            brahma,
            doOutro.thumb,
            doOutro.full,
          ])
        ).code,
      ).toBe("arquivo_invalido");
      // e o outro restaurante consegue na bebida dele
      expect(
        await call(s, OUTRO_FUNC_ID, "public.set_product_image($1::uuid, $2, $3)", [
          outroProduto,
          doOutro.thumb,
          doOutro.full,
        ]),
      ).toMatchObject({ ok: true, changed: true });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("aviso do topo", () => {
  it("liga, desliga, guarda o texto e valida (até 80; ligar exige texto)", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      expect(await call(s, STAFF, "public.set_notice('  Happy hour até 19h ', true)")).toEqual({
        ok: true,
        changed: true,
        notice_text: "Happy hour até 19h",
        notice_active: true,
      });
      expect(await call(s, STAFF, "public.set_notice('Happy hour até 19h', true)")).toMatchObject({
        ok: true,
        changed: false,
      });
      // desligar mantém o texto guardado
      expect(await call(s, STAFF, "public.set_notice('Happy hour até 19h', false)")).toMatchObject({
        ok: true,
        changed: true,
        notice_active: false,
      });
      await become(s, "postgres");
      expect(
        await s.first("select notice_text, notice_active from public.restaurants where id = $1", [
          VIEIRAS_ID,
        ]),
      ).toEqual({
        notice_text: "Happy hour até 19h",
        notice_active: false,
      });

      expect((await call(s, STAFF, `public.set_notice('${"a".repeat(81)}', false)`)).code).toBe(
        "aviso_longo",
      );
      expect((await call(s, STAFF, `public.set_notice('${"a".repeat(80)}', true)`)).ok).toBe(true);
      expect((await call(s, STAFF, "public.set_notice('   ', true)")).code).toBe("aviso_vazio");
      expect((await call(s, STAFF, "public.set_notice(null, true)")).code).toBe("aviso_vazio");
      expect((await call(s, STAFF, "public.set_notice(null, false)")).ok).toBe(true);
      expect((await call(s, STAFF, "public.set_notice('x', null)")).code).toBe(
        "parametros_ausentes",
      );
    });
  });

  it("o aviso ligado aparece no cardápio do cliente (get_menu) e desligado some", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      await call(s, STAFF, "public.set_notice('Happy hour até 19h', true)");
      await become(s, "postgres");
      const notice = async () =>
        (await s.first<{ n: string | null }>(
          "select (public.get_menu($1)::jsonb -> 'restaurant' ->> 'notice') as n",
          [VIEIRAS_ID],
        ))!.n;
      expect(await notice()).toBe("Happy hour até 19h");
      await call(s, STAFF, "public.set_notice('Happy hour até 19h', false)");
      await become(s, "postgres");
      expect(await notice()).toBeNull();
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("mesas (dono)", () => {
  const mesaDoVieiras = async (s: Session, numero: number) => {
    await become(s, "postgres");
    return (await s.first<{ id: string; qr_token: string }>(
      "select id, qr_token from public.tables where restaurant_id = $1 and number = $2",
      [VIEIRAS_ID, numero],
    ))!;
  };

  it("cria com o próximo número livre (o menor que ninguém usa, contando as desativadas)", async () => {
    await tx(async (s) => {
      const nova = await call(s, OWNER, "public.create_table(6, 'round')");
      expect(nova).toMatchObject({ ok: true, number: 15, seats: 6, shape: "round" });
      expect(nova.qr_token).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{12}$/);

      // buraco: a mesa 5 foi apagada pelo dono; a próxima ocupa o 5
      await become(s, "postgres");
      await s.exec(
        `delete from public.tables where restaurant_id = '${VIEIRAS_ID}' and number = 5`,
      );
      expect(await call(s, OWNER, "public.create_table()")).toMatchObject({
        ok: true,
        number: 5,
        seats: 4,
        shape: "square",
      });
      expect(await call(s, OWNER, "public.create_table()")).toMatchObject({ ok: true, number: 16 });

      // desativada continua ocupando o número
      const m3 = await mesaDoVieiras(s, 3);
      await call(s, OWNER, "public.set_table_active($1::uuid, false)", [m3.id]);
      await become(s, "postgres");
      await s.exec(
        `delete from public.tables where restaurant_id = '${VIEIRAS_ID}' and number = 7`,
      );
      expect((await call(s, OWNER, "public.create_table()")).number).toBe(7);

      // fica dentro da área do Salão, com posição provisória
      await become(s, "postgres");
      const t = await s.first<{
        x: number;
        y: number;
        w: number;
        h: number;
        area: string;
        active: boolean;
      }>(
        "select x, y, w, h, a.name as area, t.active from public.tables t join public.floor_areas a on a.id = t.area_id where t.id = $1",
        [nova.id],
      );
      expect(t).toMatchObject({ area: "Salão", active: true });
      expect(t!.x + t!.w).toBeLessThanOrEqual(1000);
      expect(t!.y + t!.h).toBeLessThanOrEqual(700);
    });
  });

  it("valida lugares (1 a 30) e limita a 200 mesas; mesa técnica não conta", async () => {
    await tx(async (s) => {
      expect((await call(s, OWNER, "public.create_table(0)")).code).toBe("lugares_invalidos");
      expect((await call(s, OWNER, "public.create_table(31)")).code).toBe("lugares_invalidos");
      expect((await call(s, OWNER, "public.create_table(30)")).ok).toBe(true);
      expect((await call(s, OWNER, "public.create_table(null)")).code).toBe("parametros_ausentes");
      await become(s, "postgres");
      await s.exec(`
        insert into public.tables (restaurant_id, area_id, number, x, y, w, h)
        select '${VIEIRAS_ID}', (select id from public.floor_areas where restaurant_id = '${VIEIRAS_ID}'), g, 0, 0, 10, 10
        from generate_series(16, 200) g`);
      expect((await call(s, OWNER, "public.create_table()")).code).toBe("limite_de_mesas");
    });
  });

  it("restaurante sem área ganha a área 'Salão' na primeira mesa", async () => {
    await tx(async (s) => {
      const rid = randomUUID();
      const uid = randomUUID();
      await become(s, "postgres");
      await s.exec(`
        insert into public.restaurants (id, name, slug) values ('${rid}', 'Novo Bar', 'novo-bar');
        insert into auth.users (id, aud, role, email) values ('${uid}', 'authenticated', 'authenticated', 'dono@novo.test');
        insert into public.profiles (id, restaurant_id, full_name, role) values ('${uid}', '${rid}', 'Dono Novo', 'owner');`);
      const r = await call(s, uid, "public.create_table(2)");
      expect(r).toMatchObject({ ok: true, number: 1, seats: 2 });
      await become(s, "postgres");
      expect(
        (await s.first<{ n: string }>(
          "select name n from public.floor_areas where restaurant_id = $1",
          [rid],
        ))!.n,
      ).toBe("Salão");
    });
  });

  it("edita lugares (1 a 30) com changed=false quando igual; mesa técnica e inexistente não existem", async () => {
    await tx(async (s) => {
      const m = await mesaDoVieiras(s, 2);
      expect(await call(s, OWNER, "public.update_table_seats($1::uuid, 8)", [m.id])).toMatchObject({
        ok: true,
        changed: true,
        number: 2,
        seats: 8,
      });
      expect(await call(s, OWNER, "public.update_table_seats($1::uuid, 8)", [m.id])).toMatchObject({
        ok: true,
        changed: false,
      });
      for (const n of [0, 31, -1]) {
        expect(
          (await call(s, OWNER, "public.update_table_seats($1::uuid, $2)", [m.id, n])).code,
        ).toBe("lugares_invalidos");
      }
      expect(
        (await call(s, OWNER, "public.update_table_seats($1::uuid, 4)", [randomUUID()])).code,
      ).toBe("nao_encontrado");
      // mesa técnica (Mesa 0)
      await become(s, "postgres");
      await s.exec("reset role");
      const teste = await call(s, STAFF, "public.create_test_order()");
      expect(teste.ok).toBe(true);
      await become(s, "postgres");
      const tecnica = await s.first<{ id: string }>(
        "select id from public.tables where is_technical",
      );
      expect(
        (await call(s, OWNER, "public.update_table_seats($1::uuid, 4)", [tecnica!.id])).code,
      ).toBe("nao_encontrado");
      expect(
        (await call(s, OWNER, "public.regenerate_table_token($1::uuid)", [tecnica!.id])).code,
      ).toBe("nao_encontrado");
    });
  });

  it("ativa e desativa; desativada some do QR do cliente; com pedido aberto não desativa", async () => {
    await tx(async (s) => {
      const m = await mesaDoVieiras(s, 4);
      expect(
        await call(s, OWNER, "public.set_table_active($1::uuid, false)", [m.id]),
      ).toMatchObject({
        ok: true,
        changed: true,
        number: 4,
        active: false,
      });
      await become(s, "service_role");
      expect(
        (await s.first<{ r: Res }>("select public.get_table_by_token($1) as r", [m.qr_token]))!.r,
      ).toMatchObject({ ok: false, code: "mesa_invalida", reason: "inativa" });
      expect(
        await call(s, OWNER, "public.set_table_active($1::uuid, false)", [m.id]),
      ).toMatchObject({
        ok: true,
        changed: false,
      });
      expect(await call(s, OWNER, "public.set_table_active($1::uuid, true)", [m.id])).toMatchObject(
        {
          ok: true,
          changed: true,
          active: true,
        },
      );

      // pedido esperando na mesa 1
      await become(s, "postgres");
      await createVieirasOrder(s, 1);
      const m1 = await mesaDoVieiras(s, 1);
      expect(await call(s, OWNER, "public.set_table_active($1::uuid, false)", [m1.id])).toEqual({
        ok: false,
        code: "pedidos_abertos",
        open_orders: 1,
      });
      // entregue: pode
      await become(s, "postgres");
      await s.exec(
        `update public.orders set status = 'delivered', delivered_at = now() where table_id = '${m1.id}'`,
      );
      expect((await call(s, OWNER, "public.set_table_active($1::uuid, false)", [m1.id])).ok).toBe(
        true,
      );
    });
  });

  it("gerar novo token troca o QR: o antigo para de funcionar, o novo abre a mesa", async () => {
    await tx(async (s) => {
      const m = await mesaDoVieiras(s, 6);
      const r = await call(s, OWNER, "public.regenerate_table_token($1::uuid)", [m.id]);
      expect(r).toMatchObject({ ok: true, number: 6 });
      expect(r.qr_token).not.toBe(m.qr_token);
      expect(r.qr_token).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{12}$/);
      await become(s, "service_role");
      const antigo = (await s.first<{ r: Res }>("select public.get_table_by_token($1) as r", [
        m.qr_token,
      ]))!.r;
      expect(antigo).toMatchObject({ ok: false, code: "mesa_invalida", reason: "nao_encontrada" });
      const novo = (await s.first<{ r: Res }>("select public.get_table_by_token($1) as r", [
        r.qr_token,
      ]))!.r;
      expect(novo).toMatchObject({ ok: true, table_number: 6 });
      expect((await call(s, OWNER, "public.regenerate_table_token(null)")).code).toBe(
        "parametros_ausentes",
      );
    });
  });

  it("qr_token continua sem GRANT de escrita direta (só a função troca)", async () => {
    await tx(async (s) => {
      await become(s, OWNER);
      const erro = await s.fails("update public.tables set qr_token = 'AAAAAAAAAAAA'");
      expect(erro.code).toBe("42501");
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("funcionamento (dono)", () => {
  const estado = async (s: Session) => {
    await become(s, "postgres");
    await s.exec("update public.restaurants set require_live_panel = false");
    const mesa = (await s.first<{ qr_token: string }>(
      "select qr_token from public.tables where restaurant_id = $1 and number = 1",
      [VIEIRAS_ID],
    ))!;
    await become(s, "service_role");
    return (await s.first<{ r: { ordering: Record<string, unknown> } }>(
      "select public.get_table_by_token($1) as r",
      [mesa.qr_token],
    ))!.r.ordering;
  };

  it("o interruptor geral desliga e liga os pedidos pelo celular, e avisa o painel", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      await s.exec("delete from realtime.messages");
      expect(await call(s, OWNER, "public.set_ordering_enabled(false)")).toEqual({
        ok: true,
        changed: true,
        ordering_enabled: false,
      });
      await become(s, "postgres");
      expect(
        (
          await s.rows<{ event: string; payload: { scope: string } }>(
            "select event, payload from realtime.messages",
          )
        ).map((m) => [m.event, m.payload.scope]),
      ).toEqual([["settings_changed", "restaurant"]]);
      expect(await estado(s)).toMatchObject({ accepting: false, reason: "desligado" });
      expect(await call(s, OWNER, "public.set_ordering_enabled(false)")).toMatchObject({
        changed: false,
      });
      expect(await call(s, OWNER, "public.set_ordering_enabled(true)")).toMatchObject({
        changed: true,
      });
      expect(await estado(s)).toEqual({ accepting: true });
      expect((await call(s, OWNER, "public.set_ordering_enabled(null)")).code).toBe(
        "parametros_ausentes",
      );
    });
  });

  it("horário por dia: guarda arrumado (faixas em ordem, dia fechado sem chave)", async () => {
    await tx(async (s) => {
      const r = await call(s, OWNER, "public.set_opening_hours($1::jsonb)", [
        JSON.stringify({
          sun: [],
          fri: [
            { open: "18:00", close: "03:00" },
            { open: "12:00", close: "15:00" },
          ],
          mon: [{ open: "18:00", close: "23:00" }],
        }),
      ]);
      expect(r).toEqual({
        ok: true,
        changed: true,
        opening_hours: {
          mon: [{ open: "18:00", close: "23:00" }],
          fri: [
            { open: "12:00", close: "15:00" },
            { open: "18:00", close: "03:00" },
          ],
        },
      });
      await become(s, "postgres");
      expect(
        Object.keys(
          (await s.first<{ h: Record<string, unknown> }>(
            "select opening_hours h from public.restaurants where id = $1",
            [VIEIRAS_ID],
          ))!.h,
        ),
      ).toEqual(["fri", "mon"]); // jsonb não guarda a ordem das chaves
      // o mesmo horário de novo: nada muda
      expect(
        (
          await call(s, OWNER, "public.set_opening_hours($1::jsonb)", [
            JSON.stringify({
              mon: [{ open: "18:00", close: "23:00" }],
              fri: [
                { open: "12:00", close: "15:00" },
                { open: "18:00", close: "03:00" },
              ],
            }),
          ])
        ).changed,
      ).toBe(false);
    });
  });

  it("o horário vale na regra do cardápio (fora_do_horario) e nulo volta a ser sempre aberto", async () => {
    await tx(async (s) => {
      // aberto só nos dias que NÃO são hoje (fuso de São Paulo)
      await become(s, "postgres");
      const hoje = (await s.first<{ d: number }>(
        "select extract(isodow from now() at time zone 'America/Sao_Paulo')::int d",
      ))!.d;
      const dias = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
      const outro = dias[hoje % 7]; // o dia seguinte
      const r = await call(s, OWNER, "public.set_opening_hours($1::jsonb)", [
        JSON.stringify({ [outro]: [{ open: "10:00", close: "11:00" }] }),
      ]);
      expect(r.ok).toBe(true);
      const e = await estado(s);
      expect(e).toMatchObject({
        accepting: false,
        reason: "fora_do_horario",
        timezone: "America/Sao_Paulo",
      });
      expect(e.next_open_at).toBeTruthy();

      expect(await call(s, OWNER, "public.set_opening_hours(null)")).toEqual({
        ok: true,
        changed: true,
        opening_hours: null,
      });
      expect(await estado(s)).toEqual({ accepting: true });
      expect(await call(s, OWNER, "public.set_opening_hours('{}'::jsonb)")).toMatchObject({
        ok: true,
        changed: false,
        opening_hours: null,
      });
    });
  });

  it("recusa horário inválido, com mais de 3 faixas num dia ou sem nenhum dia aberto", async () => {
    await tx(async (s) => {
      const faixa = (open: string, close: string) => ({ open, close });
      const casos: [unknown, string][] = [
        [{ mon: [faixa("25:00", "02:00")] }, "horario_invalido"],
        [{ mon: [faixa("18:00", "18:00")] }, "horario_invalido"],
        [{ xyz: [faixa("10:00", "12:00")] }, "horario_invalido"],
        [{ mon: "18:00" }, "horario_invalido"],
        [[1, 2], "horario_invalido"],
        ["texto", "horario_invalido"],
        [
          {
            mon: [
              faixa("01:00", "02:00"),
              faixa("03:00", "04:00"),
              faixa("05:00", "06:00"),
              faixa("07:00", "08:00"),
            ],
          },
          "horario_invalido",
        ],
        [{ mon: [], tue: [] }, "horario_sem_dias"],
      ];
      for (const [valor, codigo] of casos) {
        expect(
          (await call(s, OWNER, "public.set_opening_hours($1::jsonb)", [JSON.stringify(valor)]))
            .code,
          JSON.stringify(valor),
        ).toBe(codigo);
      }
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("auditoria e invariantes", () => {
  it("cada função grava no audit_log com o usuário que fez", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      const cat = await call(s, STAFF, "public.create_category('Petiscos')");
      const beb = await call(
        s,
        STAFF,
        "public.create_product($1::uuid, 'Batata frita', null, 2500)",
        [cervejas],
      );
      await call(s, STAFF, "public.set_product_available($1::uuid, false)", [beb.id]);
      await call(s, STAFF, "public.set_notice('Happy hour', true)");
      const mesa = await call(s, OWNER, "public.create_table(4)");
      const novoToken = await call(s, OWNER, "public.regenerate_table_token($1::uuid)", [mesa.id]);
      await call(s, OWNER, "public.set_opening_hours($1::jsonb)", [
        JSON.stringify({ mon: [{ open: "18:00", close: "23:00" }] }),
      ]);
      await become(s, "postgres");
      const linhas = await s.rows<{
        entity: string;
        action: string;
        user_id: string;
        entity_id: string;
      }>("select entity, action, user_id, entity_id from public.audit_log order by created_at, id");
      const tem = (entity: string, action: string, quem: string, id?: string) =>
        linhas.some(
          (l) =>
            l.entity === entity &&
            l.action === action &&
            l.user_id === quem &&
            (!id || l.entity_id === id),
        );
      expect(tem("categories", "insert", STAFF, cat.id)).toBe(true);
      expect(tem("products", "insert", STAFF, beb.id)).toBe(true);
      expect(tem("products", "update", STAFF, beb.id)).toBe(true);
      expect(tem("restaurants", "update", STAFF, VIEIRAS_ID)).toBe(true);
      expect(tem("tables", "insert", OWNER, mesa.id)).toBe(true);
      expect(tem("tables", "update", OWNER, mesa.id)).toBe(true);
      expect(tem("restaurants", "update", OWNER, VIEIRAS_ID)).toBe(true);
      expect(novoToken.ok).toBe(true);
    });
  });

  it("chamadas sem mudança (changed=false) não geram auditoria nem mexem no updated_at", async () => {
    await tx(async (s) => {
      await liberarDelegacao(s, OWNER, "menu");
      await become(s, "postgres");
      const antes = (await s.first<{ u: string }>(
        "select updated_at::text u from public.products where id = $1",
        [brahma],
      ))!.u;
      await s.exec("delete from public.audit_log");
      await call(s, STAFF, "public.set_product_available($1::uuid, true)", [brahma]);
      await call(s, STAFF, "public.update_category($1::uuid, 'Cervejas')", [cervejas]);
      await become(s, "postgres");
      expect(await s.rows("select 1 from public.audit_log")).toEqual([]);
      expect(
        (await s.first<{ u: string }>(
          "select updated_at::text u from public.products where id = $1",
          [brahma],
        ))!.u,
      ).toBe(antes);
    });
  });

  it("o funcionário continua sem escrever em mesas, planta e configurações por UPDATE direto", async () => {
    await tx(async (s) => {
      await become(s, STAFF);
      expect(await s.affected("update public.tables set seats = 99")).toBe(0);
      expect((await s.fails("update public.restaurants set ordering_enabled = false")).code).toBe(
        "42501",
      );
      expect(
        (await s.fails("update public.restaurants set opening_hours = '{}'::jsonb")).code,
      ).toBe("42501");
    });
  });

  it("a mesa de outro restaurante usada nos testes existe (sanidade da fixture)", async () => {
    expect(outraMesa).toBeTruthy();
    expect(
      (await db.admin.first<{ n: number }>(
        "select count(*)::int n from public.tables where id = $1",
        [outraMesa],
      ))!.n,
    ).toBe(1);
  });
});
