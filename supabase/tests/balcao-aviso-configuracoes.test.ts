import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Session, type TestDb } from "./helpers/db";
import { BALCAO_ID, createSecondRestaurant, OUTRO_ID, VIEIRAS_ID } from "./helpers/fixtures";

/**
 * Aviso de configurações do balcão (etapa 3, CP2): gatilhos que publicam `settings_changed` e
 * `table_session_changed` em balcao:<restaurant_id> quando pausa, interruptor, bloqueio de mesa e
 * fechamento de comanda mudam. No PGlite o schema realtime é um shim mínimo (supabase/tests/shim.sql);
 * a política de leitura do canal é a do CP1 (balcao-tempo-real.test.ts) e vale para todo evento do tópico.
 */

type Res = { ok: boolean; code?: string; public_id?: string; [key: string]: unknown };
type Message = { topic: string; event: string; private: boolean; payload: Record<string, unknown> };

let db: TestDb;
const TOPIC = `balcao:${VIEIRAS_ID}`;
const OUTRO_TOPIC = `balcao:${OUTRO_ID}`;
const tokens: Record<number, string> = {};
const tableId: Record<number, string> = {};
const productId: Record<string, string> = {};
const BRAHMA = "Brahma 600 ml";

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  await db.admin.exec(`
    update public.restaurants set require_live_panel = false;
    delete from public.audit_log;
  `);
  for (const t of await db.admin.rows<{ id: string; number: number; qr_token: string }>(
    "select id, number, qr_token from public.tables where restaurant_id = $1",
    [VIEIRAS_ID],
  )) {
    tokens[t.number] = t.qr_token;
    tableId[t.number] = t.id;
  }
  for (const p of await db.admin.rows<{ id: string; name: string }>(
    "select id, name from public.products where restaurant_id = $1",
    [VIEIRAS_ID],
  )) {
    productId[p.name] = p.id;
  }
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
async function call(s: Session, who: string, sql: string, params: unknown[] = []): Promise<Res> {
  await become(s, who);
  return (await s.first<{ r: Res }>(`select ${sql} as r`, params))!.r;
}
const messages = async (s: Session): Promise<Message[]> => {
  await become(s, "postgres");
  return s.rows<Message>(
    "select topic, event, private, payload from realtime.messages order by inserted_at, id",
  );
};
const clearMessages = async (s: Session) => {
  await become(s, "postgres");
  await s.exec("delete from realtime.messages");
};
const resumo = (sent: Message[]) =>
  sent.map((m) => [m.event, m.payload.scope ?? null, m.payload.op]);

async function pedidoDeMesa(s: Session, table: number): Promise<string> {
  await become(s, "postgres");
  const row = await s.first<{ r: Res }>(
    "select private.place_order_at(null, $1, $2::uuid, $3::uuid, $4::jsonb, null) as r",
    [
      tokens[table],
      randomUUID(),
      randomUUID(),
      JSON.stringify([{ product_id: productId[BRAHMA], quantity: 1 }]),
    ],
  );
  expect(row!.r.ok, JSON.stringify(row!.r)).toBe(true);
  return row!.r.public_id as string;
}

// ------------------------------------------------------------------------------------------
describe("restaurants: pausa, interruptor e demais configurações do painel", () => {
  it("pausar e retomar publicam settings_changed, só com escopo e operação (nada do valor)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      const pausa = await call(s, BALCAO_ID, "public.set_ordering_paused(10)");
      expect(pausa.ok).toBe(true);
      let sent = await messages(s);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ topic: TOPIC, event: "settings_changed", private: true });
      expect(sent[0].payload).toMatchObject({ scope: "restaurant", op: "update" });
      // o Realtime acrescenta um "id" aleatório da mensagem; nenhum valor de coluna vai junto
      expect(Object.keys(sent[0].payload).sort()).toEqual(["id", "op", "scope"]);
      expect(JSON.stringify(sent[0])).not.toContain(String(pausa.paused_until));

      await clearMessages(s);
      await call(s, BALCAO_ID, "public.set_ordering_paused(0)");
      sent = await messages(s);
      expect(resumo(sent)).toEqual([["settings_changed", "restaurant", "update"]]);
    });
  });

  it("repetir o mesmo valor não publica (a pausa nula continua nula)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await call(s, BALCAO_ID, "public.set_ordering_paused(0)");
      await clearMessages(s);
      await call(s, BALCAO_ID, "public.set_ordering_paused(0)");
      await become(s, "postgres");
      await s.exec(
        "update public.restaurants set ordering_enabled = ordering_enabled, simple_mode = simple_mode",
      );
      expect(await messages(s)).toEqual([]);
    });
  });

  it("interruptor de pedidos, modo simples e limites de espera publicam", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      for (const set of [
        "ordering_enabled = false",
        "simple_mode = true",
        "warn_after_s = 120, late_after_s = 300",
        "require_live_panel = true",
        "opening_hours = '{}'::jsonb",
        "business_day_cutoff = '04:00'",
      ]) {
        await clearMessages(s);
        await become(s, "postgres");
        await s.exec(`update public.restaurants set ${set} where id = '${VIEIRAS_ID}'`);
        expect(resumo(await messages(s)), set).toEqual([
          ["settings_changed", "restaurant", "update"],
        ]);
      }
    });
  });

  it("o batimento do painel (a cada 30 s), o nome e o aviso do cliente NÃO publicam", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      for (let i = 0; i < 3; i++) {
        expect(await call(s, BALCAO_ID, "public.record_panel_heartbeat()")).toMatchObject({
          ok: true,
        });
      }
      await become(s, "postgres");
      await s.exec(
        "update public.restaurants set name = name || ' ', notice_text = 'aviso', notice_active = true, service_fee_percent = 10",
      );
      expect(await messages(s)).toEqual([]);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("tables: bloqueio, ativação e mesas novas", () => {
  it("bloquear e liberar uma mesa publicam (escopo table); repetir não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      expect(
        await call(s, BALCAO_ID, "public.set_table_ordering_blocked($1::uuid, true)", [tableId[3]]),
      ).toMatchObject({ ok: true });
      let sent = await messages(s);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ topic: TOPIC, event: "settings_changed" });
      expect(sent[0].payload).toMatchObject({ scope: "table", op: "update" });
      expect(Object.keys(sent[0].payload).sort()).toEqual(["id", "op", "scope"]);
      expect(JSON.stringify(sent[0])).not.toContain(tableId[3]);

      await clearMessages(s);
      await call(s, BALCAO_ID, "public.set_table_ordering_blocked($1::uuid, true)", [tableId[3]]);
      expect(await messages(s)).toEqual([]);

      await call(s, BALCAO_ID, "public.set_table_ordering_blocked($1::uuid, false)", [tableId[3]]);
      sent = await messages(s);
      expect(resumo(sent)).toEqual([["settings_changed", "table", "update"]]);
    });
  });

  it("ativar/desativar e renumerar publicam; mexer na planta (posição, tamanho) não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      await become(s, "postgres");
      await s.exec(
        "update public.tables set x = x + 1, y = y + 1, w = w + 1, h = h + 1, rotation = 90",
      );
      expect(await messages(s)).toEqual([]);

      await s.exec(`update public.tables set active = false where id = '${tableId[2]}'`);
      expect(resumo(await messages(s))).toEqual([["settings_changed", "table", "update"]]);
      await clearMessages(s);
      await s.exec(`update public.tables set seats = seats + 1 where id = '${tableId[2]}'`);
      expect(resumo(await messages(s))).toEqual([["settings_changed", "table", "update"]]);
    });
  });

  it("mesa nova publica; a mesa técnica (Mesa 0, criada pelo pedido de teste) não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      await become(s, "postgres");
      await s.exec(`
        insert into public.tables (restaurant_id, area_id, number, x, y, w, h)
        select restaurant_id, area_id, 99, 0, 0, 1, 1 from public.tables where id = '${tableId[1]}'`);
      expect(resumo(await messages(s))).toEqual([["settings_changed", "table", "insert"]]);

      await clearMessages(s);
      const teste = await call(s, BALCAO_ID, "public.create_test_order()");
      expect(teste.ok, JSON.stringify(teste)).toBe(true);
      // o pedido de teste avisa como pedido; a criação da Mesa 0 não gera aviso de configuração
      expect((await messages(s)).map((m) => m.event)).toEqual(["order_changed"]);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("table_sessions: fechar a mesa", () => {
  it("fechar a comanda publica table_session_changed; repetir não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await pedidoDeMesa(s, 4);
      await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [id]);
      await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [id]);
      await clearMessages(s);

      const fechada = await call(s, BALCAO_ID, "public.close_table_session($1::uuid, false)", [
        tableId[4],
      ]);
      expect(fechada).toMatchObject({ ok: true, closed: true });
      const sent = await messages(s);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ topic: TOPIC, event: "table_session_changed" });
      expect(Object.keys(sent[0].payload).sort()).toEqual(["id", "op"]);

      await clearMessages(s);
      const outra = await call(s, BALCAO_ID, "public.close_table_session($1::uuid, false)", [
        tableId[4],
      ]);
      expect(outra).toMatchObject({ ok: true, closed: false });
      expect(await messages(s)).toEqual([]);
    });
  });

  it("abrir a comanda pelo primeiro pedido do celular cria a ficha (table_session_changed) + order_changed; pedido direto do balcão só order_changed", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      await pedidoDeMesa(s, 5);
      expect((await messages(s)).map((m) => m.event)).toEqual([
        "table_session_changed",
        "order_changed",
      ]);

      await clearMessages(s);
      await call(s, BALCAO_ID, "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid)", [
        tableId[6],
        JSON.stringify([{ product_id: productId[BRAHMA], quantity: 1 }]),
        randomUUID(),
      ]);
      expect((await messages(s)).map((m) => m.event)).toEqual(["order_changed"]);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("isolamento e robustez", () => {
  it("cada restaurante publica só no próprio tópico", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      await become(s, "postgres");
      await s.exec(
        "update public.restaurants set ordering_enabled = false where id = '" + OUTRO_ID + "'",
      );
      await call(s, BALCAO_ID, "public.set_ordering_paused(20)");
      const sent = await messages(s);
      expect(sent.map((m) => m.topic).sort()).toEqual([OUTRO_TOPIC, TOPIC].sort());
      expect(new Set(sent.map((m) => m.event))).toEqual(new Set(["settings_changed"]));
    });
  });

  it("falha na publicação NUNCA derruba a gravação (pausa, bloqueio e fechamento seguem)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await pedidoDeMesa(s, 6);
      await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [id]);
      await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [id]);

      await clearMessages(s); // os avisos dos avanços acima não interessam
      await s.exec(`
        create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true)
        returns void language plpgsql as $$ begin raise exception 'realtime fora do ar'; end $$;
      `);
      const pausa = await call(s, BALCAO_ID, "public.set_ordering_paused(30)");
      expect(pausa.ok).toBe(true);
      const bloqueio = await call(
        s,
        BALCAO_ID,
        "public.set_table_ordering_blocked($1::uuid, true)",
        [tableId[7]],
      );
      expect(bloqueio).toMatchObject({ ok: true, ordering_blocked: true });
      const fechada = await call(s, BALCAO_ID, "public.close_table_session($1::uuid, false)", [
        tableId[6],
      ]);
      expect(fechada).toMatchObject({ ok: true, closed: true });

      await become(s, "postgres");
      const gravado = await s.first<{ pausado: boolean; bloqueada: boolean }>(
        `select (select ordering_paused_until is not null from public.restaurants where id = '${VIEIRAS_ID}') as pausado,
                (select ordering_blocked from public.tables where id = '${tableId[7]}') as bloqueada`,
      );
      expect(gravado).toEqual({ pausado: true, bloqueada: true });
      expect(await messages(s)).toEqual([]);
    });
  });

  it("a função do gatilho não é executável por anon nem authenticated", async () => {
    const fn = await db.admin.first<{ auth: boolean; anon: boolean; pub: boolean }>(
      `select has_function_privilege('authenticated', 'private.notify_balcao_settings()', 'execute') as auth,
              has_function_privilege('anon', 'private.notify_balcao_settings()', 'execute') as anon,
              has_function_privilege('public', 'private.notify_balcao_settings()', 'execute') as pub`,
    );
    expect(fn).toEqual({ auth: false, anon: false, pub: false });
  });
});
