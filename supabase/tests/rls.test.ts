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

let db: TestDb;

const anon = { role: "anon" } as const;
const dono = { role: "authenticated", userId: DONO_ID } as const;
const balcao = { role: "authenticated", userId: BALCAO_ID } as const;
const outroDono = { role: "authenticated", userId: OUTRO_DONO_ID } as const;
const outroFunc = { role: "authenticated", userId: OUTRO_FUNC_ID } as const;
const server = { role: "service_role" } as const;

const PUBLIC_TABLES = [
  "restaurants",
  "profiles",
  "categories",
  "products",
  "floor_areas",
  "floor_elements",
  "tables",
  "table_sessions",
  "session_tabs",
  "orders",
  "order_items",
  "missing_item_reports",
  "service_calls",
  "audit_log",
] as const;

// 42501 = insufficient_privilege (permissão negada ou violação de RLS ou das guardas)
const PERMISSION_DENIED = "42501";

const count = async (s: Session, sql: string, params?: unknown[]) =>
  Number((await s.first<{ n: number }>(sql, params))!.n);

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  await createVieirasOrder(db.admin, 1);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("visitante (anon)", () => {
  it.each(PUBLIC_TABLES)("não lê %s", async (table) => {
    await db.as(anon, async (s) => {
      const error = await s.fails(`select * from public.${table}`);
      expect(error.code).toBe(PERMISSION_DENIED);
    });
  });

  it("não escreve em nada", async () => {
    await db.as(anon, async (s) => {
      expect((await s.fails("update public.products set price_cents = 1")).code).toBe(
        PERMISSION_DENIED,
      );
      expect((await s.fails("delete from public.categories")).code).toBe(PERMISSION_DENIED);
      expect(
        (
          await s.fails(
            `insert into public.orders (restaurant_id, daily_number, table_id, session_id, idempotency_key, total_cents)
             select restaurant_id, 99, table_id, id, gen_random_uuid(), 0 from public.table_sessions limit 1`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
    });
  });

  it("não chama as funções internas nem a de dia de operação", async () => {
    await db.as(anon, async (s) => {
      expect((await s.fails("select private.is_staff(gen_random_uuid())")).code).toBe(
        PERMISSION_DENIED,
      );
      expect((await s.fails(`select public.business_day(now(), '${VIEIRAS_ID}')`)).code).toBe(
        PERMISSION_DENIED,
      );
    });
  });
});

describe("funcionário (staff) do Vieiras", () => {
  it("lê o cardápio, as mesas e a planta do próprio restaurante", async () => {
    await db.as(balcao, async (s) => {
      expect(await count(s, "select count(*) n from public.products")).toBe(24);
      expect(await count(s, "select count(*) n from public.categories")).toBe(11);
      expect(await count(s, "select count(*) n from public.tables")).toBe(14);
      expect(await count(s, "select count(*) n from public.floor_elements")).toBe(4);
      expect(await count(s, "select count(*) n from public.profiles")).toBe(2);
      expect(await count(s, "select count(*) n from public.orders")).toBe(1);
      expect(await count(s, "select count(*) n from public.order_items")).toBe(1);
    });
  });

  it("NÃO lê nada do segundo restaurante, em nenhuma tabela", async () => {
    await db.as(balcao, async (s) => {
      for (const table of PUBLIC_TABLES) {
        if (table === "audit_log") continue;
        const column = table === "restaurants" ? "id" : "restaurant_id";
        expect(
          await count(s, `select count(*) n from public.${table} where ${column} = $1`, [OUTRO_ID]),
          table,
        ).toBe(0);
      }
      const restaurants = await s.rows<{ slug: string }>("select slug from public.restaurants");
      expect(restaurants).toEqual([{ slug: "vieiras" }]);
    });
  });

  it("NÃO edita o preço de uma bebida sem delegação; com delegação de cardápio edita", async () => {
    await db.as(balcao, async (s) => {
      const error = await s.fails(
        "update public.products set price_cents = 1550 where name = 'Brahma 600 ml'",
      );
      expect(error.code).toBe(PERMISSION_DENIED);
    });

    await db.as(dono, async (s) => {
      await s.exec("select public.set_staff_delegation('menu', true, null)");
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${BALCAO_ID}","role":"authenticated"}', true)`,
      );
      expect(
        await s.affected(
          "update public.products set price_cents = 1550 where name = 'Brahma 600 ml'",
        ),
      ).toBe(1);
      const row = await s.first<{ price_cents: number }>(
        "select price_cents from public.products where name = 'Brahma 600 ml'",
      );
      expect(row!.price_cents).toBe(1550);
    });
  });

  it("sem delegação só marca bebida como esgotada/disponível; com delegação arquiva e cria bebida/categoria", async () => {
    await db.as(balcao, async (s) => {
      expect(
        await s.affected(
          "update public.products set is_available = false where name = 'Skol lata 269 ml'",
        ),
      ).toBe(1);
      expect(
        (
          await s.fails(
            "update public.products set archived_at = now() where name = 'Red Bull 250 ml'",
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (
          await s.fails(
            `insert into public.categories (restaurant_id, name) values ('${VIEIRAS_ID}', 'Petiscos')`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (
          await s.fails(
            `insert into public.products (restaurant_id, category_id, name, price_cents)
             select restaurant_id, id, 'Porção de batata', 3000 from public.categories where name = 'Cervejas'`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
    });

    await db.as(dono, async (s) => {
      await s.exec("select public.set_staff_delegation('menu', true, null)");
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${BALCAO_ID}","role":"authenticated"}', true)`,
      );
      expect(
        await s.affected(
          "update public.products set archived_at = now() where name = 'Red Bull 250 ml'",
        ),
      ).toBe(1);
      await s.exec(
        `insert into public.categories (restaurant_id, name) values ('${VIEIRAS_ID}', 'Petiscos')`,
      );
      await s.exec(
        `insert into public.products (restaurant_id, category_id, name, price_cents)
         select restaurant_id, id, 'Porção de batata', 3000 from public.categories where name = 'Petiscos'`,
      );
    });
  });

  it("não cria nem move produto para o outro restaurante", async () => {
    await db.as(balcao, async (s) => {
      const insert = await s.fails(
        `insert into public.categories (restaurant_id, name) values ('${OUTRO_ID}', 'Invasora')`,
      );
      expect(insert.code).toBe(PERMISSION_DENIED);
      // não consegue nem trocar o restaurante de um produto (sem privilégio na coluna)
      const move = await s.fails(`update public.products set restaurant_id = '${OUTRO_ID}'`);
      expect(move.code).toBe(PERMISSION_DENIED);
    });
  });

  it("não apaga produto (arquiva-se) e não apaga categoria", async () => {
    await db.as(balcao, async (s) => {
      expect((await s.fails("delete from public.products")).code).toBe(PERMISSION_DENIED);
      expect(await s.affected("delete from public.categories")).toBe(0); // RLS: só o dono apaga
    });
  });

  it("altera pausa sem delegação; aviso exige delegação de cardápio", async () => {
    await db.as(balcao, async (s) => {
      expect(
        await s.affected(
          "update public.restaurants set ordering_paused_until = now() + interval '10 minutes'",
        ),
      ).toBe(1);
      expect(
        (
          await s.fails(
            "update public.restaurants set notice_text = 'Happy hour até 19h', notice_active = true",
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
    });

    await db.as(dono, async (s) => {
      await s.exec("select public.set_staff_delegation('menu', true, null)");
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${BALCAO_ID}","role":"authenticated"}', true)`,
      );
      expect(
        await s.affected(
          `update public.restaurants set notice_text = 'Happy hour até 19h', notice_active = true,
             ordering_paused_until = now() + interval '10 minutes'`,
        ),
      ).toBe(1);
      const row = await s.first<{ notice_text: string; notice_active: boolean }>(
        "select notice_text, notice_active from public.restaurants",
      );
      expect(row).toEqual({ notice_text: "Happy hour até 19h", notice_active: true });
    });
  });

  it.each([
    ["name", "name = 'Outro nome'"],
    ["slug", "slug = 'outro-slug'"],
    ["ordering_enabled", "ordering_enabled = false"],
    ["service_fee_percent", "service_fee_percent = 0"],
    ["simple_mode", "simple_mode = true"],
    ["warn_after_s", "warn_after_s = 60"],
    ["business_day_cutoff", "business_day_cutoff = '00:00'"],
    ["timezone", "timezone = 'UTC'"],
    ["aviso junto de outro campo", "notice_text = 'x', name = 'Outro nome'"],
  ])("NÃO altera %s no restaurante", async (_campo, set) => {
    await db.as(balcao, async (s) => {
      const error = await s.fails(`update public.restaurants set ${set}`);
      expect(error.code).toBe(PERMISSION_DENIED);
    });
  });

  it("não lê o audit_log, mesmo depois de alterar dados", async () => {
    await db.as(balcao, async (s) => {
      await s.exec("update public.products set is_available = false where name = 'Brahma 600 ml'");
      expect(await count(s, "select count(*) n from public.audit_log")).toBe(0);
    });
  });

  it("não muda o próprio papel nem o de ninguém (perfis são do dono)", async () => {
    await db.as(balcao, async (s) => {
      expect(
        await s.affected(`update public.profiles set role = 'owner' where id = '${BALCAO_ID}'`),
      ).toBe(0);
      expect(
        await s.affected(`update public.profiles set role = 'staff' where id = '${DONO_ID}'`),
      ).toBe(0);
      expect(await s.affected("update public.profiles set full_name = 'Fulano'")).toBe(0);
      expect(
        (await s.first<{ role: string }>(
          `select role::text from public.profiles where id = '${BALCAO_ID}'`,
        ))!.role,
      ).toBe("staff");
    });
  });

  it("não cria nem edita perfil, e não mexe em mesas e planta", async () => {
    await db.as(balcao, async (s) => {
      expect(
        (
          await s.fails(
            `insert into public.profiles (id, restaurant_id, full_name, role) values (gen_random_uuid(), '${VIEIRAS_ID}', 'X', 'owner')`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
      expect(await s.affected("update public.tables set seats = 99")).toBe(0);
      expect(await s.affected("delete from public.tables")).toBe(0);
      expect(await s.affected("update public.floor_elements set x = 1")).toBe(0);
      expect(
        (
          await s.fails(`insert into public.tables (restaurant_id, area_id, number, x, y, w, h)
                        select restaurant_id, id, 99, 1, 1, 10, 10 from public.floor_areas`)
        ).code,
      ).toBe(PERMISSION_DENIED);
      // qr_token só muda por função própria: sem privilégio na coluna
      expect((await s.fails("update public.tables set qr_token = 'AAAAAAAAAAAA'")).code).toBe(
        PERMISSION_DENIED,
      );
    });

    await db.as(dono, async (s) => {
      await s.exec("select public.set_staff_delegation('tables_qr', true, null)");
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${BALCAO_ID}","role":"authenticated"}', true)`,
      );
      await s.exec(
        `insert into public.tables (restaurant_id, area_id, number, x, y, w, h)
         select restaurant_id, id, 99, 1, 1, 10, 10 from public.floor_areas`,
      );
      expect(await s.affected("update public.tables set seats = 6 where number = 99")).toBe(1);
      expect((await s.fails("update public.tables set qr_token = 'AAAAAAAAAAAA'")).code).toBe(
        PERMISSION_DENIED,
      );
    });
  });

  it("pedidos, itens, comandas e chamados: só leitura nesta etapa", async () => {
    await db.as(balcao, async (s) => {
      expect((await s.fails("update public.orders set status = 'delivered'")).code).toBe(
        PERMISSION_DENIED,
      );
      expect((await s.fails("delete from public.orders")).code).toBe(PERMISSION_DENIED);
      expect((await s.fails("update public.order_items set quantity = 5")).code).toBe(
        PERMISSION_DENIED,
      );
      expect((await s.fails("delete from public.order_items")).code).toBe(PERMISSION_DENIED);
      expect((await s.fails("update public.table_sessions set closed_at = now()")).code).toBe(
        PERMISSION_DENIED,
      );
      expect(
        (
          await s.fails(
            `insert into public.service_calls (restaurant_id, table_id, kind)
             select restaurant_id, id, 'waiter' from public.tables limit 1`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (
          await s.fails(
            `insert into public.orders (restaurant_id, daily_number, table_id, session_id, idempotency_key, total_cents)
             select restaurant_id, 2, table_id, id, gen_random_uuid(), 0 from public.table_sessions limit 1`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
    });
  });

  it("não escreve no audit_log nem apaga rastros", async () => {
    await db.as(balcao, async (s) => {
      expect(
        (
          await s.fails(
            `insert into public.audit_log (restaurant_id, action, entity) values ('${VIEIRAS_ID}', 'insert', 'x')`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
      expect((await s.fails("delete from public.audit_log")).code).toBe(PERMISSION_DENIED);
    });
  });

  it("funcionário desativado perde o acesso a tudo", async () => {
    await db.as(dono, async (s) => {
      expect(
        await s.affected(`update public.profiles set active = false where id = '${BALCAO_ID}'`),
      ).toBe(1);
      // agora a mesma transação passa a agir como o funcionário desativado
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${BALCAO_ID}","role":"authenticated"}', true)`,
      );
      expect(await count(s, "select count(*) n from public.products")).toBe(0);
      expect(await count(s, "select count(*) n from public.restaurants")).toBe(0);
      expect(await s.affected("update public.products set price_cents = 1")).toBe(0);
    });
  });
});

describe("dono do Vieiras", () => {
  it("lê tudo do próprio restaurante, inclusive a auditoria", async () => {
    await db.as(dono, async (s) => {
      expect(await count(s, "select count(*) n from public.products")).toBe(24);
      expect(await count(s, "select count(*) n from public.profiles")).toBe(2);
      expect(await count(s, "select count(*) n from public.audit_log")).toBe(0); // seed limpou o histórico
    });
  });

  it("vê a alteração de preço registrada na auditoria (usuário, antes e depois)", async () => {
    await db.as(dono, async (s) => {
      await s.exec("update public.products set price_cents = 1500 where name = 'Brahma 600 ml'");
      const log = await s.rows<{
        user_id: string;
        action: string;
        entity: string;
        before_price: number;
        after_price: number;
        restaurant_id: string;
      }>(
        `select user_id, action, entity, (before ->> 'price_cents')::int as before_price,
                (after ->> 'price_cents')::int as after_price, restaurant_id
         from public.audit_log where entity = 'products'`,
      );
      expect(log).toEqual([
        {
          user_id: DONO_ID,
          action: "update",
          entity: "products",
          before_price: 1400,
          after_price: 1500,
          restaurant_id: VIEIRAS_ID,
        },
      ]);
    });
  });

  it("vê no audit_log a mudança feita por um funcionário", async () => {
    await db.as(dono, async (s) => {
      await s.exec("select public.set_staff_delegation('menu', true, null)");
      // age como funcionário na mesma transação, depois volta a ser o dono
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${BALCAO_ID}","role":"authenticated"}', true)`,
      );
      await s.exec("update public.products set price_cents = 1777 where name = 'Chope 300 ml'");
      await s.exec(
        `select set_config('request.jwt.claims', '{"sub":"${DONO_ID}","role":"authenticated"}', true)`,
      );
      const log = await s.rows<{ user_id: string }>(
        "select user_id from public.audit_log where entity = 'products' and (after ->> 'price_cents')::int = 1777",
      );
      expect(log).toEqual([{ user_id: BALCAO_ID }]);
    });
  });

  it("não altera o próprio papel nem o próprio status, mas altera os de outras pessoas", async () => {
    await db.as(dono, async (s) => {
      expect(
        (await s.fails(`update public.profiles set role = 'staff' where id = '${DONO_ID}'`)).code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (await s.fails(`update public.profiles set active = false where id = '${DONO_ID}'`)).code,
      ).toBe(PERMISSION_DENIED);
      expect(
        await s.affected(`update public.profiles set role = 'owner' where id = '${BALCAO_ID}'`),
      ).toBe(1);
      // trocar o próprio nome pode
      expect(
        await s.affected(
          `update public.profiles set full_name = 'Dono Vieiras 2' where id = '${DONO_ID}'`,
        ),
      ).toBe(1);
    });
  });

  it("edita todas as configurações do restaurante e registra na auditoria", async () => {
    await db.as(dono, async (s) => {
      expect(
        await s.affected(
          "update public.restaurants set name = 'Vieiras Bar', simple_mode = true, warn_after_s = 120, late_after_s = 300",
        ),
      ).toBe(1);
      const log = await s.first<{ n: number }>(
        "select count(*) n from public.audit_log where entity = 'restaurants' and action = 'update'",
      );
      expect(Number(log!.n)).toBe(1);
    });
  });

  it("o batimento do painel (panel_last_seen_at) não polui a auditoria", async () => {
    await db.as(dono, async (s) => {
      await s.exec("update public.restaurants set panel_last_seen_at = now()");
      expect(await count(s, "select count(*) n from public.audit_log")).toBe(0);
    });
  });

  it("cria e edita mesas e elementos da planta; o token nasce no banco", async () => {
    await db.as(dono, async (s) => {
      await s.exec(
        `insert into public.tables (restaurant_id, area_id, number, shape, x, y, w, h)
         select restaurant_id, id, 15, 'round', 900, 600, 60, 60 from public.floor_areas`,
      );
      const created = await s.first<{ qr_token: string }>(
        "select qr_token from public.tables where number = 15",
      );
      expect(created!.qr_token).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{12}$/);
      expect(await s.affected("update public.tables set seats = 8 where number = 15")).toBe(1);
      expect(
        await s.affected("update public.floor_elements set x = 70 where kind = 'counter'"),
      ).toBe(1);
      expect(await s.affected("delete from public.tables where number = 15")).toBe(1);
      // o token só se muda por função própria, nem o dono tem privilégio na coluna
      expect(
        (await s.fails("update public.tables set qr_token = 'AAAAAAAAAAAA' where number = 1")).code,
      ).toBe(PERMISSION_DENIED);
      // apagar categoria é permitido ao dono (vazia); produto não se apaga
      await s.exec(
        `insert into public.categories (restaurant_id, name) values ('${VIEIRAS_ID}', 'Vazia')`,
      );
      expect(await s.affected("delete from public.categories where name = 'Vazia'")).toBe(1);
      expect((await s.fails("delete from public.products")).code).toBe(PERMISSION_DENIED);
    });
  });

  it("não escreve em pedidos nem no audit_log pela API (só o servidor)", async () => {
    await db.as(dono, async (s) => {
      expect((await s.fails("update public.orders set status = 'delivered'")).code).toBe(
        PERMISSION_DENIED,
      );
      expect(
        (
          await s.fails(
            `insert into public.audit_log (restaurant_id, action, entity) values ('${VIEIRAS_ID}', 'insert', 'x')`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
    });
  });
});

describe("dono e funcionário do outro restaurante", () => {
  it("o dono do Outro Bar não vê nada do Vieiras, nem a auditoria", async () => {
    await db.as(outroDono, async (s) => {
      // gera uma linha de auditoria própria, para provar que só enxerga a dele
      await s.exec(
        "update public.products set price_cents = 1100 where name = 'Cerveja do Outro Bar'",
      );
      for (const table of PUBLIC_TABLES) {
        const column = table === "restaurants" ? "id" : "restaurant_id";
        expect(
          await count(s, `select count(*) n from public.${table} where ${column} = $1`, [
            VIEIRAS_ID,
          ]),
          table,
        ).toBe(0);
      }
      expect(await count(s, "select count(*) n from public.products")).toBe(1);
      expect(await count(s, "select count(*) n from public.audit_log")).toBe(1);
      expect(await count(s, "select count(*) n from public.profiles")).toBe(2);
    });
  });

  it("não consegue editar dados do Vieiras (afeta zero linhas) nem criar dados lá", async () => {
    await db.as(outroDono, async (s) => {
      expect(
        await s.affected("update public.products set price_cents = 1 where restaurant_id = $1", [
          VIEIRAS_ID,
        ]),
      ).toBe(0);
      expect(
        await s.affected("update public.restaurants set name = 'Hackeado' where id = $1", [
          VIEIRAS_ID,
        ]),
      ).toBe(0);
      expect(
        await s.affected("update public.profiles set role = 'staff' where restaurant_id = $1", [
          VIEIRAS_ID,
        ]),
      ).toBe(0);
      expect(
        await s.affected("delete from public.tables where restaurant_id = $1", [VIEIRAS_ID]),
      ).toBe(0);
      const error = await s.fails(
        `insert into public.categories (restaurant_id, name) values ('${VIEIRAS_ID}', 'Invasora')`,
      );
      expect(error.code).toBe(PERMISSION_DENIED);
    });
  });

  it("o funcionário do Outro Bar vê só os dados do Outro Bar", async () => {
    await db.as(outroFunc, async (s) => {
      expect(await count(s, "select count(*) n from public.products")).toBe(1);
      expect(await count(s, "select count(*) n from public.orders")).toBe(1);
      expect(await count(s, "select count(*) n from public.tables")).toBe(1);
    });
  });

  it("usuário autenticado sem perfil não enxerga nada", async () => {
    await db.as(
      { role: "authenticated", userId: "99999999-9999-4999-8999-999999999999" },
      async (s) => {
        for (const table of PUBLIC_TABLES) {
          expect(await count(s, `select count(*) n from public.${table}`), table).toBe(0);
        }
      },
    );
  });
});

describe("servidor do site (service_role)", () => {
  it("lê e escreve em tudo, passando por cima da RLS", async () => {
    await db.as(server, async (s) => {
      expect(await count(s, "select count(*) n from public.products")).toBe(25); // 24 do Vieiras + 1 do Outro Bar
      expect(await count(s, "select count(*) n from public.restaurants")).toBe(2);
      expect(
        await s.affected("update public.orders set status = 'preparing', accepted_at = now()"),
      ).toBe(2);
      // alterações feitas pelo servidor ficam na auditoria sem usuário
      await s.exec("update public.products set price_cents = 1234 where name = 'Brahma 600 ml'");
      const log = await s.first<{ user_id: string | null }>(
        "select user_id from public.audit_log where entity = 'products' and (after ->> 'price_cents')::int = 1234",
      );
      expect(log!.user_id).toBeNull();
    });
  });

  it("pode mudar qualquer campo do restaurante (guarda de funcionário não se aplica)", async () => {
    await db.as(server, async (s) => {
      expect(
        await s.affected("update public.restaurants set name = 'Renomeado' where slug = 'vieiras'"),
      ).toBe(1);
    });
  });
});
