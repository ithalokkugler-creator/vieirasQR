import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, migrationFiles, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  DONO_ID,
  OUTRO_DONO_ID,
  OUTRO_FUNC_ID,
  OUTRO_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

/**
 * Tempo real e tarefas agendadas do balcão (etapa 3, CP1): gatilhos que publicam em
 * balcao:<restaurant_id>, a política de leitura de realtime.messages e as funções de limpeza.
 * No PGlite o schema realtime é um shim mínimo (supabase/tests/shim.sql); a prova com o Realtime
 * de verdade (supabase-js, canal privado) está em scripts/prova-realtime-privado.mts.
 */

type Res = { ok: boolean; code?: string; public_id?: string; [key: string]: unknown };
type Message = {
  topic: string;
  event: string;
  extension: string;
  private: boolean;
  payload: Record<string, unknown>;
};

let db: TestDb;
const PERMISSION_DENIED = "42501";
const TOPIC = `balcao:${VIEIRAS_ID}`;
const OUTRO_TOPIC = `balcao:${OUTRO_ID}`;

const tokens: Record<number, string> = {};
const tableId: Record<number, string> = {};
const productId: Record<string, string> = {};
let outroTable: string;
let outroProduct: string;
const BRAHMA = "Brahma 600 ml";
const item = (name: string, quantity = 1) => ({ product_id: productId[name], quantity });

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  await db.admin.exec(`
    update public.restaurants set require_live_panel = false;
    delete from public.audit_log;
    delete from realtime.messages; -- os avisos da carga inicial não interessam
  `);
  const tables = await db.admin.rows<{ id: string; number: number; qr_token: string }>(
    "select id, number, qr_token from public.tables where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const t of tables) {
    tokens[t.number] = t.qr_token;
    tableId[t.number] = t.id;
  }
  const products = await db.admin.rows<{ id: string; name: string }>(
    "select id, name from public.products where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const p of products) productId[p.name] = p.id;
  outroTable = (await db.admin.first<{ id: string }>(
    "select id from public.tables where restaurant_id = $1",
    [OUTRO_ID],
  ))!.id;
  outroProduct = (await db.admin.first<{ id: string }>(
    "select id from public.products where restaurant_id = $1",
    [OUTRO_ID],
  ))!.id;
}, 120_000);
afterAll(async () => {
  await db?.close();
});

type Who = "postgres" | "anon" | "service_role" | string;
async function become(s: Session, who: Who) {
  await s.exec("reset role");
  await s.rows("select set_config('request.jwt.claims', '', true)");
  if (who === "postgres") return;
  const authenticated = who !== "anon" && who !== "service_role";
  await s.exec(`set local role ${authenticated ? "authenticated" : who}`);
  const claims = authenticated ? { sub: who, role: "authenticated" } : { role: who };
  await s.rows("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
}
async function call(s: Session, who: Who, sql: string, params: unknown[] = []): Promise<Res> {
  await become(s, who);
  return (await s.first<{ r: Res }>(`select ${sql} as r`, params))!.r;
}
const count = async (s: Session, sql: string, params?: unknown[]) => {
  await become(s, "postgres");
  return Number((await s.first<{ n: number }>(sql, params))!.n);
};

async function qrOrder(
  s: Session,
  table = 1,
  client = randomUUID(),
  note: string | null = null,
): Promise<string> {
  await become(s, "postgres");
  const row = await s.first<{ r: Res }>(
    "select private.place_order_at(null, $1, $2::uuid, $3::uuid, $4::jsonb, $5) as r",
    [tokens[table], client, randomUUID(), JSON.stringify([item(BRAHMA, 2)]), note],
  );
  expect(row!.r.ok, JSON.stringify(row!.r)).toBe(true);
  return row!.r.public_id as string;
}
const messages = async (s: Session): Promise<Message[]> => {
  await become(s, "postgres");
  return s.rows<Message>(
    "select topic, event, extension, private, payload from realtime.messages order by inserted_at, id",
  );
};
const clearMessages = async (s: Session) => {
  await become(s, "postgres");
  await s.exec("delete from realtime.messages");
};

// ------------------------------------------------------------------------------------------
describe("gatilho de aviso (publica em balcao:<restaurant_id>)", () => {
  it("pedido novo: primeiro pedido do celular abre ficha (table_session_changed) + order_changed; segundo pedido do mesmo celular emite só order_changed", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const client = randomUUID();
      const id = await qrOrder(s, 1, client, "sem gelo, por favor");
      const sent = await messages(s);
      expect(sent.map((m) => m.event)).toEqual(["table_session_changed", "order_changed"]);
      expect(sent[0]).toMatchObject({
        topic: TOPIC,
        event: "table_session_changed",
        extension: "broadcast",
        private: true,
      });
      expect(Object.keys(sent[0].payload).sort()).toEqual(["id", "op"]);
      expect(sent[0].payload.op).toBe("insert");

      expect(sent[1]).toMatchObject({
        topic: TOPIC,
        event: "order_changed",
        extension: "broadcast",
        private: true,
      });
      expect(sent[1].payload).toMatchObject({ op: "insert", public_id: id });
      expect(Object.keys(sent[1].payload).sort()).toEqual(["id", "op", "public_id"]);

      // nada do cliente nas mensagens
      const text = JSON.stringify(sent);
      for (const secret of [
        client,
        "sem gelo",
        "client_id",
        "note",
        tokens[1],
        "total",
        "Brahma",
      ]) {
        expect(text, secret).not.toContain(secret);
      }

      // segundo pedido do mesmo celular na mesma ficha emite apenas order_changed
      await clearMessages(s);
      const id2 = await qrOrder(s, 1, client);
      const sent2 = await messages(s);
      expect(sent2).toHaveLength(1);
      expect(sent2[0]).toMatchObject({
        topic: TOPIC,
        event: "order_changed",
        payload: { op: "insert", public_id: id2 },
      });
    });
  });

  it("mudança de estado e de seen_at publicam; outras colunas e atualização sem mudança não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      await clearMessages(s);

      await call(s, BALCAO_ID, "public.mark_order_seen($1::uuid)", [id]);
      let sent = await messages(s);
      expect(sent.map((m) => [m.event, m.payload.op, m.payload.public_id])).toEqual([
        ["order_changed", "update", id],
      ]);

      await clearMessages(s);
      await call(s, BALCAO_ID, "public.mark_order_seen($1::uuid)", [id]); // já visto: nada muda
      expect(await messages(s)).toEqual([]);

      await call(s, BALCAO_ID, "public.advance_order($1::uuid, 'pending')", [id]);
      await call(s, DONO_ID, "public.advance_order($1::uuid, 'pending')", [id]); // segundo clique: nada
      sent = await messages(s);
      expect(sent).toHaveLength(1); // só o primeiro clique mudou o estado

      await clearMessages(s);
      await become(s, "postgres");
      await s.exec(
        `update public.orders set note = 'outra', total_cents = total_cents where public_id = '${id}'`,
      );
      await s.exec(`update public.orders set status = status where public_id = '${id}'`);
      expect(await messages(s)).toEqual([]);

      await call(s, BALCAO_ID, "public.advance_order($1::uuid, 'preparing')", [id]);
      await call(s, BALCAO_ID, "public.undo_delivery($1::uuid)", [id]);
      await call(s, BALCAO_ID, "public.staff_cancel_order($1::uuid, 'esgotou')", [id]);
      expect((await messages(s)).map((m) => m.payload.op)).toEqual(["update", "update", "update"]);
    });
  });

  it("cancelamento pelo balcão, pedido do balcão e pedido de teste também publicam (cancel_order_by_client revogada)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const client = randomUUID();
      const id = await qrOrder(s, 2, client);
      await clearMessages(s);
      await become(s, "service_role");
      const revogada = await s.fails("select public.cancel_order_by_client($1::uuid, $2::uuid)", [
        id,
        client,
      ]);
      expect(revogada.code).toBe(PERMISSION_DENIED);
      expect(await messages(s)).toEqual([]);

      await call(s, BALCAO_ID, "public.staff_cancel_order($1::uuid, 'esgotou')", [id]);
      expect((await messages(s)).map((m) => [m.event, m.payload.op])).toEqual([
        ["order_changed", "update"],
      ]);

      await clearMessages(s);
      await call(s, BALCAO_ID, "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid)", [
        tableId[3],
        JSON.stringify([item(BRAHMA)]),
        randomUUID(),
      ]);
      await call(s, BALCAO_ID, "public.create_test_order()");
      expect((await messages(s)).map((m) => [m.topic, m.payload.op])).toEqual([
        [TOPIC, "insert"],
        [TOPIC, "insert"],
      ]);
    });
  });

  it("chamado de atendente: criar e resolver publicam; repetir o chamado aberto não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      const created = await call(
        s,
        "service_role",
        "public.create_service_call($1, $2::uuid, 'waiter')",
        [tokens[4], randomUUID()],
      );
      expect(created).toMatchObject({ ok: true, already_open: false });
      await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'waiter')", [
        tokens[4],
        randomUUID(),
      ]);
      let sent = await messages(s);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ topic: TOPIC, event: "service_call_changed" });
      expect(sent[0].payload.op).toBe("insert");
      const callId = (sent[0].payload as { id: string }).id;
      await become(s, "postgres");
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.service_calls where id = $1",
          [callId],
        ))!.n,
      ).toBe(1);
      expect(Object.keys(sent[0].payload).sort()).toEqual(["id", "op"]);

      await clearMessages(s);
      await call(s, BALCAO_ID, "public.resolve_service_call($1::uuid)", [callId]);
      await call(s, BALCAO_ID, "public.resolve_service_call($1::uuid)", [callId]); // repetido: nada muda
      sent = await messages(s);
      expect(sent).toHaveLength(1);
      expect(sent[0].payload).toMatchObject({ op: "update", id: callId });
    });
  });

  it("cada restaurante publica só no próprio tópico", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await clearMessages(s);
      await call(
        s,
        OUTRO_FUNC_ID,
        "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid)",
        [outroTable, JSON.stringify([{ product_id: outroProduct, quantity: 1 }]), randomUUID()],
      );
      await qrOrder(s, 5);
      const sent = await messages(s);
      expect(Array.from(new Set(sent.map((m) => m.topic))).sort()).toEqual(
        [OUTRO_TOPIC, TOPIC].sort(),
      );
      expect(
        sent
          .filter((m) => m.event === "order_changed")
          .map((m) => m.topic)
          .sort(),
      ).toEqual([OUTRO_TOPIC, TOPIC].sort());
    });
  });

  it("falha na publicação NUNCA derruba a gravação (função de envio com erro)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(`
        create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true)
        returns void language plpgsql as $$ begin raise exception 'realtime fora do ar'; end $$;
      `);
      const id = await qrOrder(s, 6);
      expect(
        await count(s, "select count(*) n from public.orders where public_id = $1", [id]),
      ).toBe(1);
      // e as mudanças de estado também seguem
      expect(
        await call(s, BALCAO_ID, "public.advance_order($1::uuid, 'pending')", [id]),
      ).toMatchObject({ ok: true, changed: true });
      expect(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
          tokens[6],
          randomUUID(),
        ]),
      ).toMatchObject({ ok: true });
      expect(await messages(s)).toEqual([]);
    });
  });

  it("falha na publicação também não derruba quando o schema realtime nem existe", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec("drop schema realtime cascade");
      const id = await qrOrder(s, 7);
      expect(
        await count(s, "select count(*) n from public.orders where public_id = $1", [id]),
      ).toBe(1);
      expect(await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [id])).toMatchObject({
        ok: true,
        status: "preparing",
      });
      expect(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'waiter')", [
          tokens[7],
          randomUUID(),
        ]),
      ).toMatchObject({ ok: true });
    });
  });

  it("a publicação que falha não deixa a transação inválida (o próximo comando funciona)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec("alter table realtime.messages add constraint nunca check (false) not valid");
      // a restrição NOT VALID ainda vale para linhas novas: toda publicação falha por dentro do realtime.send
      const a = await qrOrder(s, 8);
      const b = await qrOrder(s, 9);
      expect(
        await count(s, "select count(*) n from public.orders where public_id in ($1, $2)", [a, b]),
      ).toBe(2);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("política de leitura de realtime.messages", () => {
  /** Quantas mensagens o assinante de `topic` enxergaria: a policy valida a assinatura (realtime.topic()). */
  async function visible(s: Session, who: Who, topic: string | null): Promise<number> {
    await become(s, who);
    await s.rows("select set_config('realtime.topic', $1, true)", [topic ?? ""]);
    return Number(
      (await s.first<{ n: number }>("select count(*)::int n from realtime.messages"))!.n,
    );
  }

  async function seed(s: Session) {
    await become(s, "postgres");
    await s.exec(`
      insert into realtime.messages (topic, extension, payload, event, private) values
        ('${TOPIC}', 'broadcast', '{}', 'order_changed', true),
        ('${TOPIC}', 'broadcast', '{}', 'order_changed', true),
        ('${TOPIC}', 'presence', '{}', 'sync', true),
        ('${OUTRO_TOPIC}', 'broadcast', '{}', 'order_changed', true);
    `);
  }

  it("funcionário e dono leem o tópico do PRÓPRIO restaurante (só broadcast)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await seed(s);
      expect(await visible(s, BALCAO_ID, TOPIC)).toBe(3); // a mensagem de presence não conta; as do outro tópico estão na tabela
      expect(await visible(s, DONO_ID, TOPIC)).toBe(3);
      expect(await visible(s, OUTRO_FUNC_ID, OUTRO_TOPIC)).toBe(3);
      expect(await visible(s, OUTRO_DONO_ID, OUTRO_TOPIC)).toBe(3);
    });
  });

  it("ninguém assina o tópico de outro restaurante", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await seed(s);
      expect(await visible(s, BALCAO_ID, OUTRO_TOPIC)).toBe(0);
      expect(await visible(s, DONO_ID, OUTRO_TOPIC)).toBe(0);
      expect(await visible(s, OUTRO_FUNC_ID, TOPIC)).toBe(0);
      expect(await visible(s, OUTRO_DONO_ID, TOPIC)).toBe(0);
    });
  });

  it("anon, funcionário desativado e tópicos malformados não leem nada (e sem erro)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await seed(s);
      expect(await visible(s, "anon", TOPIC)).toBe(0);
      for (const bad of [
        null,
        "",
        "balcao:",
        "balcao:nao-e-uuid",
        `${TOPIC} `,
        ` ${TOPIC}`,
        `${TOPIC}:extra`,
        `BALCAO:${VIEIRAS_ID}`,
        `room:${VIEIRAS_ID}`,
        VIEIRAS_ID,
        "balcao:11111111-1111-4111-8111-11111111111g",
        `balcao:${VIEIRAS_ID}' or true --`,
      ]) {
        expect(await visible(s, BALCAO_ID, bad), String(bad)).toBe(0);
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await visible(s, BALCAO_ID, TOPIC)).toBe(0);
      expect(await visible(s, DONO_ID, TOPIC)).toBe(3); // outros usuários ativos seguem lendo
    });
  });

  it("ninguém publica pela API: nem funcionário no próprio tópico, nem anon; nada se altera ou apaga", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await seed(s);
      for (const who of [BALCAO_ID, DONO_ID, "anon"] as Who[]) {
        await become(s, who);
        await s.rows("select set_config('realtime.topic', $1, true)", [TOPIC]);
        const error = await s.fails(
          `insert into realtime.messages (topic, extension, payload, event, private)
           values ('${TOPIC}', 'broadcast', '{"falso": true}', 'order_changed', true)`,
        );
        expect(error.code, String(who)).toBe(PERMISSION_DENIED);
        expect(
          await s.affected("update realtime.messages set payload = '{\"x\": 1}'"),
          String(who),
        ).toBe(0);
        expect((await s.fails("delete from realtime.messages")).code, String(who)).toBe(
          PERMISSION_DENIED,
        ); // sem GRANT de DELETE
      }
      expect(
        await count(s, "select count(*) n from realtime.messages where payload ? 'falso'"),
      ).toBe(0);
    });
  });

  it("há uma única política (SELECT, authenticated) e nenhuma migração liga RLS em realtime.messages", async () => {
    const policies = await db.admin.rows<{ policyname: string; cmd: string; roles: string }>(
      "select policyname, cmd, roles::text from pg_policies where schemaname = 'realtime' and tablename = 'messages'",
    );
    expect(policies).toEqual([
      expect.objectContaining({ cmd: "SELECT", roles: "{authenticated}" }),
    ]);

    for (const file of migrationFiles()) {
      const sql = readFileSync(file, "utf8")
        .split(/\r?\n/)
        .filter((line) => !line.trimStart().startsWith("--")) // comentários explicam o porquê
        .join(" ")
        .toLowerCase();
      expect(sql, path.basename(file)).not.toMatch(/alter\s+table\s+realtime\.messages\s+enable/);
    }
    const fn = await db.admin.first<{ auth: boolean; anon: boolean; pub: boolean }>(
      `select has_function_privilege('authenticated', 'private.can_receive_balcao(text)', 'execute') as auth,
              has_function_privilege('anon', 'private.can_receive_balcao(text)', 'execute') as anon,
              has_function_privilege('public', 'private.can_receive_balcao(text)', 'execute') as pub`,
    );
    expect(fn).toEqual({ auth: true, anon: false, pub: false });
  });
});

// ------------------------------------------------------------------------------------------
describe("tarefas agendadas: funções de limpeza", () => {
  const sessionId = async (s: Session, table: string) => {
    await become(s, "postgres");
    return (
      await s.first<{ id: string }>(
        "select id from public.table_sessions where table_id = $1 and closed_at is null",
        [table],
      )
    )?.id;
  };
  const closedAt = async (s: Session, id: string) => {
    await become(s, "postgres");
    return (await s.first<{ closed_at: string | null; closed_by: string | null }>(
      "select closed_at, closed_by from public.table_sessions where id = $1",
      [id],
    ))!;
  };
  const backdate = async (s: Session, publicId: string, hours: number) => {
    await become(s, "postgres");
    await s.exec("set local session_replication_role = replica"); // sem o gatilho que renova updated_at
    await s.exec(
      `update public.orders set updated_at = now() - interval '${hours} hours' where public_id = '${publicId}'`,
    );
    await s.exec("set local session_replication_role = origin");
  };

  it("fecha comandas sem movimento há 4 h; mantém as que tiveram pedido ou chamado recente", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const old = await qrOrder(s, 1); // último movimento há 5 h: fecha (mesmo com pedido ainda pendente)
      const fresh = await qrOrder(s, 2); // último movimento há 3 h: fica
      await qrOrder(s, 3); // agora: fica
      await backdate(s, old, 5);
      await backdate(s, fresh, 3);
      const oldSession = (await sessionId(s, tableId[1]))!;
      const freshSession = (await sessionId(s, tableId[2]))!;
      const freshNow = (await sessionId(s, tableId[3]))!;
      // a comanda abre junto do primeiro pedido: envelhece a abertura também
      await s.exec(
        `update public.table_sessions set opened_at = now() - interval '5 hours 30 minutes' where id = '${oldSession}'`,
      );
      await s.exec(
        `update public.table_sessions set opened_at = now() - interval '3 hours 30 minutes' where id = '${freshSession}'`,
      );

      // comanda sem pedido aberta há 6 h: fecha; com chamado de 1 h atrás: fica
      await s.exec(`
        insert into public.table_sessions (restaurant_id, table_id, opened_at) values
          ('${VIEIRAS_ID}', '${tableId[4]}', now() - interval '6 hours'),
          ('${VIEIRAS_ID}', '${tableId[5]}', now() - interval '6 hours');
      `);
      const emptySession = (await sessionId(s, tableId[4]))!;
      const withCall = (await sessionId(s, tableId[5]))!;
      await s.exec(`
        insert into public.service_calls (restaurant_id, table_id, session_id, kind)
        values ('${VIEIRAS_ID}', '${tableId[5]}', '${withCall}', 'waiter')`);
      await s.exec("set local session_replication_role = replica");
      await s.exec(
        `update public.service_calls set updated_at = now() - interval '1 hour', created_at = now() - interval '1 hour'`,
      );
      await s.exec("set local session_replication_role = origin");

      const outroSession = (await sessionId(s, outroTable))!; // aberta agora, do Outro Bar

      const closedCount = (await s.first<{ n: number }>(
        "select private.close_idle_sessions() as n",
      ))!.n;
      expect(closedCount).toBe(2);
      expect((await closedAt(s, oldSession)).closed_at).not.toBeNull();
      expect((await closedAt(s, oldSession)).closed_by).toBeNull(); // fechada pelo sistema
      expect((await closedAt(s, emptySession)).closed_at).not.toBeNull();
      for (const id of [freshSession, freshNow, withCall, outroSession]) {
        expect((await closedAt(s, id)).closed_at, id).toBeNull();
      }
      // os pedidos da comanda fechada seguem como estavam
      expect(
        await count(
          s,
          "select count(*) n from public.orders where public_id = $1 and status = 'pending'",
          [old],
        ),
      ).toBe(1);

      // repetir não fecha mais nada
      expect((await s.first<{ n: number }>("select private.close_idle_sessions() as n"))!.n).toBe(
        0,
      );
    });
  });

  it("virada do dia de operação: fecha as comandas do dia anterior, cada restaurante no seu fuso", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.restaurants set timezone = 'Asia/Tokyo' where id = '${OUTRO_ID}'`,
      );
      await s.exec("delete from public.orders"); // (itens vão junto)
      await s.exec("delete from public.table_sessions"); // parte sem comandas (apaga a do Outro Bar)
      // São Paulo é UTC-3 (virada 05:00 local = 08:00 UTC); Tóquio é UTC+9 (virada 05:00 local = 20:00 UTC)
      await s.exec(`
        insert into public.table_sessions (restaurant_id, table_id, opened_at) values
          ('${VIEIRAS_ID}', '${tableId[1]}', '2026-11-18T07:30:00Z'), -- 04:30 SP: dia de operação 17/11
          ('${VIEIRAS_ID}', '${tableId[2]}', '2026-11-18T08:05:00Z'), -- 05:05 SP: dia de operação 18/11
          ('${VIEIRAS_ID}', '${tableId[3]}', '2026-11-17T22:00:00Z'), -- 19:00 SP de 17/11: dia 17/11
          ('${OUTRO_ID}',   '${outroTable}',  '2026-11-18T07:00:00Z'); -- 16:00 Tóquio de 18/11: dia 18/11 (em SP seria dia 17)
      `);
      const sid = async (n: number) => (await sessionId(s, tableId[n]))!;
      const [s1, s2, s3] = [await sid(1), await sid(2), await sid(3)];
      const sOutro = (await sessionId(s, outroTable))!;
      const rollover = async (at: string) =>
        (await s.first<{ n: number }>(
          "select private.close_sessions_at_business_day_rollover($1::timestamptz) as n",
          [at],
        ))!.n;

      // 04:55 em São Paulo, ainda antes da virada: o dia de operação de agora é 17/11, nada é de antes
      expect(await rollover("2026-11-18T07:55:00Z")).toBe(0);

      // 05:10 em São Paulo: virou para 18/11. Fecham as comandas de 17/11; as de 18/11 ficam.
      expect(await rollover("2026-11-18T08:10:00Z")).toBe(2);
      expect((await closedAt(s, s1)).closed_at).not.toBeNull();
      expect((await closedAt(s, s3)).closed_at).not.toBeNull();
      expect((await closedAt(s, s1)).closed_by).toBeNull();
      expect((await closedAt(s, s2)).closed_at).toBeNull();
      // Tóquio: 07:00 UTC já é dia 18/11 lá, então a comanda do Outro Bar fica (usa o fuso dele)
      expect((await closedAt(s, sOutro)).closed_at).toBeNull();

      // repetir não fecha mais nada
      expect(await rollover("2026-11-18T08:10:00Z")).toBe(0);

      // 20:10 UTC: em Tóquio já virou para 19/11 (fecha a do Outro Bar); em São Paulo ainda é dia 18/11 (s2 fica)
      expect(await rollover("2026-11-18T20:10:00Z")).toBe(1);
      expect((await closedAt(s, sOutro)).closed_at).not.toBeNull();
      expect((await closedAt(s, s2)).closed_at).toBeNull();

      // 08:10 UTC do dia seguinte: em São Paulo virou para 19/11
      expect(await rollover("2026-11-19T08:10:00Z")).toBe(1);
      expect((await closedAt(s, s2)).closed_at).not.toBeNull();
    });
  });

  it("run_session_cleanup junta os dois fechamentos", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec("delete from public.orders"); // (itens vão junto)
      await s.exec("delete from public.table_sessions");
      await s.exec(`
        insert into public.table_sessions (restaurant_id, table_id, opened_at) values
          ('${VIEIRAS_ID}', '${tableId[1]}', now() - interval '36 hours'),
          ('${VIEIRAS_ID}', '${tableId[2]}', now() - interval '5 hours'),
          ('${VIEIRAS_ID}', '${tableId[3]}', now());
      `);
      const r = (await s.first<{ r: { rollover: number; idle: number } }>(
        "select private.run_session_cleanup() as r",
      ))!.r;
      // a de 36 h fecha pela virada; a de 5 h fecha pela virada ou por ficar 4 h parada
      expect(r.rollover + r.idle).toBe(2);
      expect(
        await count(
          s,
          "select count(*) n from public.table_sessions where closed_at is null and table_id = $1",
          [tableId[3]],
        ),
      ).toBe(1);
      expect(
        await count(
          s,
          "select count(*) n from public.table_sessions where closed_at is null and table_id in ($1, $2)",
          [tableId[1], tableId[2]],
        ),
      ).toBe(0);
    });
  });

  it("apaga pedidos de teste com mais de 1 dia, com os itens; pedidos de verdade nunca; limpa a comanda técnica", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const oldTest = (await call(s, BALCAO_ID, "public.create_test_order()")).public_id as string;
      const recentTest = (await call(s, BALCAO_ID, "public.create_test_order()"))
        .public_id as string;
      const middleTest = (await call(s, BALCAO_ID, "public.create_test_order()"))
        .public_id as string;
      const realOld = await qrOrder(s, 1);
      await become(s, "postgres");
      await s.exec(
        `update public.orders set created_at = now() - interval '25 hours' where public_id = '${oldTest}'`,
      );
      await s.exec(
        `update public.orders set created_at = now() - interval '23 hours' where public_id = '${middleTest}'`,
      );
      await s.exec(
        `update public.orders set created_at = now() - interval '10 days' where public_id = '${realOld}'`,
      );

      const itemsOf = (id: string) =>
        count(
          s,
          "select count(*) n from public.order_items i join public.orders o on o.id = i.order_id where o.public_id = $1",
          [id],
        );
      expect(await itemsOf(oldTest)).toBeGreaterThan(0);

      expect(
        (await s.first<{ n: number }>("select private.delete_old_test_orders() as n"))!.n,
      ).toBe(1);
      expect(
        await count(s, "select count(*) n from public.orders where public_id = $1", [oldTest]),
      ).toBe(0);
      expect(await itemsOf(oldTest)).toBe(0);
      for (const id of [recentTest, middleTest, realOld]) {
        expect(
          await count(s, "select count(*) n from public.orders where public_id = $1", [id]),
          id,
        ).toBe(1);
      }
      expect(
        (await s.first<{ n: number }>("select private.delete_old_test_orders() as n"))!.n,
      ).toBe(0);

      // tudo de teste velho: apaga também as comandas fechadas da mesa técnica que ficaram vazias
      await s.exec(
        "update public.orders set created_at = now() - interval '2 days' where source = 'test'",
      );
      await s.exec(
        "update public.table_sessions s set closed_at = clock_timestamp() from public.tables t where t.id = s.table_id and t.is_technical",
      );
      await s.first("select private.delete_old_test_orders()");
      expect(await count(s, "select count(*) n from public.orders where source = 'test'")).toBe(0);
      expect(
        await count(
          s,
          "select count(*) n from public.table_sessions s join public.tables t on t.id = s.table_id where t.is_technical",
        ),
      ).toBe(0);
      // a mesa técnica fica para os próximos pedidos de teste, e o pedido real nunca foi tocado
      expect(await count(s, "select count(*) n from public.tables where is_technical")).toBe(1);
      expect(
        await count(s, "select count(*) n from public.orders where public_id = $1", [realOld]),
      ).toBe(1);
    });
  });

  it("o agendamento é tolerante: sem pg_cron a migração só avisa (aqui não há) e os jobs estão declarados", async () => {
    const ext = await db.admin.first<{ n: number }>(
      "select count(*)::int n from pg_available_extensions where name = 'pg_cron'",
    );
    expect(ext!.n).toBe(0); // o PGlite não tem pg_cron: as migrações aplicaram mesmo assim

    const sql = readFileSync(
      migrationFiles().find((f) => f.endsWith("balcao_tarefas_agendadas.sql"))!,
      "utf8",
    );
    expect(sql).toContain("cron.schedule(");
    expect(sql).toContain("'vieirasqr-fechar-comandas', '*/15 * * * *'");
    expect(sql).toContain("'vieirasqr-apagar-pedidos-de-teste', '0 8 * * *'");
    expect(sql).toContain("exception when others");
  });
});
