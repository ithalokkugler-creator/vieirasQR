import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  DONO_ID,
  OUTRO_FUNC_ID,
  OUTRO_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

/**
 * Funções da equipe do balcão (etapa 3, CP1): advance_order, mark_order_seen, staff_cancel_order,
 * undo_delivery, resolve_service_call, close_table_session, set_table_ordering_blocked,
 * set_ordering_paused, staff_place_order, create_test_order, record_panel_heartbeat e
 * get_panel_snapshot. O tempo real e as tarefas agendadas estão em balcao-tempo-real.test.ts.
 *
 * Cada teste roda numa transação que é desfeita no fim (db.as). Dentro dela, `become` troca de
 * papel como o PostgREST faria; `postgres` serve para preparar dados e envelhecer horários.
 * PGlite tem uma conexão só: "dois cliques ao mesmo tempo" é simulado em sequência (o desenho com
 * FOR UPDATE está nos comentários da migração, e o teste com Postgres real fica nos testes de
 * integração).
 */

type Res = {
  ok: boolean;
  code?: string;
  reason?: string;
  changed?: boolean;
  status?: string;
  [key: string]: unknown;
};

let db: TestDb;
const PERMISSION_DENIED = "42501";

const tokens: Record<number, string> = {};
const tableId: Record<number, string> = {};
const productId: Record<string, string> = {};
const price: Record<string, number> = {};
let outroTable: string;
let outroProduct: string;
let outroOrder: string;

const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";
const HEINEKEN = "Heineken long neck";

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  // A regra do painel vivo tem os próprios testes (pedidos.test.ts e abaixo); aqui os pedidos de
  // cliente são só matéria-prima para as ações do balcão.
  await db.admin.exec(`
    update public.restaurants set require_live_panel = false;
    delete from public.audit_log;
  `);

  const tables = await db.admin.rows<{ id: string; number: number; qr_token: string }>(
    "select id, number, qr_token from public.tables where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const t of tables) {
    tokens[t.number] = t.qr_token;
    tableId[t.number] = t.id;
  }
  const products = await db.admin.rows<{ id: string; name: string; price_cents: number }>(
    "select id, name, price_cents from public.products where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const p of products) {
    productId[p.name] = p.id;
    price[p.name] = p.price_cents;
  }
  outroTable = (await db.admin.first<{ id: string }>(
    "select id from public.tables where restaurant_id = $1",
    [OUTRO_ID],
  ))!.id;
  outroProduct = (await db.admin.first<{ id: string }>(
    "select id from public.products where restaurant_id = $1",
    [OUTRO_ID],
  ))!.id;
  outroOrder = (await db.admin.first<{ public_id: string }>(
    "select public_id from public.orders where restaurant_id = $1",
    [OUTRO_ID],
  ))!.public_id;
}, 120_000);
afterAll(async () => {
  await db?.close();
});

// ------------------------------------------------------------------------------------------
// Ajudantes
// ------------------------------------------------------------------------------------------
type Who = "postgres" | "anon" | "service_role" | string; // string = id de um usuário autenticado

/** Troca o papel da transação (como o PostgREST). Pode ser chamada várias vezes no mesmo teste. */
async function become(s: Session, who: Who) {
  await s.exec("reset role");
  await s.rows("select set_config('request.jwt.claims', '', true)");
  if (who === "postgres") return;
  const authenticated = who !== "anon" && who !== "service_role";
  await s.exec(`set local role ${authenticated ? "authenticated" : who}`);
  const claims = authenticated ? { sub: who, role: "authenticated" } : { role: who };
  await s.rows("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
}

const item = (name: string, quantity = 1) => ({ product_id: productId[name], quantity });

/** Pedido do cliente pelo QR (núcleo com relógio real), preparado como postgres. Devolve o public_id. */
async function qrOrder(
  s: Session,
  table = 1,
  items: unknown[] = [item(BRAHMA, 2), item(COCA)],
  client = randomUUID(),
): Promise<string> {
  await become(s, "postgres");
  const row = await s.first<{ r: Res }>(
    "select private.place_order_at(null, $1, $2::uuid, $3::uuid, $4::jsonb, null) as r",
    [tokens[table], client, randomUUID(), JSON.stringify(items)],
  );
  expect(row!.r.ok, JSON.stringify(row!.r)).toBe(true);
  return row!.r.public_id as string;
}

async function call(s: Session, who: Who, sql: string, params: unknown[] = []): Promise<Res> {
  await become(s, who);
  return (await s.first<{ r: Res }>(`select ${sql} as r`, params))!.r;
}

const advance = (s: Session, who: Who, id: string, expected: string | null = null) =>
  call(s, who, "public.advance_order($1::uuid, $2::public.order_status)", [id, expected]);

type OrderRow = {
  status: string;
  seen_at: string | null;
  accepted_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  handled_by: string | null;
  source: string;
  client_id: string | null;
  daily_number: number;
  table_id: string;
  session_id: string;
};

async function orderRow(s: Session, publicId: string): Promise<OrderRow> {
  await become(s, "postgres");
  return (await s.first<OrderRow>("select * from public.orders where public_id = $1", [publicId]))!;
}

const count = async (s: Session, sql: string, params?: unknown[]) => {
  await become(s, "postgres");
  return Number((await s.first<{ n: number }>(sql, params))!.n);
};

const setOrder = async (s: Session, publicId: string, assignments: string) => {
  await become(s, "postgres");
  await s.exec(`update public.orders set ${assignments} where public_id = '${publicId}'`);
};

const DENIED = ["anon", "service_role"] as const;

// ------------------------------------------------------------------------------------------
describe("advance_order", () => {
  it("pending -> preparing -> delivered, gravando horários e quem atendeu", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      expect((await orderRow(s, id)).seen_at).toBeNull();

      const first = await advance(s, BALCAO_ID, id, "pending");
      expect(first).toMatchObject({
        ok: true,
        changed: true,
        from_status: "pending",
        status: "preparing",
        delivered_at: null,
      });
      let row = await orderRow(s, id);
      expect(row).toMatchObject({ status: "preparing", handled_by: BALCAO_ID });
      expect(row.accepted_at).not.toBeNull();
      expect(row.seen_at).not.toBeNull(); // quem aceita viu
      expect(row.delivered_at).toBeNull();

      const second = await advance(s, DONO_ID, id, "preparing");
      expect(second).toMatchObject({
        ok: true,
        changed: true,
        from_status: "preparing",
        status: "delivered",
      });
      row = await orderRow(s, id);
      expect(row).toMatchObject({ status: "delivered", handled_by: DONO_ID });
      expect(row.delivered_at).not.toBeNull();
      expect(row.accepted_at).not.toBeNull();
    });
  });

  it("dois cliques no mesmo pedido: o segundo não faz nada e devolve o estado atual", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      expect(await advance(s, BALCAO_ID, id, "pending")).toMatchObject({
        changed: true,
        status: "preparing",
      });
      const accepted = (await orderRow(s, id)).accepted_at;

      // o segundo painel ainda mostrava "NOVO" e também clicou em "Começar preparo"
      const again = await advance(s, DONO_ID, id, "pending");
      expect(again).toEqual({ ok: true, changed: false, public_id: id, status: "preparing" });
      const row = await orderRow(s, id);
      expect(row.status).toBe("preparing"); // não virou "entregue"
      expect(row.accepted_at).toEqual(accepted);
      expect(row.handled_by).toBe(BALCAO_ID); // o segundo clique não assumiu o pedido
    });
  });

  it("sem estado esperado avança de qualquer estado aberto; entregue e cancelado são recusados", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      expect(await advance(s, BALCAO_ID, id)).toMatchObject({ changed: true, status: "preparing" });
      expect(await advance(s, BALCAO_ID, id)).toMatchObject({ changed: true, status: "delivered" });
      expect(await advance(s, BALCAO_ID, id)).toEqual({
        ok: false,
        code: "estado_invalido",
        status: "delivered",
      });
      // com o estado esperado igual ao atual, mas terminal, também recusa
      expect(await advance(s, BALCAO_ID, id, "delivered")).toMatchObject({
        ok: false,
        code: "estado_invalido",
      });

      const cancelled = await qrOrder(s);
      await setOrder(
        s,
        cancelled,
        "status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff'",
      );
      expect(await advance(s, BALCAO_ID, cancelled)).toEqual({
        ok: false,
        code: "estado_invalido",
        status: "cancelled",
      });
    });
  });

  it("modo simples: pending vai direto para delivered (aceito e entregue no mesmo instante)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(`update public.restaurants set simple_mode = true where id = '${VIEIRAS_ID}'`);
      const id = await qrOrder(s);
      const result = await advance(s, BALCAO_ID, id, "pending");
      expect(result).toMatchObject({
        ok: true,
        changed: true,
        from_status: "pending",
        status: "delivered",
      });
      const row = await orderRow(s, id);
      expect(row.status).toBe("delivered");
      expect(row.accepted_at).toEqual(row.delivered_at);
      expect(row.seen_at).not.toBeNull();
      expect(row.handled_by).toBe(BALCAO_ID);
      // no modo simples um pedido em preparo (de antes) ainda vai para entregue
      await s.exec(`update public.restaurants set simple_mode = false where id = '${VIEIRAS_ID}'`);
    });
  });

  it("mantém o seen_at de quem já tinha aberto o pedido", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      await setOrder(s, id, "seen_at = now() - interval '1 minute'");
      const seen = (await orderRow(s, id)).seen_at;
      await advance(s, BALCAO_ID, id, "pending");
      expect((await orderRow(s, id)).seen_at).toEqual(seen);
    });
  });

  it("outro restaurante, pedido inexistente, nulo e funcionário inativo", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      // funcionário do Outro Bar não enxerga nem mexe no pedido do Vieiras
      expect(await advance(s, OUTRO_FUNC_ID, id, "pending")).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect((await orderRow(s, id)).status).toBe("pending");
      // e o do Vieiras não mexe no do Outro Bar
      expect(await advance(s, BALCAO_ID, outroOrder)).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await advance(s, BALCAO_ID, randomUUID())).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await advance(s, BALCAO_ID, null as unknown as string)).toEqual({
        ok: false,
        code: "parametros_ausentes",
      });

      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await advance(s, BALCAO_ID, id, "pending")).toEqual({
        ok: false,
        code: "sem_permissao",
      });
      expect((await orderRow(s, id)).status).toBe("pending");
    });
  });

  it("anon e service_role não executam (permission denied)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      for (const who of DENIED) {
        await become(s, who);
        const error = await s.fails("select public.advance_order($1::uuid)", [id]);
        expect(error.code, who).toBe(PERMISSION_DENIED);
      }
      expect((await orderRow(s, id)).status).toBe("pending");
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("mark_order_seen", () => {
  it("grava seen_at uma vez só; quem abre depois não muda nada", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      const first = await call(s, BALCAO_ID, "public.mark_order_seen($1::uuid)", [id]);
      expect(first).toMatchObject({ ok: true, changed: true });
      const row = await orderRow(s, id);
      expect(row.seen_at).not.toBeNull();
      expect(row.status).toBe("pending");
      expect(row.handled_by).toBeNull();

      const second = await call(s, DONO_ID, "public.mark_order_seen($1::uuid)", [id]);
      expect(second).toMatchObject({ ok: true, changed: false });
      expect((await orderRow(s, id)).seen_at).toEqual(row.seen_at);
    });
  });

  it("outro restaurante, inexistente, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      expect(await call(s, OUTRO_FUNC_ID, "public.mark_order_seen($1::uuid)", [id])).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await call(s, BALCAO_ID, "public.mark_order_seen($1::uuid)", [randomUUID()])).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.mark_order_seen($1::uuid)", [id])).code).toBe(
          PERMISSION_DENIED,
        );
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await call(s, BALCAO_ID, "public.mark_order_seen($1::uuid)", [id])).toEqual({
        ok: false,
        code: "sem_permissao",
      });
      expect((await orderRow(s, id)).seen_at).toBeNull();
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("staff_cancel_order", () => {
  const cancel = (
    s: Session,
    who: Who,
    id: string,
    reason: string | null,
    note: string | null = null,
  ) => call(s, who, "public.staff_cancel_order($1::uuid, $2, $3)", [id, reason, note]);

  it("recusa pending e preparing com os três motivos; o texto é o que o cliente lê", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const a = await qrOrder(s);
      expect(await cancel(s, BALCAO_ID, a, "esgotou")).toMatchObject({
        ok: true,
        changed: true,
        status: "cancelled",
        cancel_reason: "Bebida acabou",
      });
      let row = await orderRow(s, a);
      expect(row).toMatchObject({
        status: "cancelled",
        cancelled_by: "staff",
        cancel_reason: "Bebida acabou",
        handled_by: BALCAO_ID,
      });
      expect(row.cancelled_at).not.toBeNull();

      const b = await qrOrder(s);
      await advance(s, BALCAO_ID, b, "pending"); // em preparo também pode ser recusado
      await cancel(s, DONO_ID, b, "mesa_vazia_ou_engano");
      row = await orderRow(s, b);
      expect(row).toMatchObject({
        status: "cancelled",
        cancel_reason: "Mesa vazia ou engano",
        handled_by: DONO_ID,
      });
      expect(row.delivered_at).toBeNull();

      const c = await qrOrder(s);
      await cancel(s, BALCAO_ID, c, "outro", "  Sem gelo hoje  ");
      expect((await orderRow(s, c)).cancel_reason).toBe("Sem gelo hoje");

      const d = await qrOrder(s);
      await cancel(s, BALCAO_ID, d, "outro");
      expect((await orderRow(s, d)).cancel_reason).toBeNull(); // a tela do cliente mostra a frase sem motivo

      // a nota só vale com "outro"
      const e = await qrOrder(s);
      await cancel(s, BALCAO_ID, e, "esgotou", "ignorada");
      expect((await orderRow(s, e)).cancel_reason).toBe("Bebida acabou");
    });
  });

  it("o cliente vê o cancelamento do balcão com o motivo (get_order_status)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      await cancel(s, BALCAO_ID, id, "esgotou");
      const view = await call(s, "service_role", "public.get_order_status($1::uuid)", [id]);
      expect(view).toMatchObject({
        ok: true,
        status: "cancelled",
        cancelled_by: "staff",
        cancel_reason: "Bebida acabou",
      });
    });
  });

  it("motivo fora da lista, nota longa, entregue e repetição", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      for (const bad of [null, "", "cliente_chato", "ESGOTOU", "outro ' or 1=1"]) {
        expect(await cancel(s, BALCAO_ID, id, bad), String(bad)).toEqual({
          ok: false,
          code: "motivo_invalido",
        });
      }
      expect(await cancel(s, BALCAO_ID, id, "outro", "x".repeat(81))).toEqual({
        ok: false,
        code: "texto_longo",
      });
      expect(await cancel(s, BALCAO_ID, id, "outro", "x".repeat(80))).toMatchObject({
        ok: true,
        changed: true,
      });

      // dois painéis recusam o mesmo pedido: o segundo não muda nada
      const again = await cancel(s, DONO_ID, id, "esgotou");
      expect(again).toMatchObject({ ok: true, changed: false, status: "cancelled" });
      expect((await orderRow(s, id)).handled_by).toBe(BALCAO_ID);
      expect((await orderRow(s, id)).cancel_reason).toBe("x".repeat(80));

      const delivered = await qrOrder(s);
      await advance(s, BALCAO_ID, delivered);
      await advance(s, BALCAO_ID, delivered);
      expect(await cancel(s, BALCAO_ID, delivered, "esgotou")).toEqual({
        ok: false,
        code: "nao_cancelavel",
        status: "delivered",
      });
      expect((await orderRow(s, delivered)).status).toBe("delivered");
    });
  });

  it("outro restaurante, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s);
      expect(await cancel(s, OUTRO_FUNC_ID, id, "esgotou")).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect((await orderRow(s, id)).status).toBe("pending");
      for (const who of DENIED) {
        await become(s, who);
        expect(
          (await s.fails("select public.staff_cancel_order($1::uuid, 'esgotou')", [id])).code,
        ).toBe(PERMISSION_DENIED);
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await cancel(s, BALCAO_ID, id, "esgotou")).toEqual({
        ok: false,
        code: "sem_permissao",
      });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("undo_delivery", () => {
  const undo = (s: Session, who: Who, id: string) =>
    call(s, who, "public.undo_delivery($1::uuid)", [id]);

  async function delivered(s: Session) {
    const id = await qrOrder(s);
    await advance(s, BALCAO_ID, id);
    await advance(s, BALCAO_ID, id);
    return id;
  }

  it("dentro de 5 minutos volta para preparing, sem entrega, mantendo o aceite", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await delivered(s);
      const accepted = (await orderRow(s, id)).accepted_at;
      await setOrder(s, id, "delivered_at = now() - interval '4 minutes 50 seconds'");
      expect(await undo(s, DONO_ID, id)).toMatchObject({
        ok: true,
        changed: true,
        status: "preparing",
      });
      const row = await orderRow(s, id);
      expect(row).toMatchObject({ status: "preparing", delivered_at: null, handled_by: DONO_ID });
      expect(row.accepted_at).toEqual(accepted);
      // e dá para entregar de novo
      expect(await advance(s, BALCAO_ID, id, "preparing")).toMatchObject({
        changed: true,
        status: "delivered",
      });
    });
  });

  it("depois de 5 minutos recusa (prazo_expirado) e nada muda", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await delivered(s);
      await setOrder(s, id, "delivered_at = now() - interval '5 minutes 5 seconds'");
      const before = await orderRow(s, id);
      expect(await undo(s, BALCAO_ID, id)).toMatchObject({ ok: false, code: "prazo_expirado" });
      expect(await orderRow(s, id)).toEqual(before);
    });
  });

  it("dois painéis desfazem: o segundo não faz nada; pedido que não foi entregue é recusado", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await delivered(s);
      await undo(s, BALCAO_ID, id);
      expect(await undo(s, DONO_ID, id)).toEqual({
        ok: true,
        changed: false,
        public_id: id,
        status: "preparing",
      });
      expect((await orderRow(s, id)).handled_by).toBe(BALCAO_ID);

      const pending = await qrOrder(s);
      expect(await undo(s, BALCAO_ID, pending)).toEqual({
        ok: false,
        code: "estado_invalido",
        status: "pending",
      });
    });
  });

  it("outro restaurante, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await delivered(s);
      expect(await undo(s, OUTRO_FUNC_ID, id)).toEqual({ ok: false, code: "nao_encontrado" });
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.undo_delivery($1::uuid)", [id])).code).toBe(
          PERMISSION_DENIED,
        );
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await undo(s, BALCAO_ID, id)).toEqual({ ok: false, code: "sem_permissao" });
      expect((await orderRow(s, id)).status).toBe("delivered");
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("resolve_service_call", () => {
  async function newCall(s: Session, kind = "waiter", table = 3) {
    const r = await call(
      s,
      "service_role",
      "public.create_service_call($1, $2::uuid, $3::public.service_call_kind)",
      [tokens[table], randomUUID(), kind],
    );
    expect(r.ok).toBe(true);
    await become(s, "postgres");
    return (await s.first<{ id: string }>(
      "select id from public.service_calls where table_id = $1 and kind = $2::public.service_call_kind and status = 'open'",
      [tableId[table], kind],
    ))!.id;
  }
  const resolve = (s: Session, who: Who, id: string) =>
    call(s, who, "public.resolve_service_call($1::uuid)", [id]);

  it("open -> done com horário e quem atendeu; repetir não muda nada; libera um novo chamado", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await newCall(s);
      const first = await resolve(s, BALCAO_ID, id);
      expect(first).toMatchObject({ ok: true, changed: true, status: "done" });
      const row = await s.first<{
        status: string;
        resolved_at: string | null;
        resolved_by: string | null;
      }>("select status, resolved_at, resolved_by from public.service_calls where id = $1", [id]);
      expect(row).toMatchObject({ status: "done", resolved_by: BALCAO_ID });
      expect(row!.resolved_at).not.toBeNull();

      const again = await resolve(s, DONO_ID, id);
      expect(again).toMatchObject({ ok: true, changed: false, status: "done" });
      await become(s, "postgres");
      expect(
        (await s.first<{ resolved_by: string }>(
          "select resolved_by from public.service_calls where id = $1",
          [id],
        ))!.resolved_by,
      ).toBe(BALCAO_ID);

      // a mesa pode chamar de novo
      const next = await call(
        s,
        "service_role",
        "public.create_service_call($1, $2::uuid, 'waiter')",
        [tokens[3], randomUUID()],
      );
      expect(next).toMatchObject({ ok: true, already_open: false });
    });
  });

  it("outro restaurante, inexistente, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await newCall(s, "bill", 4);
      expect(await resolve(s, OUTRO_FUNC_ID, id)).toEqual({ ok: false, code: "nao_encontrado" });
      expect(await resolve(s, BALCAO_ID, randomUUID())).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.resolve_service_call($1::uuid)", [id])).code).toBe(
          PERMISSION_DENIED,
        );
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await resolve(s, BALCAO_ID, id)).toEqual({ ok: false, code: "sem_permissao" });
      await become(s, "postgres");
      expect(
        (await s.first<{ status: string }>(
          "select status from public.service_calls where id = $1",
          [id],
        ))!.status,
      ).toBe("open");
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("close_table_session", () => {
  const close = (s: Session, who: Who, table: string, force: boolean | null = null) =>
    call(s, who, "public.close_table_session($1::uuid, $2::boolean)", [table, force]);

  const openSessions = (s: Session, table: string) =>
    count(
      s,
      "select count(*) n from public.table_sessions where table_id = $1 and closed_at is null",
      [table],
    );

  it("sem pedido aberto: fecha a comanda, com o total sem os cancelados, e a mesa abre outra no próximo pedido", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const a = await qrOrder(s, 5, [item(BRAHMA, 2)]);
      const b = await qrOrder(s, 5, [item(COCA)]);
      const c = await qrOrder(s, 5, [item(HEINEKEN)]);
      await advance(s, BALCAO_ID, a);
      await advance(s, BALCAO_ID, a);
      await advance(s, BALCAO_ID, b);
      await advance(s, BALCAO_ID, b);
      await call(s, BALCAO_ID, "public.staff_cancel_order($1::uuid, 'esgotou')", [c]);

      const result = await close(s, BALCAO_ID, tableId[5]);
      expect(result).toMatchObject({
        ok: true,
        closed: true,
        table_number: 5,
        orders_count: 2,
        total_cents: price[BRAHMA] * 2 + price[COCA],
        open_orders: 0,
        forced: false,
      });
      await become(s, "postgres");
      const session = await s.first<{ closed_at: string | null; closed_by: string | null }>(
        "select closed_at, closed_by from public.table_sessions where id = $1",
        [result.session_id],
      );
      expect(session!.closed_at).not.toBeNull();
      expect(session!.closed_by).toBe(BALCAO_ID);
      expect(await openSessions(s, tableId[5])).toBe(0);

      const next = await qrOrder(s, 5);
      expect((await orderRow(s, next)).session_id).not.toBe(result.session_id);
      expect(await openSessions(s, tableId[5])).toBe(1);
    });
  });

  it("com pedido pending ou preparing recusa (pedidos_abertos); com p_force fecha e os pedidos seguem na fila", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const a = await qrOrder(s, 6);
      const b = await qrOrder(s, 6);
      await advance(s, BALCAO_ID, b);

      expect(await close(s, BALCAO_ID, tableId[6])).toEqual({
        ok: false,
        code: "pedidos_abertos",
        open_orders: 2,
      });
      expect(await close(s, BALCAO_ID, tableId[6], false)).toMatchObject({
        code: "pedidos_abertos",
      });
      expect(await openSessions(s, tableId[6])).toBe(1);

      const forced = await close(s, DONO_ID, tableId[6], true);
      expect(forced).toMatchObject({ ok: true, closed: true, open_orders: 2, forced: true });
      expect(await openSessions(s, tableId[6])).toBe(0);
      // fechar a comanda não mexe nos pedidos
      expect((await orderRow(s, a)).status).toBe("pending");
      expect((await orderRow(s, b)).status).toBe("preparing");
      // e eles ainda podem ser entregues
      expect(await advance(s, BALCAO_ID, a)).toMatchObject({ changed: true });
    });
  });

  it("mesa sem comanda aberta, ou já fechada por outro painel: ok sem fazer nada", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect(await close(s, BALCAO_ID, tableId[7])).toEqual({
        ok: true,
        closed: false,
        reason: "sem_comanda_aberta",
      });
      const id = await qrOrder(s, 7);
      await advance(s, BALCAO_ID, id);
      await advance(s, BALCAO_ID, id);
      expect(await close(s, BALCAO_ID, tableId[7])).toMatchObject({ closed: true });
      expect(await close(s, DONO_ID, tableId[7])).toEqual({
        ok: true,
        closed: false,
        reason: "sem_comanda_aberta",
      });
    });
  });

  it("outro restaurante, inexistente, mesa técnica, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await qrOrder(s, 8);
      await advance(s, BALCAO_ID, id);
      await advance(s, BALCAO_ID, id);
      expect(await close(s, OUTRO_FUNC_ID, tableId[8])).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await close(s, BALCAO_ID, outroTable)).toEqual({ ok: false, code: "nao_encontrado" });
      expect(await close(s, BALCAO_ID, randomUUID())).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await openSessions(s, tableId[8])).toBe(1);

      const test = await call(s, BALCAO_ID, "public.create_test_order()");
      expect(test.ok).toBe(true);
      await become(s, "postgres");
      const tech = await s.first<{ id: string }>("select id from public.tables where is_technical");
      expect(await close(s, BALCAO_ID, tech!.id, true)).toEqual({
        ok: false,
        code: "nao_encontrado",
      });

      for (const who of DENIED) {
        await become(s, who);
        expect(
          (await s.fails("select public.close_table_session($1::uuid)", [tableId[8]])).code,
        ).toBe(PERMISSION_DENIED);
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await close(s, BALCAO_ID, tableId[8])).toEqual({ ok: false, code: "sem_permissao" });
      expect(await openSessions(s, tableId[8])).toBe(1);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("set_table_ordering_blocked", () => {
  const block = (s: Session, who: Who, table: string, blocked: boolean | null) =>
    call(s, who, "public.set_table_ordering_blocked($1::uuid, $2::boolean)", [table, blocked]);
  const place = (s: Session, table: number) =>
    call(s, "service_role", "public.place_order($1, $2::uuid, $3::uuid, $4::jsonb, null)", [
      tokens[table],
      randomUUID(),
      randomUUID(),
      JSON.stringify([item(BRAHMA)]),
    ]);

  it("bloqueia e libera os pedidos pelo QR; o balcão continua podendo lançar", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.restaurants set require_live_panel = false where id = '${VIEIRAS_ID}'`,
      );
      expect(await block(s, BALCAO_ID, tableId[9], true)).toEqual({
        ok: true,
        table_id: tableId[9],
        table_number: 9,
        ordering_blocked: true,
      });
      expect(await place(s, 9)).toMatchObject({
        ok: false,
        code: "mesa_invalida",
        reason: "bloqueada",
      });
      const staff = await call(
        s,
        BALCAO_ID,
        "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid)",
        [tableId[9], JSON.stringify([item(BRAHMA)]), randomUUID()],
      );
      expect(staff.ok).toBe(true);

      expect(await block(s, DONO_ID, tableId[9], false)).toMatchObject({
        ok: true,
        ordering_blocked: false,
      });
      expect((await place(s, 9)).ok).toBe(true);
    });
  });

  it("outro restaurante, inexistente, nulo, mesa técnica, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect(await block(s, OUTRO_FUNC_ID, tableId[9], true)).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await block(s, BALCAO_ID, outroTable, true)).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await block(s, BALCAO_ID, randomUUID(), true)).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await block(s, BALCAO_ID, tableId[9], null)).toEqual({
        ok: false,
        code: "parametros_ausentes",
      });
      await become(s, "postgres");
      expect(
        (await s.first<{ b: boolean }>(
          "select ordering_blocked b from public.tables where id = $1",
          [tableId[9]],
        ))!.b,
      ).toBe(false);
      for (const who of DENIED) {
        await become(s, who);
        expect(
          (await s.fails("select public.set_table_ordering_blocked($1::uuid, true)", [tableId[9]]))
            .code,
        ).toBe(PERMISSION_DENIED);
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await block(s, BALCAO_ID, tableId[9], true)).toEqual({
        ok: false,
        code: "sem_permissao",
      });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("set_ordering_paused", () => {
  const pause = (s: Session, who: Who, minutes: number | null) =>
    call(s, who, "public.set_ordering_paused($1::integer)", [minutes]);
  const state = async (s: Session) => {
    await become(s, "postgres");
    return (await s.first<{ r: Res }>(
      "select private.ordering_state($1::uuid, clock_timestamp()) as r",
      [VIEIRAS_ID],
    ))!.r;
  };

  it("pausa por 10, 20 ou 30 minutos e 0 retoma", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.restaurants set require_live_panel = false where id = '${VIEIRAS_ID}'`,
      );
      for (const minutes of [10, 20, 30]) {
        const result = await pause(s, BALCAO_ID, minutes);
        expect(result.ok).toBe(true);
        const until = new Date(result.paused_until as string).getTime();
        const delta = (until - Date.now()) / 60_000;
        expect(delta).toBeGreaterThan(minutes - 1);
        expect(delta).toBeLessThanOrEqual(minutes);
        expect(await state(s)).toMatchObject({ accepting: false, reason: "pausado" });
      }
      expect(await pause(s, DONO_ID, 0)).toEqual({ ok: true, paused_until: null });
      expect(await state(s)).toEqual({ accepting: true });
    });
  });

  it("outros valores, nulo, outro restaurante intacto, inativo, anon e service_role", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      for (const bad of [1, 15, -10, 60, null]) {
        expect(await pause(s, BALCAO_ID, bad), String(bad)).toEqual({
          ok: false,
          code: "minutos_invalidos",
        });
      }
      await pause(s, BALCAO_ID, 20);
      await become(s, "postgres");
      expect(
        (await s.first<{ p: string | null }>(
          "select ordering_paused_until p from public.restaurants where id = $1",
          [OUTRO_ID],
        ))!.p,
      ).toBeNull(); // pausar o Vieiras não pausa o Outro Bar
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.set_ordering_paused(10)")).code).toBe(
          PERMISSION_DENIED,
        );
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await pause(s, BALCAO_ID, 10)).toEqual({ ok: false, code: "sem_permissao" });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("staff_place_order", () => {
  const place = (
    s: Session,
    who: Who,
    table: string,
    items: unknown,
    note: string | null = null,
    key: string = randomUUID(),
  ) =>
    call(s, who, "public.staff_place_order($1::uuid, $2::jsonb, $3, $4::uuid)", [
      table,
      JSON.stringify(items),
      note,
      key,
    ]);

  it("lança um pedido pending do balcão: source staff, sem aparelho, na comanda da mesa, com preço do banco", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const first = await place(
        s,
        BALCAO_ID,
        tableId[10],
        [item(BRAHMA, 2), item(COCA)],
        "  sem gelo ",
      );
      expect(first).toMatchObject({
        ok: true,
        daily_number: 1,
        table_number: 10,
        total_cents: price[BRAHMA] * 2 + price[COCA],
        replayed: false,
      });
      const row = await orderRow(s, first.public_id as string);
      expect(row).toMatchObject({
        status: "pending",
        source: "staff",
        client_id: null,
        handled_by: BALCAO_ID,
      });
      expect(row.seen_at).not.toBeNull(); // quem lançou viu: não toca o som
      await become(s, "postgres");
      const stored = await s.first<{ note: string }>(
        "select note from public.orders where public_id = $1",
        [first.public_id],
      );
      expect(stored!.note).toBe("sem gelo");
      const items = await s.rows<{
        product_name: string;
        unit_price_cents: number;
        quantity: number;
      }>(
        `select i.product_name, i.unit_price_cents, i.quantity from public.order_items i
         join public.orders o on o.id = i.order_id where o.public_id = $1 order by i.product_name`,
        [first.public_id],
      );
      expect(items).toEqual([
        { product_name: BRAHMA, unit_price_cents: price[BRAHMA], quantity: 2 },
        { product_name: COCA, unit_price_cents: price[COCA], quantity: 1 },
      ]);

      // um pedido do cliente na mesma mesa cai na mesma comanda e o número do dia segue a sequência
      const qr = await qrOrder(s, 10);
      const qrRow = await orderRow(s, qr);
      expect(qrRow.session_id).toBe(row.session_id);
      expect(qrRow.daily_number).toBe(2);
      // o dono também lança
      expect(await place(s, DONO_ID, tableId[10], [item(HEINEKEN)])).toMatchObject({
        ok: true,
        daily_number: 3,
      });
      // e vai para a fila como qualquer outro
      expect(await advance(s, BALCAO_ID, first.public_id as string, "pending")).toMatchObject({
        status: "preparing",
      });
    });
  });

  it("sem os limites do cliente: passa de 3 pendentes e de 6 por mesa, e com restaurante pausado, desligado ou sem painel", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.restaurants set require_live_panel = true, panel_last_seen_at = null,
           ordering_enabled = false, ordering_paused_until = now() + interval '1 hour',
           opening_hours = '{"mon": []}' where id = '${VIEIRAS_ID}'`,
      );
      for (let i = 0; i < 8; i++) {
        expect((await place(s, BALCAO_ID, tableId[11], [item(BRAHMA)])).ok, `pedido ${i + 1}`).toBe(
          true,
        );
      }
      // o do cliente continua barrado pelas regras de sempre
      await become(s, "postgres");
      const qr = await s.first<{ r: Res }>(
        "select private.place_order_at(null, $1, $2::uuid, $3::uuid, $4::jsonb, null) as r",
        [tokens[11], randomUUID(), randomUUID(), JSON.stringify([item(BRAHMA)])],
      );
      expect(qr!.r).toMatchObject({ ok: false, code: "pedidos_fechados" });
    });
  });

  it("não gasta a cota de 6 pedidos por mesa do cliente", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.restaurants set require_live_panel = false where id = '${VIEIRAS_ID}'`,
      );
      for (let i = 0; i < 6; i++) await place(s, BALCAO_ID, tableId[12], [item(BRAHMA)]);
      const qrId = await qrOrder(s, 12);
      expect(await orderRow(s, qrId)).toMatchObject({ source: "qr" });
    });
  });

  it("repetir a mesma chave devolve o mesmo pedido; chave de pedido do cliente ou de outro restaurante é recusada", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const key = randomUUID();
      const first = await place(s, BALCAO_ID, tableId[1], [item(BRAHMA)], null, key);
      const again = await place(s, DONO_ID, tableId[1], [item(BRAHMA)], null, key);
      expect(again).toMatchObject({
        ok: true,
        replayed: true,
        public_id: first.public_id,
        daily_number: first.daily_number,
      });
      expect(
        await count(s, "select count(*) n from public.orders where idempotency_key = $1", [key]),
      ).toBe(1);

      // chave de um pedido do cliente
      await become(s, "postgres");
      const clientKey = randomUUID();
      await s.first(
        "select private.place_order_at(null, $1, $2::uuid, $3::uuid, $4::jsonb, null)",
        [tokens[2], randomUUID(), clientKey, JSON.stringify([item(BRAHMA)])],
      );
      expect(await place(s, BALCAO_ID, tableId[2], [item(BRAHMA)], null, clientKey)).toMatchObject({
        ok: false,
        code: "pedido_invalido",
        reason: "chave_reutilizada",
      });
      // chave de um pedido lançado pelo Outro Bar
      const outroKey = randomUUID();
      await call(
        s,
        OUTRO_FUNC_ID,
        "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid)",
        [outroTable, JSON.stringify([{ product_id: outroProduct, quantity: 1 }]), outroKey],
      );
      expect(await place(s, BALCAO_ID, tableId[2], [item(BRAHMA)], null, outroKey)).toMatchObject({
        ok: false,
        reason: "chave_reutilizada",
      });
    });
  });

  it("mesmas validações de bebida e números do place_order", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const t = tableId[13];
      const rejected = async (items: unknown, note: string | null, expected: Partial<Res>) => {
        expect(await place(s, BALCAO_ID, t, items, note)).toMatchObject({ ok: false, ...expected });
      };
      await rejected([], null, { code: "pedido_invalido", reason: "lista_vazia" });
      await rejected("x", null, { code: "pedido_invalido", reason: "itens_formato" });
      await rejected([item(BRAHMA, 0)], null, { reason: "quantidade_invalida" });
      await rejected([item(BRAHMA, 21)], null, { reason: "quantidade_invalida" });
      await rejected([item(BRAHMA, 1.5)], null, { reason: "quantidade_invalida" });
      await rejected([item(BRAHMA), item(BRAHMA)], null, { reason: "itens_repetidos" });
      await rejected([{ product_id: "nao-e-uuid", quantity: 1 }], null, {
        reason: "bebida_invalida",
      });
      await rejected([{ product_id: randomUUID(), quantity: 1 }], null, {
        reason: "bebida_inexistente",
      });
      await rejected([{ product_id: outroProduct, quantity: 1 }], null, {
        reason: "bebida_inexistente",
      });
      await rejected([item(BRAHMA)], "x".repeat(141), { reason: "observacao_longa" });
      expect((await place(s, BALCAO_ID, t, [item(BRAHMA, 20)], "x".repeat(140))).ok).toBe(true);
      const sixteen = Object.values(productId)
        .slice(0, 16)
        .map((id) => ({ product_id: id, quantity: 1 }));
      await rejected(sixteen, null, { reason: "muitas_bebidas" });
      const fifteen = Object.values(productId)
        .slice(0, 15)
        .map((id) => ({ product_id: id, quantity: 1 }));
      expect((await place(s, BALCAO_ID, tableId[14], fifteen)).ok).toBe(true);

      // esgotada: recusa e aponta a bebida; nada gravado
      await become(s, "postgres");
      await s.exec(`update public.products set is_available = false where name = '${HEINEKEN}'`);
      const before = await count(s, "select count(*) n from public.orders");
      const sold = await place(s, BALCAO_ID, tableId[1], [item(BRAHMA), item(HEINEKEN)]);
      expect(sold).toMatchObject({ ok: false, code: "esgotado" });
      expect(sold.items).toEqual([
        { product_id: productId[HEINEKEN], name: HEINEKEN, reason: "esgotado" },
      ]);
      expect(await count(s, "select count(*) n from public.orders")).toBe(before);
    });
  });

  it("mesa inexistente, de outro restaurante, desativada ou técnica; preço enviado é ignorado", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect(await place(s, BALCAO_ID, randomUUID(), [item(BRAHMA)])).toMatchObject({
        code: "mesa_invalida",
        reason: "nao_encontrada",
      });
      expect(await place(s, BALCAO_ID, outroTable, [item(BRAHMA)])).toMatchObject({
        code: "mesa_invalida",
        reason: "nao_encontrada",
      });
      expect(await place(s, OUTRO_FUNC_ID, tableId[1], [item(BRAHMA)])).toMatchObject({
        code: "mesa_invalida",
        reason: "nao_encontrada",
      });
      await become(s, "postgres");
      await s.exec(`update public.tables set active = false where id = '${tableId[3]}'`);
      expect(await place(s, BALCAO_ID, tableId[3], [item(BRAHMA)])).toMatchObject({
        code: "mesa_invalida",
        reason: "inativa",
      });
      expect(await call(s, BALCAO_ID, "public.create_test_order()")).toMatchObject({ ok: true });
      await become(s, "postgres");
      const tech = await s.first<{ id: string }>("select id from public.tables where is_technical");
      expect(await place(s, BALCAO_ID, tech!.id, [item(BRAHMA)])).toMatchObject({
        code: "mesa_invalida",
        reason: "nao_encontrada",
      });

      const cheat = await place(s, BALCAO_ID, tableId[4], [
        { product_id: productId[BRAHMA], quantity: 1, price_cents: 1 },
      ]);
      expect(cheat.total_cents).toBe(price[BRAHMA]);
    });
  });

  it("anon, service_role, funcionário inativo e parâmetros nulos", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      for (const who of DENIED) {
        await become(s, who);
        expect(
          (
            await s.fails(
              "select public.staff_place_order($1::uuid, '[]'::jsonb, null, $2::uuid)",
              [tableId[1], randomUUID()],
            )
          ).code,
        ).toBe(PERMISSION_DENIED);
      }
      expect(
        await call(s, BALCAO_ID, "public.staff_place_order(null, '[]'::jsonb, null, $1::uuid)", [
          randomUUID(),
        ]),
      ).toMatchObject({
        code: "pedido_invalido",
        reason: "parametros_ausentes",
      });
      expect(
        await call(s, BALCAO_ID, "public.staff_place_order($1::uuid, '[]'::jsonb, null, null)", [
          tableId[1],
        ]),
      ).toMatchObject({
        reason: "parametros_ausentes",
      });
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await place(s, BALCAO_ID, tableId[1], [item(BRAHMA)])).toEqual({
        ok: false,
        code: "sem_permissao",
      });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("create_test_order (Mesa 0)", () => {
  const test = (s: Session, who: Who = BALCAO_ID) => call(s, who, "public.create_test_order()");

  it("cria o pedido de teste na mesa técnica, fora da série dos pedidos reais, sem seen_at", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const first = await test(s);
      expect(first).toMatchObject({
        ok: true,
        table_number: 0,
        daily_number: 9001,
        replayed: false,
      });
      expect(first.total_cents as number).toBeGreaterThan(0);
      const row = await orderRow(s, first.public_id as string);
      expect(row).toMatchObject({
        status: "pending",
        source: "test",
        client_id: null,
        handled_by: BALCAO_ID,
      });
      expect(row.seen_at).toBeNull(); // o som precisa tocar

      const second = await test(s, DONO_ID);
      expect(second).toMatchObject({ ok: true, daily_number: 9002 });

      // uma só mesa técnica, inativa, sem área, número 0, com token que o cliente não usa
      await become(s, "postgres");
      const tech = await s.rows<{
        number: number;
        active: boolean;
        area_id: string | null;
        ordering_blocked: boolean;
      }>(
        "select number, active, area_id, ordering_blocked from public.tables where restaurant_id = $1 and is_technical",
        [VIEIRAS_ID],
      );
      expect(tech).toEqual([{ number: 0, active: false, area_id: null, ordering_blocked: false }]);

      // o pedido real seguinte ainda é o Nº 1 do dia: o teste não abre buraco
      const real = await qrOrder(s, 1);
      expect((await orderRow(s, real)).daily_number).toBe(1);

      // itens são bebidas reais do cardápio
      const items = await s.rows<{ product_name: string }>(
        `select i.product_name from public.order_items i join public.orders o on o.id = i.order_id
         where o.public_id = $1`,
        [first.public_id],
      );
      expect(items.length).toBeGreaterThan(0);
      for (const i of items) expect(productId[i.product_name]).toBeTruthy();
    });
  });

  it("é invisível ao cliente: a mesa técnica é 'inativa' para o QR e o pedido não gasta a cota", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await test(s);
      await become(s, "postgres");
      const tech = await s.first<{ qr_token: string }>(
        "select qr_token from public.tables where is_technical",
      );
      expect(
        await call(s, "service_role", "public.get_table_by_token($1)", [tech!.qr_token]),
      ).toMatchObject({
        ok: false,
        code: "mesa_invalida",
        reason: "inativa",
      });
      expect(
        await call(
          s,
          "service_role",
          "public.place_order($1, $2::uuid, $3::uuid, $4::jsonb, null)",
          [tech!.qr_token, randomUUID(), randomUUID(), JSON.stringify([item(BRAHMA)])],
        ),
      ).toMatchObject({ ok: false, code: "mesa_invalida", reason: "inativa" });
      // o cardápio público não tem nada da mesa técnica
      const menu = await call(s, "service_role", "public.get_menu($1::uuid)", [VIEIRAS_ID]);
      expect(JSON.stringify(menu)).not.toContain(tech!.qr_token);
    });
  });

  it("fica de fora das estatísticas do turno e do histórico, mas aparece na fila (get_panel_snapshot)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const t = await test(s);
      await advance(s, BALCAO_ID, t.public_id as string);
      await advance(s, BALCAO_ID, t.public_id as string); // entregue
      const t2 = await test(s);
      const snap = await call(s, BALCAO_ID, "public.get_panel_snapshot()");
      const stats = snap.stats as Record<string, unknown>;
      expect(stats).toMatchObject({
        delivered: 0,
        cancelled: 0,
        open_pending: 0,
        open_preparing: 0,
      });
      expect(snap.history).toEqual([]);
      const open = (
        snap.orders as { public_id: string; table_number: number; source: string }[]
      ).filter((o) => o.source === "test");
      expect(open).toEqual([expect.objectContaining({ public_id: t2.public_id, table_number: 0 })]);
      const tables = snap.tables as { number: number }[];
      expect(tables.map((x) => x.number)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1)); // sem a Mesa 0
    });
  });

  it("não é número do dia do cliente em outro restaurante; sem bebida disponível recusa", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.products set is_available = false where restaurant_id = '${VIEIRAS_ID}'`,
      );
      expect(await test(s)).toEqual({ ok: false, code: "sem_bebidas" });
      expect(await count(s, "select count(*) n from public.tables where is_technical")).toBe(0);
      // o Outro Bar tem a própria mesa técnica
      expect(await test(s, OUTRO_FUNC_ID)).toMatchObject({
        ok: true,
        table_number: 0,
        daily_number: 9001,
      });
    });
  });

  it("anon, service_role e funcionário inativo", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.create_test_order()")).code).toBe(PERMISSION_DENIED);
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await test(s)).toEqual({ ok: false, code: "sem_permissao" });
      expect(await count(s, "select count(*) n from public.orders where source = 'test'")).toBe(0);
    });
  });

  it("a mesa técnica é protegida: só 0 para ela, nunca ativa, e o dono não a cria nem a ativa pela API", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await test(s);
      await become(s, "postgres");
      const tech = (await s.first<{ id: string }>(
        "select id from public.tables where is_technical",
      ))!.id;
      expect(
        (await s.fails(`update public.tables set active = true where id = '${tech}'`)).code,
      ).toBe("23514");
      expect(
        (await s.fails(`update public.tables set number = 99 where id = '${tech}'`)).code,
      ).toBe("23514");
      expect(
        (
          await s.fails(
            `update public.tables set is_technical = false, area_id = null where id = '${tech}'`,
          )
        ).code,
      ).toBe("23514");
      expect(
        (
          await s.fails(
            `insert into public.tables (restaurant_id, area_id, number, x, y, w, h) values ('${VIEIRAS_ID}', null, 99, 0, 0, 1, 1)`,
          )
        ).code,
      ).toBe("23514");
      expect(
        (
          await s.fails(
            `insert into public.tables (restaurant_id, area_id, number, x, y, w, h)
           select '${VIEIRAS_ID}', id, 0, 0, 0, 1, 1 from public.floor_areas limit 1`,
          )
        ).code,
      ).toBe("23514");

      // como dono, pela API: sem GRANT na coluna is_technical
      await become(s, DONO_ID);
      expect(
        (
          await s.fails(
            `insert into public.tables (restaurant_id, area_id, number, is_technical, active, x, y, w, h)
           values ('${VIEIRAS_ID}', null, 0, true, false, 0, 0, 1, 1)`,
          )
        ).code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (await s.fails(`update public.tables set is_technical = true where number = 1`)).code,
      ).toBe(PERMISSION_DENIED);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("record_panel_heartbeat", () => {
  const beat = (s: Session, who: Who, asCounter?: boolean) =>
    asCounter === undefined
      ? call(s, who, "public.record_panel_heartbeat()")
      : call(s, who, "public.record_panel_heartbeat($1::boolean)", [asCounter]);
  const presence = async (s: Session, id: string) => {
    await become(s, "postgres");
    return (await s.first<{ seen: string | null; role: string | null }>(
      "select panel_last_seen_at seen, panel_last_seen_by_role role from public.restaurants where id = $1",
      [id],
    ))!;
  };
  const seen = async (s: Session, id: string) => (await presence(s, id)).seen;

  it("funcionário (não dono) grava o batimento do próprio restaurante e o cardápio volta a aceitar pedidos", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(
        `update public.restaurants set require_live_panel = true, panel_last_seen_at = null, panel_last_seen_by_role = null where id = '${VIEIRAS_ID}'`,
      );
      const state = async () =>
        (await call(s, "service_role", "public.get_table_by_token($1)", [tokens[1]])).ordering;
      expect(await state()).toMatchObject({ accepting: false, reason: "painel_offline" });

      const result = await beat(s, BALCAO_ID);
      expect(result).toMatchObject({ ok: true, recorded: true });
      expect(await presence(s, VIEIRAS_ID)).toMatchObject({ role: "staff" });
      expect(await seen(s, VIEIRAS_ID)).not.toBeNull();
      expect(await state()).toEqual({ accepting: true });
      expect(await seen(s, OUTRO_ID)).toBeNull(); // só o próprio restaurante

      // o pedido do cliente entra (relógio real)
      const placed = await call(
        s,
        "service_role",
        "public.place_order($1, $2::uuid, $3::uuid, $4::jsonb, null)",
        [tokens[1], randomUUID(), randomUUID(), JSON.stringify([item(BRAHMA)])],
      );
      expect(placed.ok).toBe(true);
    });
  });

  it("dono só grava com p_as_counter=true; sem ele devolve recorded=false; não polui auditoria; anon, service_role e inativo não", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec("delete from public.audit_log");
      await s.exec(
        `update public.restaurants set panel_last_seen_at = null, panel_last_seen_by_role = null where id = '${VIEIRAS_ID}'`,
      );

      const donoObservando = await beat(s, DONO_ID);
      expect(donoObservando).toMatchObject({
        ok: true,
        recorded: false,
        reason: "owner_not_counter",
      });
      expect(await presence(s, VIEIRAS_ID)).toEqual({ seen: null, role: null });

      const donoNoBalcao = await beat(s, DONO_ID, true);
      expect(donoNoBalcao).toMatchObject({ ok: true, recorded: true });
      expect(await presence(s, VIEIRAS_ID)).toMatchObject({ role: "owner" });

      const func = await beat(s, BALCAO_ID);
      expect(func).toMatchObject({ ok: true, recorded: true });
      expect(await presence(s, VIEIRAS_ID)).toMatchObject({ role: "staff" });

      await become(s, "postgres");
      expect(await count(s, "select count(*) n from public.audit_log")).toBe(0);
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.record_panel_heartbeat()")).code).toBe(
          PERMISSION_DENIED,
        );
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      await s.exec(
        `update public.restaurants set panel_last_seen_at = null, panel_last_seen_by_role = null`,
      );
      expect(await beat(s, BALCAO_ID)).toEqual({ ok: false, code: "sem_permissao" });
      expect(await seen(s, VIEIRAS_ID)).toBeNull();
    });
  });

  it("o funcionário continua sem alterar as configurações do restaurante", async () => {
    await db.as({ role: "authenticated", userId: BALCAO_ID }, async (s) => {
      expect((await s.fails("update public.restaurants set service_fee_percent = 0")).code).toBe(
        PERMISSION_DENIED,
      );
      expect((await s.fails("update public.restaurants set simple_mode = true")).code).toBe(
        PERMISSION_DENIED,
      );
      expect(await s.affected("update public.restaurants set panel_last_seen_at = now()")).toBe(1);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("get_panel_snapshot", () => {
  const snapshot = (s: Session, who: Who = BALCAO_ID) =>
    call(s, who, "public.get_panel_snapshot()");
  type Snap = {
    orders: {
      public_id: string;
      status: string;
      table_number: number;
      tab_id: string | null;
      tab_number: number | null;
      tab_label: string | null;
      items: {
        id: string;
        name: string;
        quantity: number;
        unit_price_cents: number;
        is_alcoholic: boolean;
      }[];
      created_at: string;
    }[];
    service_calls: {
      id: string;
      kind: string;
      table_number: number;
      tab_id: string | null;
      tab_number: number | null;
      tab_label: string | null;
    }[];
    missing_reports: unknown[];
    history: {
      public_id: string;
      session_id: string | null;
      tab_id: string | null;
      tab_number: number | null;
      tab_label: string | null;
      status: string;
      can_undo: boolean;
      cancel_reason: string | null;
      items: { id: string; name: string; quantity: number; unit_price_cents: number }[];
    }[];
    stats: Record<string, number | null>;
    sold_out: { id: string; name: string }[];
    tables: {
      number: number;
      ordering_blocked: boolean;
      session: null | {
        id: string;
        orders_count: number;
        open_orders: number;
        total_cents: number;
        tabs: {
          id: string;
          tab_number: number;
          label: string | null;
          orders_count: number;
          total_cents: number;
        }[];
      };
    }[];
    permissions: {
      role: string;
      can_manage_menu: boolean;
      can_manage_tables_qr: boolean;
      staff_can_manage_menu: boolean;
      staff_menu_access_until: string | null;
      staff_can_manage_tables_qr: boolean;
      staff_tables_qr_access_until: string | null;
    };
    restaurant: {
      paused_until: string | null;
      simple_mode: boolean;
      warn_after_s: number;
      late_after_s: number;
      require_live_panel: boolean;
      panel_last_seen_at: string | null;
      panel_last_seen_by_role: string | null;
      panel_online: boolean;
      ordering: { accepting: boolean };
    };
    server_time: string;
    business_day: string;
  } & Res;

  it("devolve fila, chamados, histórico do dia, contagens, esgotados, pausa e mesas numa só consulta", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const a = await qrOrder(s, 2, [item(BRAHMA, 2), item(COCA)]); // em preparo
      const b = await qrOrder(s, 2, [item(HEINEKEN)]); // pendente
      const c = await qrOrder(s, 3, [item(COCA)]); // entregue
      const d = await qrOrder(s, 4, [item(COCA)]); // cancelado
      await advance(s, BALCAO_ID, a);
      await advance(s, BALCAO_ID, c);
      await advance(s, BALCAO_ID, c);
      await call(s, BALCAO_ID, "public.staff_cancel_order($1::uuid, 'esgotou')", [d]);
      await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
        tokens[5],
        randomUUID(),
      ]);
      await become(s, "postgres");
      await s.exec(`update public.products set is_available = false where name = '${HEINEKEN}'`);
      await s.exec(
        `update public.tables set ordering_blocked = true where number = 6 and restaurant_id = '${VIEIRAS_ID}'`,
      );

      const snap = (await snapshot(s)) as Snap;
      expect(snap.ok).toBe(true);
      expect(Math.abs(new Date(snap.server_time).getTime() - Date.now())).toBeLessThan(60_000);
      expect(snap.restaurant).toMatchObject({
        simple_mode: false,
        warn_after_s: 180,
        late_after_s: 360,
        paused_until: null,
        require_live_panel: false,
        panel_last_seen_at: null,
        panel_last_seen_by_role: null,
        panel_online: false,
      });
      expect(snap.permissions).toEqual({
        role: "staff",
        can_manage_menu: false,
        can_manage_tables_qr: false,
        staff_can_manage_menu: false,
        staff_menu_access_until: null,
        staff_can_manage_tables_qr: false,
        staff_tables_qr_access_until: null,
      });
      expect(snap.missing_reports).toEqual([]);

      // fila: só pending e preparing, mais antigo primeiro, com itens, ficha e álcool
      expect(snap.orders.map((o) => [o.public_id, o.status, o.table_number, o.tab_number])).toEqual(
        [
          [a, "preparing", 2, 1],
          [b, "pending", 2, 2],
        ],
      );
      expect(snap.orders[0].items).toEqual([
        expect.objectContaining({
          id: expect.any(String),
          name: BRAHMA,
          quantity: 2,
          unit_price_cents: price[BRAHMA],
          is_alcoholic: true,
        }),
        expect.objectContaining({
          id: expect.any(String),
          name: COCA,
          quantity: 1,
          unit_price_cents: price[COCA],
          is_alcoholic: false,
        }),
      ]);

      expect(snap.service_calls).toEqual([
        expect.objectContaining({ kind: "bill", table_number: 5, tab_id: null, tab_number: null }),
      ]);

      // histórico do dia: entregue (com desfazer) e cancelado (com motivo), mais recente primeiro
      expect(snap.history.map((h) => [h.public_id, h.status, h.tab_number])).toEqual([
        [d, "cancelled", 1],
        [c, "delivered", 1],
      ]);
      expect(snap.history[0].cancel_reason).toBe("Bebida acabou");
      expect(snap.history[0].session_id).toEqual(expect.any(String));
      expect(snap.history[0].items[0]).toMatchObject({
        id: expect.any(String),
        name: COCA,
        quantity: 1,
        unit_price_cents: price[COCA],
      });
      expect(snap.history[1].can_undo).toBe(true);

      expect(snap.stats).toMatchObject({
        delivered: 1,
        cancelled: 1,
        open_pending: 1,
        open_preparing: 1,
      });
      expect(snap.stats.avg_delivery_seconds).not.toBeNull();
      expect(snap.sold_out).toEqual([{ id: productId[HEINEKEN], name: HEINEKEN }]);

      // mesas por número, com a comanda aberta (total dos não cancelados) e fichas
      expect(snap.tables).toHaveLength(14);
      const t2 = snap.tables.find((t) => t.number === 2)!;
      expect(t2.session).toMatchObject({
        orders_count: 2,
        open_orders: 2,
        total_cents: price[BRAHMA] * 2 + price[COCA] + price[HEINEKEN],
      });
      expect(t2.session!.tabs).toHaveLength(2);
      expect(t2.session!.tabs.map((tab) => tab.tab_number)).toEqual([1, 2]);
      expect(snap.tables.find((t) => t.number === 4)!.session).toMatchObject({
        orders_count: 0,
        total_cents: 0,
      });
      expect(snap.tables.find((t) => t.number === 1)!.session).toBeNull();
      expect(snap.tables.find((t) => t.number === 6)!.ordering_blocked).toBe(true);
    });
  });

  it("o desfazer some do histórico depois de 5 minutos; só o dia de operação atual aparece", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const a = await qrOrder(s, 2);
      await advance(s, BALCAO_ID, a);
      await advance(s, BALCAO_ID, a);
      await setOrder(s, a, "delivered_at = now() - interval '6 minutes'");
      expect(((await snapshot(s)) as Snap).history[0]).toMatchObject({
        public_id: a,
        can_undo: false,
      });

      // pedido de dois dias atrás, entregue: fora do histórico do dia
      const old = await qrOrder(s, 3);
      await advance(s, BALCAO_ID, old);
      await advance(s, BALCAO_ID, old);
      await setOrder(
        s,
        old,
        "created_at = now() - interval '2 days', delivered_at = now() - interval '2 days' + interval '3 minutes', accepted_at = now() - interval '2 days'",
      );
      const snap = (await snapshot(s)) as Snap;
      expect(snap.history.map((h) => h.public_id)).toEqual([a]);
      expect(snap.stats).toMatchObject({ delivered: 1 });
    });
  });

  it("estado de pausa e modo simples aparecem", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await s.exec(`update public.restaurants set simple_mode = true where id = '${VIEIRAS_ID}'`);
      await call(s, BALCAO_ID, "public.set_ordering_paused($1::integer)", [20]);
      const snap = (await snapshot(s)) as Snap;
      expect(snap.restaurant.simple_mode).toBe(true);
      expect(snap.restaurant.paused_until).not.toBeNull();
      expect(snap.restaurant.ordering).toMatchObject({ accepting: false, reason: "pausado" });
    });
  });

  it("isolamento: o outro restaurante só vê o dele; nada de dado do cliente no retorno", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const client = randomUUID();
      await qrOrder(s, 2, [item(BRAHMA)], client);
      const mine = await snapshot(s);
      const text = JSON.stringify(mine);
      expect(text).not.toContain(client);
      expect(text).not.toContain("client_id");
      expect(text).not.toContain("idempotency_key");
      expect(text).not.toContain("qr_token");

      const theirs = (await snapshot(s, OUTRO_FUNC_ID)) as Snap;
      expect(theirs.orders.map((o) => o.public_id)).toEqual([outroOrder]);
      expect(theirs.tables).toHaveLength(1);
      expect(theirs.sold_out).toEqual([]);
      expect(JSON.stringify(theirs)).not.toContain("Brahma");
    });
  });

  it("anon, service_role e funcionário inativo", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      for (const who of DENIED) {
        await become(s, who);
        expect((await s.fails("select public.get_panel_snapshot()")).code).toBe(PERMISSION_DENIED);
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${BALCAO_ID}'`);
      expect(await snapshot(s)).toEqual({ ok: false, code: "sem_permissao" });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("contrato das funções do balcão", () => {
  const FUNCTIONS = [
    "advance_order(uuid, public.order_status)",
    "mark_order_seen(uuid)",
    "staff_cancel_order(uuid, text, text)",
    "undo_delivery(uuid)",
    "resolve_service_call(uuid)",
    "close_table_session(uuid, boolean)",
    "set_table_ordering_blocked(uuid, boolean)",
    "set_ordering_paused(integer)",
    "staff_place_order(uuid, jsonb, text, uuid, uuid)",
    "create_test_order()",
    "record_panel_heartbeat(boolean)",
    "get_panel_snapshot()",
    "close_table_tab(uuid, boolean)",
    "rename_table_tab(uuid, text)",
    "merge_table_tabs(uuid, uuid)",
    "create_manual_tab(uuid, text)",
    "resolve_missing_item_report(uuid)",
    "staff_update_order_items(uuid, jsonb, text)",
  ];

  it("executáveis só por authenticated (nem PUBLIC, nem anon, nem service_role)", async () => {
    const rows = await db.admin.rows<{
      fn: string;
      pub: boolean;
      anon: boolean;
      auth: boolean;
      srv: boolean;
    }>(
      `select f as fn,
              has_function_privilege('public', ('public.' || f)::regprocedure, 'execute') as pub,
              has_function_privilege('anon', ('public.' || f)::regprocedure, 'execute') as anon,
              has_function_privilege('authenticated', ('public.' || f)::regprocedure, 'execute') as auth,
              has_function_privilege('service_role', ('public.' || f)::regprocedure, 'execute') as srv
       from unnest($1::text[]) as f`,
      [FUNCTIONS],
    );
    expect(rows).toHaveLength(FUNCTIONS.length);
    for (const r of rows)
      expect(r, r.fn).toMatchObject({ pub: false, anon: false, auth: true, srv: false });
  });

  it("todas são SECURITY DEFINER, search_path vazio e têm comentário", async () => {
    const rows = await db.admin.rows<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      doc: string | null;
    }>(
      `select p.proname, p.prosecdef, p.proconfig, obj_description(p.oid, 'pg_proc') as doc
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = any($1::text[])`,
      [FUNCTIONS.map((f) => f.slice(0, f.indexOf("(")))],
    );
    expect(rows).toHaveLength(FUNCTIONS.length);
    for (const r of rows) {
      expect(r.prosecdef, r.proname).toBe(true);
      expect(r.proconfig, r.proname).toContain('search_path=""');
      expect(r.doc, r.proname).toBeTruthy();
    }
  });

  it("funções internas novas (private) não são executáveis por ninguém da API", async () => {
    const rows = await db.admin.rows<{
      proname: string;
      anon: boolean;
      auth: boolean;
      srv: boolean;
      pub: boolean;
    }>(
      `select p.proname,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as srv,
              has_function_privilege('public', p.oid, 'execute') as pub
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'private' and p.proname in
         ('create_order_core','notify_balcao','close_idle_sessions',
          'close_sessions_at_business_day_rollover','run_session_cleanup','delete_old_test_orders')`,
    );
    expect(rows).toHaveLength(6);
    for (const r of rows)
      expect(r, r.proname).toMatchObject({ anon: false, auth: false, srv: false, pub: false });
  });

  it("o funcionário continua sem escrever direto em pedidos, chamados e comandas", async () => {
    await db.as({ role: "authenticated", userId: BALCAO_ID }, async (s) => {
      for (const sql of [
        "update public.orders set status = 'cancelled'",
        "update public.service_calls set status = 'done'",
        "update public.table_sessions set closed_at = now()",
      ]) {
        expect((await s.fails(sql)).code, sql).toBe(PERMISSION_DENIED);
      }
      // mesas: a coluna tem GRANT, mas a RLS só deixa o dono (zero linhas afetadas)
      expect(await s.affected("update public.tables set ordering_blocked = true")).toBe(0);
    });
  });
});
