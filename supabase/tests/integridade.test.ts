import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  createVieirasOrder,
  DONO_ID,
  OUTRO_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

let db: TestDb;
const postgres = { role: "postgres" } as const;

const FK_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const INVALID_TEXT = "22P02";

const OUTRO_CATEGORY = "c0000000-0000-4000-8000-000000000001";
const OUTRO_AREA = "e0000000-0000-4000-8000-000000000001";
const OUTRO_TABLE = "f0000000-0000-4000-8000-000000000001";
const OUTRO_SESSION = "f1000000-0000-4000-8000-000000000001";

let vieirasArea: string;
let vieirasCategory: string;
let table1: string;
let table2: string;
let session1: string;
let productId: string;

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  const order = await createVieirasOrder(db.admin, 1);
  table1 = order.tableId;
  session1 = order.sessionId;
  productId = order.productId;
  table2 = (await db.admin.first<{ id: string }>(
    "select id from public.tables where restaurant_id = $1 and number = 2",
    [VIEIRAS_ID],
  ))!.id;
  vieirasArea = (await db.admin.first<{ id: string }>(
    "select id from public.floor_areas where restaurant_id = $1",
    [VIEIRAS_ID],
  ))!.id;
  vieirasCategory = (await db.admin.first<{ id: string }>(
    "select id from public.categories where restaurant_id = $1 limit 1",
    [VIEIRAS_ID],
  ))!.id;
}, 120_000);
afterAll(async () => {
  await db?.close();
});

const newOrderSql = (
  over: {
    key?: string;
    publicId?: string;
    table?: string;
    session?: string;
    status?: string;
    extra?: string;
  } = {},
) => `
  insert into public.orders (restaurant_id, daily_number, table_id, session_id, idempotency_key, public_id, total_cents, status ${over.extra ? ", " + over.extra.split("=")[0] : ""})
  values ('${VIEIRAS_ID}', 5, '${over.table ?? table1}', '${over.session ?? session1}',
          ${over.key ? `'${over.key}'` : "gen_random_uuid()"}, ${over.publicId ? `'${over.publicId}'` : "gen_random_uuid()"}, 100,
          '${over.status ?? "pending"}' ${over.extra ? ", " + over.extra.split("=")[1] : ""})`;

describe("integridade entre restaurantes (chaves compostas)", () => {
  it("bebida não aceita categoria de outro restaurante", async () => {
    await db.as(postgres, async (s) => {
      const error = await s.fails(
        `insert into public.products (restaurant_id, category_id, name, price_cents)
         values ('${VIEIRAS_ID}', '${OUTRO_CATEGORY}', 'Bebida invasora', 1000)`,
      );
      expect(error.code).toBe(FK_VIOLATION);
    });
  });

  it("bebida do Vieiras aceita categoria do Vieiras (controle)", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `insert into public.products (restaurant_id, category_id, name, price_cents)
         values ('${VIEIRAS_ID}', '${vieirasCategory}', 'Bebida legítima', 1000)`,
      );
    });
  });

  it("editar a categoria de uma bebida para a de outro restaurante é recusado", async () => {
    await db.as(postgres, async (s) => {
      const error = await s.fails(
        `update public.products set category_id = '${OUTRO_CATEGORY}' where name = 'Brahma 600 ml'`,
      );
      expect(error.code).toBe(FK_VIOLATION);
    });
  });

  it("mesa e elemento da planta não aceitam área de outro restaurante", async () => {
    await db.as(postgres, async (s) => {
      expect(
        (
          await s.fails(
            `insert into public.tables (restaurant_id, area_id, number, x, y, w, h)
           values ('${VIEIRAS_ID}', '${OUTRO_AREA}', 50, 1, 1, 10, 10)`,
          )
        ).code,
      ).toBe(FK_VIOLATION);
      expect(
        (
          await s.fails(
            `insert into public.floor_elements (restaurant_id, area_id, kind, x, y, w, h)
           values ('${VIEIRAS_ID}', '${OUTRO_AREA}', 'wall', 1, 1, 10, 10)`,
          )
        ).code,
      ).toBe(FK_VIOLATION);
    });
  });

  it("comanda, pedido, item e chamado não cruzam restaurantes", async () => {
    await db.as(postgres, async (s) => {
      // comanda do Vieiras numa mesa do Outro Bar
      expect(
        (
          await s.fails(`insert into public.table_sessions (restaurant_id, table_id, opened_at, closed_at)
           values ('${VIEIRAS_ID}', '${OUTRO_TABLE}', now() - interval '1 hour', now())`)
        ).code,
      ).toBe(FK_VIOLATION);
      // pedido do Vieiras numa mesa/comanda do Outro Bar
      expect(
        (await s.fails(newOrderSql({ table: OUTRO_TABLE, session: OUTRO_SESSION }))).code,
      ).toBe(FK_VIOLATION);
      // item apontando para bebida de outro restaurante
      const order = await s.first<{ id: string }>(
        "select id from public.orders where restaurant_id = $1 limit 1",
        [VIEIRAS_ID],
      );
      expect(
        (
          await s.fails(
            `insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
           values ('${VIEIRAS_ID}', '${order!.id}', 'd0000000-0000-4000-8000-000000000001', 'x', 1000, 1)`,
          )
        ).code,
      ).toBe(FK_VIOLATION);
      // chamado do Vieiras numa mesa do Outro Bar
      expect(
        (
          await s.fails(
            `insert into public.service_calls (restaurant_id, table_id, kind) values ('${VIEIRAS_ID}', '${OUTRO_TABLE}', 'waiter')`,
          )
        ).code,
      ).toBe(FK_VIOLATION);
      // quem fechou a comanda precisa ser do mesmo restaurante
      expect(
        (
          await s.fails(
            `update public.table_sessions set closed_at = now(), closed_by = '00000000-0000-4000-8000-00000000dead' where id = '${session1}'`,
          )
        ).code,
      ).toBe(FK_VIOLATION);
    });
  });

  it("o pedido precisa usar uma comanda da MESMA mesa", async () => {
    await db.as(postgres, async (s) => {
      // session1 é da mesa 1; o pedido aponta para a mesa 2
      const error = await s.fails(newOrderSql({ table: table2, session: session1 }));
      expect(error.code).toBe(FK_VIOLATION);
    });
  });

  it("restaurant_id nunca muda numa linha existente", async () => {
    await db.as(postgres, async (s) => {
      const error = await s.fails(
        `update public.categories set restaurant_id = '${OUTRO_ID}' where id = '${vieirasCategory}'`,
      );
      expect(error.code).toBe(CHECK_VIOLATION);
      expect(error.message).toContain("restaurant_id");
    });
  });
});

describe("dinheiro e limites", () => {
  it("preço negativo é recusado", async () => {
    await db.as(postgres, async (s) => {
      const insert = await s.fails(
        `insert into public.products (restaurant_id, category_id, name, price_cents)
         values ('${VIEIRAS_ID}', '${vieirasCategory}', 'Bebida de graça demais', -1)`,
      );
      expect(insert.code).toBe(CHECK_VIOLATION);
      expect(insert.constraint ?? insert.message).toContain("price_cents");
      expect(
        (
          await s.fails(
            "update public.products set price_cents = -100 where name = 'Brahma 600 ml'",
          )
        ).code,
      ).toBe(CHECK_VIOLATION);
    });
  });

  it("preço zero é aceito (cortesia) e preço decimal não existe (coluna inteira)", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `insert into public.products (restaurant_id, category_id, name, price_cents) values ('${VIEIRAS_ID}', '${vieirasCategory}', 'Cortesia', 0)`,
      );
      const type = await s.first<{ data_type: string }>(
        "select data_type from information_schema.columns where table_name = 'products' and column_name = 'price_cents'",
      );
      expect(type!.data_type).toBe("integer");
    });
  });

  it("totais, preços copiados e quantidades respeitam os limites", async () => {
    await db.as(postgres, async (s) => {
      const order = await s.first<{ id: string }>(
        "select id from public.orders where restaurant_id = $1 limit 1",
        [VIEIRAS_ID],
      );
      const item = (qty: number, price: number) =>
        `insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
         values ('${VIEIRAS_ID}', '${order!.id}', '${productId}', 'x', ${price}, ${qty})`;
      expect((await s.fails(item(0, 100))).code).toBe(CHECK_VIOLATION);
      expect((await s.fails(item(21, 100))).code).toBe(CHECK_VIOLATION);
      expect((await s.fails(item(1, -5))).code).toBe(CHECK_VIOLATION);
      await s.exec(item(20, 100));
      expect((await s.fails("update public.orders set total_cents = -1")).code).toBe(
        CHECK_VIOLATION,
      );
      expect((await s.fails(`update public.orders set note = '${"x".repeat(141)}'`)).code).toBe(
        CHECK_VIOLATION,
      );
    });
  });

  it("estado do pedido é um domínio fechado e coerente com os horários", async () => {
    await db.as(postgres, async (s) => {
      expect((await s.fails(newOrderSql({ status: "pago" }))).code).toBe(INVALID_TEXT);
      expect((await s.fails("update public.orders set status = 'delivered'")).code).toBe(
        CHECK_VIOLATION,
      ); // sem delivered_at
      expect((await s.fails("update public.orders set status = 'cancelled'")).code).toBe(
        CHECK_VIOLATION,
      ); // sem cancelled_at
      expect((await s.fails("update public.orders set cancel_reason = 'x'")).code).toBe(
        CHECK_VIOLATION,
      ); // motivo sem cancelamento
      expect(
        await s.affected("update public.orders set status = 'delivered', delivered_at = now()"),
      ).toBe(2);
    });
  });

  it("papel, origem, forma da mesa e tipo de elemento são domínios fechados", async () => {
    await db.as(postgres, async (s) => {
      expect((await s.fails("update public.profiles set role = 'admin'")).code).toBe(INVALID_TEXT);
      expect((await s.fails("update public.tables set shape = 'hexagon'")).code).toBe(INVALID_TEXT);
      expect((await s.fails("update public.floor_elements set kind = 'piano'")).code).toBe(
        INVALID_TEXT,
      );
      expect((await s.fails(newOrderSql({ extra: "source='web'" }))).code).toBe(INVALID_TEXT);
      expect(
        (
          await s.fails(
            `insert into public.service_calls (restaurant_id, table_id, kind) values ('${VIEIRAS_ID}', '${table1}', 'pizza')`,
          )
        ).code,
      ).toBe(INVALID_TEXT);
    });
  });

  it("restaurante recusa fuso inexistente, slug ruim, cor ruim e limites de tempo invertidos", async () => {
    await db.as(postgres, async (s) => {
      expect(
        (await s.fails("update public.restaurants set timezone = 'Marte/Olympus'")).code,
      ).toBeTruthy();
      expect((await s.fails("update public.restaurants set slug = 'Com Espaço'")).code).toBe(
        CHECK_VIOLATION,
      );
      expect((await s.fails("update public.restaurants set accent_color = 'verde'")).code).toBe(
        CHECK_VIOLATION,
      );
      expect((await s.fails("update public.restaurants set warn_after_s = 400")).code).toBe(
        CHECK_VIOLATION,
      );
      expect((await s.fails("update public.restaurants set service_fee_percent = -1")).code).toBe(
        CHECK_VIOLATION,
      );
    });
  });
});

describe("qr_token", () => {
  const ALPHABET = /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789]{12}$/;

  it("as mesas do seed têm token de 12 caracteres do alfabeto sem ambíguos, todos diferentes", async () => {
    const rows = await db.admin.rows<{ qr_token: string }>("select qr_token from public.tables");
    expect(rows.length).toBeGreaterThanOrEqual(15); // 14 do Vieiras + 1 do Outro Bar
    for (const { qr_token } of rows) {
      expect(qr_token).toHaveLength(12);
      expect(qr_token).toMatch(ALPHABET);
      expect(qr_token).not.toMatch(/[0OolI1]/);
    }
    expect(new Set(rows.map((r) => r.qr_token)).size).toBe(rows.length);
  });

  it("a função gera tokens válidos e distintos em quantidade", async () => {
    const rows = await db.admin.rows<{ t: string }>(
      "select private.generate_qr_token() as t from generate_series(1, 3000)",
    );
    const tokens = rows.map((r) => r.t);
    expect(new Set(tokens).size).toBe(3000);
    expect(tokens.every((t) => ALPHABET.test(t))).toBe(true);
    // todos os 56 símbolos aparecem (sorteio sem viés grosseiro)
    const seen = new Set(tokens.join("").split(""));
    expect(seen.size).toBe(56);
  });

  it("o banco recusa token com caractere ambíguo, tamanho errado ou repetido", async () => {
    await db.as(postgres, async (s) => {
      const withToken = (token: string, number: number) =>
        `insert into public.tables (restaurant_id, area_id, number, qr_token, x, y, w, h)
         values ('${VIEIRAS_ID}', '${vieirasArea}', ${number}, '${token}', 1, 1, 10, 10)`;
      expect((await s.fails(withToken("AAAAAAAAAAA0", 90))).code).toBe(CHECK_VIOLATION); // zero
      expect((await s.fails(withToken("AAAAAAAAAAAO", 90))).code).toBe(CHECK_VIOLATION); // letra O
      expect((await s.fails(withToken("AAAAAAAAAAAl", 90))).code).toBe(CHECK_VIOLATION); // l minúsculo
      expect((await s.fails(withToken("AAAAAAAAAAAI", 90))).code).toBe(CHECK_VIOLATION); // i maiúsculo
      expect((await s.fails(withToken("AAAAAAAAAAA1", 90))).code).toBe(CHECK_VIOLATION); // um
      expect((await s.fails(withToken("AAAAAAAAAAA", 90))).code).toBe(CHECK_VIOLATION); // 11 caracteres
      const existing = await s.first<{ qr_token: string }>(
        "select qr_token from public.tables where number = 1 and restaurant_id = $1",
        [VIEIRAS_ID],
      );
      expect((await s.fails(withToken(existing!.qr_token, 90))).code).toBe(UNIQUE_VIOLATION);
    });
  });
});

describe("unicidade", () => {
  it("(restaurant_id, number) é único em tables, e outro restaurante pode repetir o número", async () => {
    await db.as(postgres, async (s) => {
      const error = await s.fails(
        `insert into public.tables (restaurant_id, area_id, number, x, y, w, h) values ('${VIEIRAS_ID}', '${vieirasArea}', 1, 1, 1, 10, 10)`,
      );
      expect(error.code).toBe(UNIQUE_VIOLATION);
      // Outro Bar já tem a mesa 1: o mesmo número em restaurantes diferentes convive
      const numbers = await s.rows<{ n: number }>(
        "select count(*)::int n from public.tables where number = 1",
      );
      expect(numbers[0].n).toBe(2);
    });
  });

  it("uma só comanda aberta por mesa", async () => {
    await db.as(postgres, async (s) => {
      const second = await s.fails(
        `insert into public.table_sessions (restaurant_id, table_id) values ('${VIEIRAS_ID}', '${table1}')`,
      );
      expect(second.code).toBe(UNIQUE_VIOLATION);
      expect(second.message).toContain("table_sessions_one_open_per_table");
      // fechada a primeira, pode abrir outra
      await s.exec(`update public.table_sessions set closed_at = now() where id = '${session1}'`);
      await s.exec(
        `insert into public.table_sessions (restaurant_id, table_id) values ('${VIEIRAS_ID}', '${table1}')`,
      );
      // outra mesa abre a sua normalmente
      await s.exec(
        `insert into public.table_sessions (restaurant_id, table_id) values ('${VIEIRAS_ID}', '${table2}')`,
      );
    });
  });

  it("idempotency_key e public_id dos pedidos são únicos", async () => {
    await db.as(postgres, async (s) => {
      const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const publicId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      await s.exec(newOrderSql({ key, publicId }));
      expect((await s.fails(newOrderSql({ key }))).code).toBe(UNIQUE_VIOLATION);
      expect((await s.fails(newOrderSql({ publicId }))).code).toBe(UNIQUE_VIOLATION);
    });
  });

  it("o nome da categoria é único por restaurante, sem diferenciar maiúsculas", async () => {
    await db.as(postgres, async (s) => {
      expect(
        (
          await s.fails(
            `insert into public.categories (restaurant_id, name) values ('${VIEIRAS_ID}', 'CERVEJAS')`,
          )
        ).code,
      ).toBe(UNIQUE_VIOLATION);
      await s.exec(
        `insert into public.categories (restaurant_id, name) values ('${OUTRO_ID}', 'Doces')`,
      );
    });
  });
});

describe("business_day (dia de operação)", () => {
  const day = async (s: Session, ts: string, rid = VIEIRAS_ID) =>
    (await s.first<{ d: string | null }>(
      "select public.business_day($1::timestamptz, $2::uuid)::text as d",
      [ts, rid],
    ))!.d;

  it("01:30 de sábado em São Paulo ainda é o dia de sexta", async () => {
    await db.as(postgres, async (s) => {
      // 04:30 UTC = 01:30 em São Paulo (UTC-3), sábado 14/11/2026
      const row = await s.first<{ local: string; weekday: string }>(
        "select ('2026-11-14T04:30:00Z'::timestamptz at time zone 'America/Sao_Paulo')::text as local, to_char('2026-11-14T04:30:00Z'::timestamptz at time zone 'America/Sao_Paulo', 'FMDay') as weekday",
      );
      expect(row).toEqual({ local: "2026-11-14 01:30:00", weekday: "Saturday" });
      expect(await day(s, "2026-11-14T04:30:00Z")).toBe("2026-11-13"); // sexta
      const friday = await s.first<{ weekday: string }>(
        "select to_char('2026-11-13'::date, 'FMDay') as weekday",
      );
      expect(friday!.weekday).toBe("Friday");
    });
  });

  it("vira exatamente às 05:00 locais", async () => {
    await db.as(postgres, async (s) => {
      expect(await day(s, "2026-11-14T07:59:59Z")).toBe("2026-11-13"); // 04:59:59 em SP
      expect(await day(s, "2026-11-14T08:00:00Z")).toBe("2026-11-14"); // 05:00:00 em SP
      expect(await day(s, "2026-11-14T20:00:00Z")).toBe("2026-11-14"); // 17:00 em SP
      expect(await day(s, "2026-11-15T07:00:00Z")).toBe("2026-11-14"); // 04:00 de domingo ainda é sábado
    });
  });

  it("respeita a virada configurável e o fuso do restaurante", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `update public.restaurants set business_day_cutoff = '00:00' where id = '${VIEIRAS_ID}'`,
      );
      expect(await day(s, "2026-11-14T04:30:00Z")).toBe("2026-11-14");
      await s.exec(
        `update public.restaurants set business_day_cutoff = '06:30', timezone = 'America/Manaus' where id = '${VIEIRAS_ID}'`,
      );
      // 09:30 UTC = 05:30 em Manaus (UTC-4): antes de 06:30, ainda é o dia anterior
      expect(await day(s, "2026-11-14T09:30:00Z")).toBe("2026-11-13");
      expect(await day(s, "2026-11-14T10:30:00Z")).toBe("2026-11-14");
    });
  });

  it("restaurante inexistente devolve nulo, e quem não enxerga o restaurante também", async () => {
    await db.as(postgres, async (s) => {
      expect(
        await day(s, "2026-11-14T04:30:00Z", "99999999-9999-4999-8999-999999999999"),
      ).toBeNull();
    });
    // funcionário do Vieiras perguntando pelo Outro Bar: a RLS esconde o restaurante
    await db.as({ role: "authenticated", userId: BALCAO_ID }, async (s) => {
      expect(await day(s, "2026-11-14T04:30:00Z", OUTRO_ID)).toBeNull();
      expect(await day(s, "2026-11-14T04:30:00Z", VIEIRAS_ID)).toBe("2026-11-13");
    });
    // o dono também usa a função
    await db.as({ role: "authenticated", userId: DONO_ID }, async (s) => {
      expect(await day(s, "2026-11-14T04:30:00Z")).toBe("2026-11-13");
    });
  });
});

describe("updated_at e auditoria", () => {
  it("updated_at avança a cada edição e created_at não muda", async () => {
    await db.as(postgres, async (s) => {
      const before = await s.first<{ created_at: Date; updated_at: Date }>(
        "select created_at, updated_at from public.categories where id = $1",
        [vieirasCategory],
      );
      await s.exec(
        `update public.categories set sort_order = sort_order + 1 where id = '${vieirasCategory}'`,
      );
      const after = await s.first<{ created_at: Date; updated_at: Date }>(
        "select created_at, updated_at from public.categories where id = $1",
        [vieirasCategory],
      );
      expect(after!.created_at).toEqual(before!.created_at);
      expect(after!.updated_at.getTime()).toBeGreaterThan(before!.updated_at.getTime());
    });
  });

  it("grava insert, update e delete com antes e depois nas seis tabelas auditadas", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `insert into public.categories (restaurant_id, name) values ('${VIEIRAS_ID}', 'Auditada')`,
      );
      await s.exec("update public.categories set name = 'Auditada 2' where name = 'Auditada'");
      await s.exec("delete from public.categories where name = 'Auditada 2'");
      const log = await s.rows<{
        action: string;
        before_name: string | null;
        after_name: string | null;
      }>(
        `select action, before ->> 'name' as before_name, after ->> 'name' as after_name
         from public.audit_log where entity = 'categories' order by created_at, action desc`,
      );
      const actions = log.map((l) => l.action).sort();
      expect(actions).toEqual(["delete", "insert", "update"]);
      const update = log.find((l) => l.action === "update")!;
      expect(update).toMatchObject({ before_name: "Auditada", after_name: "Auditada 2" });
      expect(log.find((l) => l.action === "insert")!.before_name).toBeNull();
      expect(log.find((l) => l.action === "delete")!.after_name).toBeNull();

      const entities = await s.rows<{ entity: string }>(
        "select distinct entity from public.audit_log order by entity",
      );
      expect(entities.map((e) => e.entity)).toEqual(["categories"]);
    });
  });

  it("restaurants, products, tables, floor_elements e profiles também são auditadas; orders não", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(`update public.restaurants set name = 'V2' where id = '${VIEIRAS_ID}'`);
      await s.exec(
        "update public.products set price_cents = price_cents + 50 where name = 'Brahma 600 ml'",
      );
      await s.exec(
        "update public.tables set seats = 5 where number = 3 and restaurant_id = '" +
          VIEIRAS_ID +
          "'",
      );
      await s.exec(
        "update public.floor_elements set label = 'Bar' where kind = 'counter' and restaurant_id = '" +
          VIEIRAS_ID +
          "'",
      );
      await s.exec(`update public.profiles set full_name = 'Novo Nome' where id = '${BALCAO_ID}'`);
      await s.exec(
        "update public.orders set note = 'sem gelo' where restaurant_id = '" + VIEIRAS_ID + "'",
      );
      const entities = await s.rows<{ entity: string }>(
        "select distinct entity from public.audit_log order by entity",
      );
      expect(entities.map((e) => e.entity)).toEqual([
        "floor_elements",
        "products",
        "profiles",
        "restaurants",
        "tables",
      ]);
      const restaurantRow = await s.first<{ restaurant_id: string; entity_id: string }>(
        "select restaurant_id, entity_id from public.audit_log where entity = 'restaurants'",
      );
      expect(restaurantRow).toEqual({ restaurant_id: VIEIRAS_ID, entity_id: VIEIRAS_ID });
    });
  });

  it("updates que só mudam updated_at ou o batimento do painel não geram registro", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `update public.categories set updated_at = now() where id = '${vieirasCategory}'`,
      );
      await s.exec("update public.restaurants set panel_last_seen_at = now()");
      const n = await s.first<{ n: number }>("select count(*)::int n from public.audit_log");
      expect(n!.n).toBe(0);
    });
  });
});
