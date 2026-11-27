import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTableTabResultSchema,
  createManualTabResultSchema,
  mergeTableTabsResultSchema,
  panelSnapshotResultSchema,
  recordPanelHeartbeatResultSchema,
  renameTableTabResultSchema,
  resolveMissingItemReportResultSchema,
  staffPlaceOrderResultSchema,
  staffUpdateOrderItemsResultSchema,
} from "@/lib/balcao/contratos";
import { setStaffDelegationResultSchema } from "@/lib/donos/contratos";
import {
  placeOrderResultSchema,
  reportMissingItemsResultSchema,
  serviceCallResultSchema,
  setClientTabLabelResultSchema,
  tableClientHistoryResultSchema,
} from "@/lib/pedidos/contratos";
import { createDb, type Session, type TestDb } from "./helpers/db";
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
 * Ciclo 2 - Fase 1 (migrações 20261125100000, 20261125100100 e 20261125100200):
 * 1) Delegação temporária/contínua de cardápio e mesas/QR pelo dono + guards de colunas/Storage.
 * 2) Presença real do balcão vs dono observando (record_panel_heartbeat p_as_counter).
 * 3) Fichas por celular (session_tabs), chamados independentes, criação/fechamento/fusão/apelido.
 * 4) Comanda pública do cliente (get_table_client_history) e avisos de falta (missing_item_reports).
 * 5) Edição auditada de itens pela equipe (staff_update_order_items) + contratos Zod.
 */

type Res = Record<string, unknown> & { ok: boolean; code?: string };
type RealtimeMsg = {
  topic: string;
  event: string;
  private: boolean;
  payload: Record<string, unknown>;
};

let db: TestDb;
let brahmaId: string;
let cocaId: string;
let heinekenId: string;
const tokens: Record<number, string> = {};
const tableIds: Record<number, string> = {};
const prices: Record<string, number> = {};
let outroTableId: string;
let outroTableToken: string;
let outroProductId: string;

const TOPIC = `balcao:${VIEIRAS_ID}`;

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  await db.admin.exec(`
    update public.restaurants set require_live_panel = false;
    delete from public.audit_log;
    delete from realtime.messages;
  `);

  const products = await db.admin.rows<{ id: string; name: string; price_cents: number }>(
    "select id, name, price_cents from public.products where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const p of products) {
    prices[p.name] = p.price_cents;
    if (p.name === "Brahma 600 ml") brahmaId = p.id;
    if (p.name === "Coca-Cola lata 350 ml") cocaId = p.id;
    if (p.name === "Heineken long neck") heinekenId = p.id;
  }
  expect(brahmaId).toBeTruthy();
  expect(cocaId).toBeTruthy();
  expect(heinekenId).toBeTruthy();

  const tables = await db.admin.rows<{ id: string; number: number; qr_token: string }>(
    "select id, number, qr_token from public.tables where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const t of tables) {
    tableIds[t.number] = t.id;
    tokens[t.number] = t.qr_token;
  }

  const outroTable = (await db.admin.first<{ id: string; qr_token: string }>(
    "select id, qr_token from public.tables where restaurant_id = $1 limit 1",
    [OUTRO_ID],
  ))!;
  outroTableId = outroTable.id;
  outroTableToken = outroTable.qr_token;
  outroProductId = (await db.admin.first<{ id: string }>(
    "select id from public.products where restaurant_id = $1 limit 1",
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
  const isAuth = who !== "anon" && who !== "service_role";
  await s.exec(`set local role ${isAuth ? "authenticated" : who}`);
  const claims = isAuth ? { sub: who, role: "authenticated" } : { role: who };
  await s.rows("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
}

async function call(s: Session, who: Who, sql: string, params: unknown[] = []): Promise<Res> {
  await become(s, who);
  return (await s.first<{ r: Res }>(`select ${sql} as r`, params))!.r;
}

const tx = <T>(fn: (s: Session) => Promise<T>) => db.as({ role: "postgres" }, fn);

async function clearLogs(s: Session) {
  await become(s, "postgres");
  await s.exec("delete from public.audit_log; delete from realtime.messages;");
}

async function readMessages(s: Session): Promise<RealtimeMsg[]> {
  await become(s, "postgres");
  return s.rows<RealtimeMsg>(
    "select topic, event, private, payload from realtime.messages order by inserted_at, id",
  );
}

async function qrOrder(
  s: Session,
  table: number,
  clientId: string,
  items: { product_id: string; quantity: number }[],
  note: string | null = null,
) {
  const res = placeOrderResultSchema.parse(
    await call(s, "service_role", "public.place_order($1, $2::uuid, $3::uuid, $4::jsonb, $5)", [
      tokens[table],
      clientId,
      randomUUID(),
      JSON.stringify(items),
      note,
    ]),
  );
  if (!res.ok) throw new Error(`place_order falhou: ${JSON.stringify(res)}`);
  return res;
}

// ------------------------------------------------------------------------------------------
// 1. Delegação temporária/contínua (cardápio e mesas/QR)
// ------------------------------------------------------------------------------------------
describe("delegação de cardápio e mesas/QR (set_staff_delegation e guards)", () => {
  it("set_staff_delegation: libera 60m, 240m, contínua (null), revoga e valida recusas", async () => {
    await tx(async (s) => {
      await clearLogs(s);

      // 60 minutos
      const r60 = setStaffDelegationResultSchema.parse(
        await call(s, DONO_ID, "public.set_staff_delegation('menu', true, 60)"),
      );
      expect(r60).toMatchObject({ ok: true, changed: true, area: "menu", enabled: true });
      if (r60.ok) {
        expect(r60.access_until).not.toBeNull();
        const diffMs = new Date(r60.access_until!).getTime() - Date.now();
        expect(diffMs).toBeGreaterThan(58 * 60_000);
        expect(diffMs).toBeLessThan(62 * 60_000);
      }

      // 240 minutos (muda o prazo -> changed: true)
      const r240 = setStaffDelegationResultSchema.parse(
        await call(s, DONO_ID, "public.set_staff_delegation('menu', true, 240)"),
      );
      expect(r240).toMatchObject({ ok: true, changed: true, area: "menu", enabled: true });
      if (r240.ok) {
        const diffMs = new Date(r240.access_until!).getTime() - Date.now();
        expect(diffMs).toBeGreaterThan(238 * 60_000);
        expect(diffMs).toBeLessThan(242 * 60_000);
      }

      // contínua (null) e repetição idempotente
      const rNull = setStaffDelegationResultSchema.parse(
        await call(s, DONO_ID, "public.set_staff_delegation('menu', true, null)"),
      );
      expect(rNull).toEqual({
        ok: true,
        changed: true,
        area: "menu",
        enabled: true,
        access_until: null,
      });

      const rSame = setStaffDelegationResultSchema.parse(
        await call(s, DONO_ID, "public.set_staff_delegation('menu', true, null)"),
      );
      expect(rSame).toEqual({
        ok: true,
        changed: false,
        area: "menu",
        enabled: true,
        access_until: null,
      });

      // revogação + idempotência na revogação
      const rRev = setStaffDelegationResultSchema.parse(
        await call(s, DONO_ID, "public.set_staff_delegation('menu', false, null)"),
      );
      expect(rRev).toEqual({
        ok: true,
        changed: true,
        area: "menu",
        enabled: false,
        access_until: null,
      });
      const rRev2 = setStaffDelegationResultSchema.parse(
        await call(s, DONO_ID, "public.set_staff_delegation('menu', false, null)"),
      );
      expect(rRev2).toMatchObject({ ok: true, changed: false, enabled: false, access_until: null });

      // recusas de validação e permissão
      expect(
        setStaffDelegationResultSchema.parse(
          await call(s, BALCAO_ID, "public.set_staff_delegation('menu', true, 60)"),
        ),
      ).toEqual({ ok: false, code: "somente_dono" });
      expect(
        setStaffDelegationResultSchema.parse(
          await call(s, DONO_ID, "public.set_staff_delegation('outro', true, 60)"),
        ),
      ).toEqual({ ok: false, code: "area_invalida" });
      for (const bad of [0, 30, 120, -60]) {
        expect(
          setStaffDelegationResultSchema.parse(
            await call(s, DONO_ID, "public.set_staff_delegation('tables_qr', true, $1::int)", [
              bad,
            ]),
          ),
        ).toEqual({ ok: false, code: "duracao_invalida" });
      }
      expect(
        setStaffDelegationResultSchema.parse(
          await call(s, DONO_ID, "public.set_staff_delegation(null, true, 60)"),
        ),
      ).toEqual({ ok: false, code: "parametros_ausentes" });

      for (const denied of ["anon", "service_role"]) {
        await become(s, denied);
        expect((await s.fails("select public.set_staff_delegation('menu', true, null)")).code).toBe(
          "42501",
        );
      }

      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${DONO_ID}'`);
      expect(
        setStaffDelegationResultSchema.parse(
          await call(s, DONO_ID, "public.set_staff_delegation('menu', true, null)"),
        ),
      ).toEqual({ ok: false, code: "sem_permissao" });
    });
  });

  it("grava audit_log e dispara Realtime settings_changed apenas quando changed=true", async () => {
    await tx(async (s) => {
      await clearLogs(s);
      await call(s, DONO_ID, "public.set_staff_delegation('tables_qr', true, 60)");

      await become(s, "postgres");
      const logs = await s.rows<{ entity: string; action: string; user_id: string }>(
        "select entity, action, user_id from public.audit_log",
      );
      expect(logs).toEqual([{ entity: "restaurants", action: "update", user_id: DONO_ID }]);

      const msgs = await readMessages(s);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toMatchObject({
        topic: TOPIC,
        event: "settings_changed",
        payload: { scope: "restaurant", op: "update" },
      });

      // repetir sem mudança -> zero auditoria e zero Realtime
      await clearLogs(s);
      const rNoop = await call(s, DONO_ID, "public.set_staff_delegation('tables_qr', false, null)");
      expect(rNoop.changed).toBe(true);
      await clearLogs(s);
      const rNoop2 = await call(
        s,
        DONO_ID,
        "public.set_staff_delegation('tables_qr', false, null)",
      );
      expect(rNoop2.changed).toBe(false);
      await become(s, "postgres");
      expect(await s.rows("select 1 from public.audit_log")).toEqual([]);
      expect(await readMessages(s)).toEqual([]);
    });
  });

  it("expiração automática revoga acesso na hora e isola áreas menu vs tables_qr e funcionamento", async () => {
    await tx(async (s) => {
      await call(s, DONO_ID, "public.set_staff_delegation('menu', true, 60)");
      expect((await call(s, BALCAO_ID, "public.create_category('Porções')")).ok).toBe(true);
      expect(await call(s, BALCAO_ID, "public.create_table(4)")).toEqual({
        ok: false,
        code: "acesso_nao_liberado",
      });

      // expira no relógio do banco -> acesso cai imediatamente sem cron
      await become(s, "postgres");
      await s.exec(
        `update public.restaurants set staff_menu_access_until = now() - interval '1 second' where id = '${VIEIRAS_ID}'`,
      );
      expect(await call(s, BALCAO_ID, "public.create_category('Outra')")).toEqual({
        ok: false,
        code: "acesso_nao_liberado",
      });
      // set_product_available continua livre mesmo sem nenhuma delegação
      expect(
        (await call(s, BALCAO_ID, "public.set_product_available($1::uuid, false)", [brahmaId])).ok,
      ).toBe(true);

      // libera somente tables_qr: mesas funciona, cardápio e Storage seguem bloqueados
      await call(s, DONO_ID, "public.set_staff_delegation('tables_qr', true, 240)");
      expect((await call(s, BALCAO_ID, "public.create_table(4)")).ok).toBe(true);
      expect(await call(s, BALCAO_ID, "public.set_notice('Aviso', true)")).toEqual({
        ok: false,
        code: "acesso_nao_liberado",
      });

      // funcionamento sempre somente_dono mesmo com as duas áreas liberadas
      await call(s, DONO_ID, "public.set_staff_delegation('menu', true, null)");
      expect(await call(s, BALCAO_ID, "public.set_ordering_enabled(false)")).toEqual({
        ok: false,
        code: "somente_dono",
      });
      expect(await call(s, BALCAO_ID, "public.set_opening_hours(null)")).toEqual({
        ok: false,
        code: "somente_dono",
      });

      // get_panel_snapshot().permissions reflete corretamente
      const snapStaff = panelSnapshotResultSchema.parse(
        await call(s, BALCAO_ID, "public.get_panel_snapshot()"),
      );
      expect(snapStaff.ok).toBe(true);
      if (snapStaff.ok) {
        expect(snapStaff.permissions).toMatchObject({
          role: "staff",
          can_manage_menu: true,
          can_manage_tables_qr: true,
          staff_can_manage_menu: true,
          staff_menu_access_until: null,
          staff_can_manage_tables_qr: true,
        });
      }
      const snapOwner = panelSnapshotResultSchema.parse(
        await call(s, DONO_ID, "public.get_panel_snapshot()"),
      );
      if (snapOwner.ok) {
        expect(snapOwner.permissions?.role).toBe("owner");
        expect(snapOwner.permissions?.can_manage_menu).toBe(true);
      }
    });
  });

  it("guards diretos e Storage bucket bebidas bloqueiam sem delegação e liberam com menu", async () => {
    await tx(async (s) => {
      const path = `${VIEIRAS_ID}/${brahmaId}/${"a".repeat(32)}-320.webp`;
      const meta = JSON.stringify({ mimetype: "image/webp", size: 12000 });

      await become(s, BALCAO_ID);
      // products_staff_columns_guard: is_available passa, price_cents/name bloqueado
      expect(
        await s.affected(
          `update public.products set is_available = false where id = '${brahmaId}'`,
        ),
      ).toBe(1);
      expect(
        (await s.fails(`update public.products set price_cents = 9999 where id = '${brahmaId}'`))
          .code,
      ).toBe("42501");

      // restaurants_staff_columns_guard: notice bloqueado sem delegação, pausa passa
      expect(
        (await s.fails("update public.restaurants set notice_text = 'X', notice_active = true"))
          .code,
      ).toBe("42501");
      expect(
        await s.affected(
          "update public.restaurants set ordering_paused_until = now() + interval '10 minutes'",
        ),
      ).toBe(1);

      // Storage bebidas: bloqueado sem delegação e também com tables_qr apenas
      expect(
        (
          await s.fails(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('bebidas', $1, $2, $3::jsonb)",
            [path, BALCAO_ID, meta],
          )
        ).code,
      ).toBe("42501");

      await call(s, DONO_ID, "public.set_staff_delegation('tables_qr', true, null)");
      await become(s, BALCAO_ID);
      expect(
        (
          await s.fails(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('bebidas', $1, $2, $3::jsonb)",
            [path, BALCAO_ID, meta],
          )
        ).code,
      ).toBe("42501");

      // com menu liberado: guard e Storage passam
      await call(s, DONO_ID, "public.set_staff_delegation('menu', true, null)");
      await become(s, BALCAO_ID);
      expect(
        await s.affected(`update public.products set price_cents = 1500 where id = '${brahmaId}'`),
      ).toBe(1);
      expect(
        await s.affected(
          "update public.restaurants set notice_text = 'Aviso liberado', notice_active = true",
        ),
      ).toBe(1);
      expect(
        await s.affected(
          "insert into storage.objects (bucket_id, name, owner, metadata) values ('bebidas', $1, $2, $3::jsonb)",
          [path, BALCAO_ID, meta],
        ),
      ).toBe(1);
    });
  });
});

// ------------------------------------------------------------------------------------------
// 2. Presença do dono vs balcão (record_panel_heartbeat p_as_counter)
// ------------------------------------------------------------------------------------------
describe("presença real do balcão vs dono observando", () => {
  it("dono sem p_as_counter não mantém painel vivo; p_as_counter=true e staff mantêm; sem auditoria nem Realtime", async () => {
    await tx(async (s) => {
      await become(s, "postgres");
      await s.exec(
        `update public.restaurants
         set require_live_panel = true, panel_last_seen_at = null, panel_last_seen_by_role = null
         where id = '${VIEIRAS_ID}'`,
      );
      await clearLogs(s);

      // dono apenas observando
      const obs = recordPanelHeartbeatResultSchema.parse(
        await call(s, DONO_ID, "public.record_panel_heartbeat()"),
      );
      expect(obs).toMatchObject({ ok: true, recorded: false, reason: "owner_not_counter" });

      // continua painel_offline para o cliente
      const lookup1 = await call(s, "service_role", "public.get_table_by_token($1)", [tokens[1]]);
      expect(lookup1.ordering).toMatchObject({ accepting: false, reason: "painel_offline" });

      // dono assumindo o balcão (p_as_counter = true)
      const ownerCounter = recordPanelHeartbeatResultSchema.parse(
        await call(s, DONO_ID, "public.record_panel_heartbeat(true)"),
      );
      expect(ownerCounter).toMatchObject({ ok: true, recorded: true });

      const lookup2 = await call(s, "service_role", "public.get_table_by_token($1)", [tokens[1]]);
      expect(lookup2.ordering).toEqual({ accepting: true });

      const snapOwnerSeen = panelSnapshotResultSchema.parse(
        await call(s, BALCAO_ID, "public.get_panel_snapshot()"),
      );
      if (snapOwnerSeen.ok) {
        expect(snapOwnerSeen.restaurant).toMatchObject({
          require_live_panel: true,
          panel_last_seen_by_role: "owner",
          panel_online: true,
        });
      }

      // staff assume o batimento -> panel_last_seen_by_role vira 'staff'
      const staffBeat = recordPanelHeartbeatResultSchema.parse(
        await call(s, BALCAO_ID, "public.record_panel_heartbeat()"),
      );
      expect(staffBeat).toMatchObject({ ok: true, recorded: true });
      const snapStaffSeen = panelSnapshotResultSchema.parse(
        await call(s, DONO_ID, "public.get_panel_snapshot()"),
      );
      if (snapStaffSeen.ok) {
        expect(snapStaffSeen.restaurant).toMatchObject({
          panel_last_seen_by_role: "staff",
          panel_online: true,
        });
      }

      // nenhuma auditoria e nenhum evento Realtime pelo heartbeat
      await become(s, "postgres");
      expect(await s.rows("select 1 from public.audit_log")).toEqual([]);
      expect(await readMessages(s)).toEqual([]);
    });
  });
});

// ------------------------------------------------------------------------------------------
// 3. Fichas por celular (session_tabs)
// ------------------------------------------------------------------------------------------
describe("fichas por celular (session_tabs)", () => {
  it("cria Ficha 1 e Ficha 2 por aparelho, mantém ficha no reenvio e separa chamados bill por ficha (waiter único na mesa)", async () => {
    await tx(async (s) => {
      const clientA = randomUUID();
      const clientB = randomUUID();

      const o1 = await qrOrder(s, 1, clientA, [{ product_id: brahmaId, quantity: 1 }]);
      const o2 = await qrOrder(s, 1, clientB, [{ product_id: cocaId, quantity: 2 }]);
      const o3 = await qrOrder(s, 1, clientA, [{ product_id: heinekenId, quantity: 1 }]);

      expect(o1.tab_number).toBe(1);
      expect(o2.tab_number).toBe(2);
      expect(o3.tab_number).toBe(1);
      expect(o1.tab_id).toBeTruthy();
      expect(o3.tab_id).toBe(o1.tab_id);
      expect(o2.tab_id).not.toBe(o1.tab_id);

      // chamados bill são independentes por ficha
      const billA = serviceCallResultSchema.parse(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
          tokens[1],
          clientA,
        ]),
      );
      const billB = serviceCallResultSchema.parse(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
          tokens[1],
          clientB,
        ]),
      );
      const billARepeat = serviceCallResultSchema.parse(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
          tokens[1],
          clientA,
        ]),
      );
      expect(billA).toMatchObject({ ok: true, already_open: false, tab_number: 1 });
      expect(billB).toMatchObject({ ok: true, already_open: false, tab_number: 2 });
      expect(billARepeat).toMatchObject({ ok: true, already_open: true, tab_number: 1 });

      // chamado waiter é único por mesa
      const waiterA = serviceCallResultSchema.parse(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'waiter')", [
          tokens[1],
          clientA,
        ]),
      );
      const waiterB = serviceCallResultSchema.parse(
        await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'waiter')", [
          tokens[1],
          clientB,
        ]),
      );
      expect(waiterA).toMatchObject({ ok: true, already_open: false, tab_number: 1 });
      expect(waiterB).toMatchObject({ ok: true, already_open: true, tab_number: 1 });
    });
  });

  it("close_table_tab recusa pedidos_abertos sem force, fecha com force=true e próximo pedido do mesmo celular abre Ficha 3", async () => {
    await tx(async (s) => {
      const clientA = randomUUID();
      const clientB = randomUUID();
      const o1 = await qrOrder(s, 2, clientA, [{ product_id: brahmaId, quantity: 2 }]);
      await qrOrder(s, 2, clientB, [{ product_id: cocaId, quantity: 1 }]);

      // sem p_force com pedido em aberto -> recusa pedidos_abertos
      const blocked = closeTableTabResultSchema.parse(
        await call(s, BALCAO_ID, "public.close_table_tab($1::uuid, false)", [o1.tab_id]),
      );
      expect(blocked).toEqual({ ok: false, code: "pedidos_abertos", open_orders: 1 });

      // com p_force = true -> fecha e devolve resumo
      const forced = closeTableTabResultSchema.parse(
        await call(s, BALCAO_ID, "public.close_table_tab($1::uuid, true)", [o1.tab_id]),
      );
      expect(forced).toMatchObject({
        ok: true,
        closed: true,
        tab_id: o1.tab_id,
        tab_number: 1,
        table_number: 2,
        orders_count: 1,
        open_orders: 1,
        total_cents: prices["Brahma 600 ml"] * 2,
        forced: true,
      });

      // repetir fechamento -> closed: false
      expect(
        closeTableTabResultSchema.parse(
          await call(s, BALCAO_ID, "public.close_table_tab($1::uuid, false)", [o1.tab_id]),
        ),
      ).toEqual({ ok: true, closed: false, reason: "ficha_ja_fechada" });

      // mesmo clientA pede de novo na mesma comanda -> abre Ficha 3 (não reabre a 1)
      const o3 = await qrOrder(s, 2, clientA, [{ product_id: cocaId, quantity: 1 }]);
      expect(o3.tab_number).toBe(3);
      expect(o3.tab_id).not.toBe(o1.tab_id);
    });
  });

  it("rename_table_tab, set_client_tab_label, create_manual_tab e staff_place_order com p_tab_id", async () => {
    await tx(async (s) => {
      const clientA = randomUUID();
      const o1 = await qrOrder(s, 3, clientA, [{ product_id: brahmaId, quantity: 1 }]);

      // apelido pelo cliente
      const cRename = setClientTabLabelResultSchema.parse(
        await call(s, "service_role", "public.set_client_tab_label($1, $2::uuid, '  João  ')", [
          tokens[3],
          clientA,
        ]),
      );
      expect(cRename).toEqual({
        ok: true,
        changed: true,
        tab_id: o1.tab_id,
        tab_number: 1,
        label: "João",
      });
      expect(
        setClientTabLabelResultSchema.parse(
          await call(s, "service_role", "public.set_client_tab_label($1, $2::uuid, $3)", [
            tokens[3],
            clientA,
            "a".repeat(25),
          ]),
        ),
      ).toEqual({ ok: false, code: "apelido_longo" });
      expect(
        setClientTabLabelResultSchema.parse(
          await call(s, "service_role", "public.set_client_tab_label($1, $2::uuid, 'Sem Ficha')", [
            tokens[3],
            randomUUID(),
          ]),
        ),
      ).toEqual({ ok: false, code: "ficha_nao_encontrada" });

      // renomear pelo balcão (rename_table_tab) + idempotência + limpar para null
      expect(
        renameTableTabResultSchema.parse(
          await call(s, BALCAO_ID, "public.rename_table_tab($1::uuid, 'João')", [o1.tab_id]),
        ),
      ).toMatchObject({ ok: true, changed: false, label: "João" });
      expect(
        renameTableTabResultSchema.parse(
          await call(s, BALCAO_ID, "public.rename_table_tab($1::uuid, '  Mesa João  ')", [
            o1.tab_id,
          ]),
        ),
      ).toMatchObject({ ok: true, changed: true, label: "Mesa João" });
      expect(
        renameTableTabResultSchema.parse(
          await call(s, BALCAO_ID, "public.rename_table_tab($1::uuid, '   ')", [o1.tab_id]),
        ),
      ).toMatchObject({ ok: true, changed: true, label: null });

      // create_manual_tab em mesa vazia (mesa 4) e staff_place_order na ficha manual
      const manual = createManualTabResultSchema.parse(
        await call(s, BALCAO_ID, "public.create_manual_tab($1::uuid, '  Maria  ')", [tableIds[4]]),
      );
      expect(manual).toMatchObject({
        ok: true,
        table_id: tableIds[4],
        table_number: 4,
        tab_number: 1,
        label: "Maria",
      });
      if (!manual.ok) throw new Error("create_manual_tab falhou");

      const staffOnTab = staffPlaceOrderResultSchema.parse(
        await call(
          s,
          BALCAO_ID,
          "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid, $4::uuid)",
          [
            tableIds[4],
            JSON.stringify([{ product_id: cocaId, quantity: 2 }]),
            randomUUID(),
            manual.id,
          ],
        ),
      );
      expect(staffOnTab).toMatchObject({ ok: true, tab_id: manual.id, tab_number: 1 });

      // staff_place_order recusa ficha de outra mesa, de outro restaurante ou fechada -> ficha_invalida
      expect(
        staffPlaceOrderResultSchema.parse(
          await call(
            s,
            BALCAO_ID,
            "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid, $4::uuid)",
            [
              tableIds[4],
              JSON.stringify([{ product_id: cocaId, quantity: 1 }]),
              randomUUID(),
              o1.tab_id, // pertence à mesa 3
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "ficha_invalida" });

      await call(s, BALCAO_ID, "public.close_table_tab($1::uuid, true)", [manual.id]);
      expect(
        staffPlaceOrderResultSchema.parse(
          await call(
            s,
            BALCAO_ID,
            "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid, $4::uuid)",
            [
              tableIds[4],
              JSON.stringify([{ product_id: cocaId, quantity: 1 }]),
              randomUUID(),
              manual.id, // ficha já fechada
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "ficha_invalida" });
      expect(
        renameTableTabResultSchema.parse(
          await call(s, BALCAO_ID, "public.rename_table_tab($1::uuid, 'Depois')", [manual.id]),
        ),
      ).toEqual({ ok: false, code: "ficha_fechada" });
    });
  });

  it("merge_table_tabs junta pedidos, relatos de falta e chamados bill abertos nas duas fichas com auditoria", async () => {
    await tx(async (s) => {
      const clientA = randomUUID();
      const clientB = randomUUID();
      const o1 = await qrOrder(s, 5, clientA, [{ product_id: brahmaId, quantity: 2 }]);
      const o2 = await qrOrder(s, 5, clientB, [{ product_id: cocaId, quantity: 1 }]);

      // chamado bill aberto nas duas fichas!
      await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
        tokens[5],
        clientA,
      ]);
      await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
        tokens[5],
        clientB,
      ]);

      // relato de falta aberto na ficha de origem (o2)
      await become(s, "postgres");
      const o2Item = (await s.first<{ id: string }>(
        `select oi.id from public.order_items oi
         join public.orders o on o.id = oi.order_id
         where o.public_id = $1`,
        [o2.public_id],
      ))!;
      const rep = reportMissingItemsResultSchema.parse(
        await call(
          s,
          "service_role",
          "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb, 'missing', 'Não veio')",
          [
            tokens[5],
            clientB,
            o2.public_id,
            JSON.stringify([{ order_item_id: o2Item.id, missing_quantity: 1 }]),
          ],
        ),
      );
      expect(rep.ok).toBe(true);

      await clearLogs(s);

      // recusas antes de juntar
      expect(
        mergeTableTabsResultSchema.parse(
          await call(s, BALCAO_ID, "public.merge_table_tabs($1::uuid, $1::uuid)", [o1.tab_id]),
        ),
      ).toEqual({ ok: false, code: "mesma_ficha" });

      const oOutroMesa = await qrOrder(s, 6, randomUUID(), [{ product_id: brahmaId, quantity: 1 }]);
      expect(
        mergeTableTabsResultSchema.parse(
          await call(s, BALCAO_ID, "public.merge_table_tabs($1::uuid, $2::uuid)", [
            o2.tab_id,
            oOutroMesa.tab_id,
          ]),
        ),
      ).toEqual({ ok: false, code: "comandas_diferentes" });

      // junta Ficha 2 (o2) em Ficha 1 (o1)
      const merged = mergeTableTabsResultSchema.parse(
        await call(s, BALCAO_ID, "public.merge_table_tabs($1::uuid, $2::uuid)", [
          o2.tab_id,
          o1.tab_id,
        ]),
      );
      expect(merged).toEqual({
        ok: true,
        source_tab_id: o2.tab_id,
        source_tab_number: 2,
        target_tab_id: o1.tab_id,
        target_tab_number: 1,
        moved_orders: 1,
      });

      await become(s, "postgres");
      // pedido e relato agora pertencem à ficha destino; ficha origem fechada
      expect(
        (await s.first<{ tab_id: string }>(
          "select tab_id from public.orders where public_id = $1",
          [o2.public_id],
        ))!.tab_id,
      ).toBe(o1.tab_id);
      expect(
        (await s.first<{ tab_id: string }>(
          "select tab_id from public.missing_item_reports where order_item_id = $1",
          [o2Item.id],
        ))!.tab_id,
      ).toBe(o1.tab_id);
      expect(
        (await s.first<{ closed_at: string | null }>(
          "select closed_at from public.session_tabs where id = $1",
          [o2.tab_id],
        ))!.closed_at,
      ).not.toBeNull();

      // chamado bill: apenas 1 aberto (o do destino), origem resolvido como 'done'
      const bills = await s.rows<{ status: string; tab_id: string }>(
        "select status::text, tab_id from public.service_calls where table_id = $1 and kind = 'bill' order by created_at",
        [tableIds[5]],
      );
      expect(bills.map((b) => [b.status, b.tab_id])).toEqual([
        ["open", o1.tab_id],
        ["done", o1.tab_id],
      ]);

      // auditoria session_tabs_merge
      const audit = await s.first<{ entity: string; entity_id: string; user_id: string }>(
        "select entity, entity_id, user_id from public.audit_log where entity = 'session_tabs_merge'",
      );
      expect(audit).toEqual({
        entity: "session_tabs_merge",
        entity_id: o1.tab_id,
        user_id: BALCAO_ID,
      });
    });
  });

  it("close_table_session fecha todas as fichas, resolve faltas abertas e emite só 1 table_session_changed; idle/rollover também", async () => {
    await tx(async (s) => {
      const c1 = randomUUID();
      const c2 = randomUUID();
      const o1 = await qrOrder(s, 7, c1, [{ product_id: brahmaId, quantity: 1 }]);
      await qrOrder(s, 7, c2, [{ product_id: cocaId, quantity: 1 }]);

      await become(s, "postgres");
      const item1 = (await s.first<{ id: string }>(
        "select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.public_id = $1",
        [o1.public_id],
      ))!;
      await call(
        s,
        "service_role",
        "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
        [
          tokens[7],
          c1,
          o1.public_id,
          JSON.stringify([{ order_item_id: item1.id, missing_quantity: 1 }]),
        ],
      );

      await clearLogs(s);
      const closed = await call(s, BALCAO_ID, "public.close_table_session($1::uuid, true)", [
        tableIds[7],
      ]);
      expect(closed).toMatchObject({ ok: true, closed: true });

      const msgs = await readMessages(s);
      expect(msgs.filter((m) => m.event === "table_session_changed")).toHaveLength(1);
      expect(msgs.map((m) => m.event)).toEqual(["table_session_changed", "missing_item_changed"]);

      await become(s, "postgres");
      const openTabs = (await s.first<{ n: number }>(
        "select count(*)::int n from public.session_tabs where table_id = $1 and closed_at is null",
        [tableIds[7]],
      ))!.n;
      const openMissing = (await s.first<{ n: number }>(
        "select count(*)::int n from public.missing_item_reports where table_id = $1 and status = 'open'",
        [tableIds[7]],
      ))!.n;
      expect(openTabs).toBe(0);
      expect(openMissing).toBe(0);

      // close_idle_sessions: comanda ociosa + relato recente mantém viva, após 4h fecha fichas e resolve faltas
      const c3 = randomUUID();
      const oIdle = await qrOrder(s, 8, c3, [{ product_id: brahmaId, quantity: 1 }]);
      await become(s, "postgres");
      const itemIdle = (await s.first<{ id: string }>(
        "select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.public_id = $1",
        [oIdle.public_id],
      ))!;
      await call(
        s,
        "service_role",
        "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
        [
          tokens[8],
          c3,
          oIdle.public_id,
          JSON.stringify([{ order_item_id: itemIdle.id, missing_quantity: 1 }]),
        ],
      );
      await become(s, "postgres");
      await s.exec("set local session_replication_role = replica");
      await s.exec(
        `update public.table_sessions set opened_at = now() - interval '6 hours' where table_id = '${tableIds[8]}';
         update public.orders set created_at = now() - interval '5 hours', updated_at = now() - interval '5 hours' where table_id = '${tableIds[8]}';`,
      );
      await s.exec("set local session_replication_role = origin");
      // relato criado agora -> mantém comanda da mesa 8 viva no close_idle_sessions(now())
      await s.rows("select private.close_idle_sessions(now())");
      expect(
        (await s.first<{ closed_at: string | null }>(
          "select closed_at from public.table_sessions where table_id = $1",
          [tableIds[8]],
        ))!.closed_at,
      ).toBeNull();
      // passando p_now + 5h -> fecha comanda, ficha e resolve relato
      expect(
        (await s.first<{ n: number }>(
          "select private.close_idle_sessions(now() + interval '5 hours') as n",
        ))!.n,
      ).toBeGreaterThanOrEqual(1);
      expect(
        (await s.first<{ closed_at: string | null }>(
          "select closed_at from public.table_sessions where table_id = $1",
          [tableIds[8]],
        ))!.closed_at,
      ).not.toBeNull();
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.session_tabs where table_id = $1 and closed_at is null",
          [tableIds[8]],
        ))!.n,
      ).toBe(0);
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.missing_item_reports where table_id = $1 and status = 'open'",
          [tableIds[8]],
        ))!.n,
      ).toBe(0);

      // rollover de dia fecha fichas e resolve faltas abertas
      const c4 = randomUUID();
      const oRoll = await qrOrder(s, 9, c4, [{ product_id: brahmaId, quantity: 1 }]);
      await become(s, "postgres");
      const itemRoll = (await s.first<{ id: string }>(
        "select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.public_id = $1",
        [oRoll.public_id],
      ))!;
      await call(
        s,
        "service_role",
        "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
        [
          tokens[9],
          c4,
          oRoll.public_id,
          JSON.stringify([{ order_item_id: itemRoll.id, missing_quantity: 1 }]),
        ],
      );
      await become(s, "postgres");
      expect(
        (await s.first<{ n: number }>(
          "select private.close_sessions_at_business_day_rollover(now() + interval '2 days') as n",
        ))!.n,
      ).toBeGreaterThanOrEqual(1);
      expect(
        (await s.first<{ closed_at: string | null }>(
          "select closed_at from public.table_sessions where table_id = $1",
          [tableIds[9]],
        ))!.closed_at,
      ).not.toBeNull();
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.session_tabs where table_id = $1 and closed_at is null",
          [tableIds[9]],
        ))!.n,
      ).toBe(0);
      expect(
        (await s.first<{ n: number }>(
          "select count(*)::int n from public.missing_item_reports where table_id = $1 and status = 'open'",
          [tableIds[9]],
        ))!.n,
      ).toBe(0);
    });
  });
});

// ------------------------------------------------------------------------------------------
// 4. Comanda do cliente (get_table_client_history) e avisos de falta (missing_item_reports)
// ------------------------------------------------------------------------------------------
describe("comanda do cliente e avisos de falta", () => {
  it("get_table_client_history nunca vaza client_id/note/handled_by/pedidos teste e calcula my_tab vs mesa", async () => {
    await tx(async (s) => {
      const clientA = randomUUID();
      const clientB = randomUUID();

      // mesa sem comanda aberta
      const empty = tableClientHistoryResultSchema.parse(
        await call(s, "service_role", "public.get_table_client_history($1, $2::uuid)", [
          tokens[10],
          clientA,
        ]),
      );
      expect(empty).toMatchObject({
        ok: true,
        table_number: 10,
        session: null,
        my_tab: null,
        tabs: [],
        orders: [],
        open_calls: [],
      });

      const o1 = await qrOrder(
        s,
        10,
        clientA,
        [
          { product_id: brahmaId, quantity: 2 },
          { product_id: cocaId, quantity: 1 },
        ],
        "Sem limão secreto",
      );
      await qrOrder(s, 10, clientB, [{ product_id: heinekenId, quantity: 1 }]);
      await call(s, BALCAO_ID, "public.create_test_order()");
      await call(s, "service_role", "public.create_service_call($1, $2::uuid, 'bill')", [
        tokens[10],
        clientA,
      ]);

      const hist = tableClientHistoryResultSchema.parse(
        await call(s, "service_role", "public.get_table_client_history($1, $2::uuid)", [
          tokens[10],
          clientA,
        ]),
      );
      expect(hist.ok).toBe(true);
      if (!hist.ok) throw new Error("hist falhou");

      const expectedA = prices["Brahma 600 ml"] * 2 + prices["Coca-Cola lata 350 ml"];
      const expectedB = prices["Heineken long neck"];

      expect(hist.my_tab).toMatchObject({
        id: o1.tab_id,
        tab_number: 1,
        orders_count: 1,
        total_cents: expectedA,
      });
      expect(hist.session).toMatchObject({
        orders_count: 2,
        total_cents: expectedA + expectedB,
      });
      expect(hist.tabs).toHaveLength(2);
      expect(hist.tabs.map((t) => [t.tab_number, t.is_mine, t.total_cents])).toEqual([
        [1, true, expectedA],
        [2, false, expectedB],
      ]);
      expect(hist.orders).toHaveLength(2);
      expect(hist.orders.some((o) => o.source === "test")).toBe(false);
      expect(hist.open_calls[0]).toMatchObject({ kind: "bill", tab_number: 1, is_mine: true });

      // nenhum client_id, observação secreta ou id/handled_by interno no payload JSON
      const serialized = JSON.stringify(hist);
      expect(serialized).not.toContain(clientA);
      expect(serialized).not.toContain(clientB);
      expect(serialized).not.toContain("client_id");
      expect(serialized).not.toContain("Sem limão secreto");
      expect(serialized).not.toContain("handled_by");
      expect(serialized).not.toContain("idempotency_key");

      // fora de service_role: 42501
      for (const role of ["anon", BALCAO_ID, DONO_ID]) {
        await become(s, role);
        expect(
          (
            await s.fails("select public.get_table_client_history($1, $2::uuid)", [
              tokens[10],
              clientA,
            ])
          ).code,
        ).toBe("42501");
      }
    });
  });

  it("report_missing_items, resolve_missing_item_report, idempotência, bloqueios, limite 10/10min e Realtime missing_item_changed", async () => {
    await tx(async (s) => {
      const clientA = randomUUID();
      const o1 = await qrOrder(s, 11, clientA, [
        { product_id: brahmaId, quantity: 3 },
        { product_id: cocaId, quantity: 2 },
      ]);
      await become(s, "postgres");
      const items = await s.rows<{ id: string; product_id: string }>(
        `select oi.id, oi.product_id from public.order_items oi
         join public.orders o on o.id = oi.order_id
         where o.public_id = $1`,
        [o1.public_id],
      );
      const brahmaItem = items.find((i) => i.product_id === brahmaId)!.id;
      const cocaItem = items.find((i) => i.product_id === cocaId)!.id;

      await clearLogs(s);

      // quantidade parcial (2 de 3) e nota normalizada
      const r1 = reportMissingItemsResultSchema.parse(
        await call(
          s,
          "service_role",
          "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb, 'missing', '  Faltaram duas  ')",
          [
            tokens[11],
            clientA,
            o1.public_id,
            JSON.stringify([{ order_item_id: brahmaItem, missing_quantity: 2 }]),
          ],
        ),
      );
      expect(r1).toMatchObject({ ok: true, created_count: 1, already_open_count: 0 });
      if (!r1.ok) throw new Error("report falhou");

      // Realtime missing_item_changed (insert), sem nota nem produto
      const msgs = await readMessages(s);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toMatchObject({
        topic: TOPIC,
        event: "missing_item_changed",
        private: true,
        payload: { op: "insert", id: r1.report_ids[0] },
      });
      expect(JSON.stringify(msgs[0])).not.toContain("Faltaram duas");
      expect(JSON.stringify(msgs[0])).not.toContain(clientA);

      // painel enxerga em missing_reports
      const snap = panelSnapshotResultSchema.parse(
        await call(s, BALCAO_ID, "public.get_panel_snapshot()"),
      );
      if (snap.ok) {
        expect(snap.missing_reports).toEqual([
          expect.objectContaining({
            id: r1.report_ids[0],
            order_public_id: o1.public_id,
            order_item_id: brahmaItem,
            product_name: "Brahma 600 ml",
            ordered_quantity: 3,
            missing_quantity: 2,
            reason: "missing",
            note: "Faltaram duas",
            table_number: 11,
            tab_number: 1,
          }),
        ]);
      }

      // idempotência parcial: brahmaItem já aberto (already_open_count: 1), cocaItem novo (created_count: 1)
      const r2 = reportMissingItemsResultSchema.parse(
        await call(
          s,
          "service_role",
          "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb, 'wrong_item', null)",
          [
            tokens[11],
            clientA,
            o1.public_id,
            JSON.stringify([
              { order_item_id: brahmaItem, missing_quantity: 1 },
              { order_item_id: cocaItem, missing_quantity: 1 },
            ]),
          ],
        ),
      );
      expect(r2).toMatchObject({ ok: true, created_count: 1, already_open_count: 1 });
      if (!r2.ok) throw new Error("report 2 falhou");

      // resolve_missing_item_report (equipe) + idempotência + Realtime update
      await clearLogs(s);
      const resolved = resolveMissingItemReportResultSchema.parse(
        await call(s, BALCAO_ID, "public.resolve_missing_item_report($1::uuid)", [
          r1.report_ids[0],
        ]),
      );
      expect(resolved).toMatchObject({ ok: true, changed: true, status: "resolved" });
      expect(
        resolveMissingItemReportResultSchema.parse(
          await call(s, BALCAO_ID, "public.resolve_missing_item_report($1::uuid)", [
            r1.report_ids[0],
          ]),
        ),
      ).toMatchObject({ ok: true, changed: false, status: "resolved" });
      const msgsRes = await readMessages(s);
      expect(msgsRes).toHaveLength(1);
      expect(msgsRes[0]).toMatchObject({
        topic: TOPIC,
        event: "missing_item_changed",
        payload: { op: "update", id: r1.report_ids[0] },
      });

      // recusas: nota longa, quantidade maior que a do item, pedido cancelado, ficha fechada
      expect(
        reportMissingItemsResultSchema.parse(
          await call(
            s,
            "service_role",
            "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb, 'missing', $5)",
            [
              tokens[11],
              clientA,
              o1.public_id,
              JSON.stringify([{ order_item_id: brahmaItem, missing_quantity: 1 }]),
              "a".repeat(101),
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "nota_longa" });

      expect(
        reportMissingItemsResultSchema.parse(
          await call(
            s,
            "service_role",
            "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
            [
              tokens[11],
              clientA,
              o1.public_id,
              JSON.stringify([{ order_item_id: brahmaItem, missing_quantity: 4 }]),
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "itens_invalidos", reason: "quantidade_invalida" });

      const oCancel = await qrOrder(s, 11, clientA, [{ product_id: cocaId, quantity: 1 }]);
      await call(s, BALCAO_ID, "public.staff_cancel_order($1::uuid, 'esgotou')", [
        oCancel.public_id,
      ]);
      await become(s, "postgres");
      const oCancelItem = (await s.first<{ id: string }>(
        "select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.public_id = $1",
        [oCancel.public_id],
      ))!;
      expect(
        reportMissingItemsResultSchema.parse(
          await call(
            s,
            "service_role",
            "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
            [
              tokens[11],
              clientA,
              oCancel.public_id,
              JSON.stringify([{ order_item_id: oCancelItem.id, missing_quantity: 1 }]),
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "pedido_cancelado" });

      // limite de 10 em 10 min na mesa (já existem 2 relatos criados para mesa 11: r1 resolvido + r2 aberto)
      for (let i = 0; i < 8; i++) {
        await call(s, BALCAO_ID, "public.resolve_missing_item_report($1::uuid)", [
          r2.report_ids[0],
        ]);
        // resolve e cria um novo em brahmaItem (já resolvido antes) alternando não, vamos criar 8 pedidos rápidos ou resolver e reabrir o brahmaItem!
        const rLoop = reportMissingItemsResultSchema.parse(
          await call(
            s,
            "service_role",
            "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
            [
              tokens[11],
              clientA,
              o1.public_id,
              JSON.stringify([{ order_item_id: brahmaItem, missing_quantity: 1 }]),
            ],
          ),
        );
        expect(rLoop.ok).toBe(true);
        if (rLoop.ok && rLoop.report_ids[0]) {
          await call(s, BALCAO_ID, "public.resolve_missing_item_report($1::uuid)", [
            rLoop.report_ids[0],
          ]);
        }
      }
      // 11º na janela de 10 minutos -> muitos_avisos
      expect(
        reportMissingItemsResultSchema.parse(
          await call(
            s,
            "service_role",
            "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
            [
              tokens[11],
              clientA,
              o1.public_id,
              JSON.stringify([{ order_item_id: brahmaItem, missing_quantity: 1 }]),
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "muitos_avisos" });

      // ficha fechada bloqueia relato (limpa limite ou testa em outra mesa)
      const client12 = randomUUID();
      const o12 = await qrOrder(s, 12, client12, [{ product_id: brahmaId, quantity: 1 }]);
      await qrOrder(s, 12, randomUUID(), [{ product_id: cocaId, quantity: 1 }]); // mantém comanda aberta
      await become(s, "postgres");
      const item12 = (await s.first<{ id: string }>(
        "select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.public_id = $1",
        [o12.public_id],
      ))!;
      await call(s, BALCAO_ID, "public.close_table_tab($1::uuid, true)", [o12.tab_id]);
      expect(
        reportMissingItemsResultSchema.parse(
          await call(
            s,
            "service_role",
            "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
            [
              tokens[12],
              client12,
              o12.public_id,
              JSON.stringify([{ order_item_id: item12.id, missing_quantity: 1 }]),
            ],
          ),
        ),
      ).toEqual({ ok: false, code: "ficha_fechada" });
    });
  });
});

// ------------------------------------------------------------------------------------------
// 5. Edição auditada de itens pela equipe (staff_update_order_items)
// ------------------------------------------------------------------------------------------
describe("edição auditada de itens pela equipe (staff_update_order_items)", () => {
  it("reduz quantidade, remove item, zera pedido delivered cancelando e limpando delivered_at, valida motivo/prazo/changed=false", async () => {
    await tx(async (s) => {
      const client = randomUUID();
      const o1 = await qrOrder(s, 13, client, [
        { product_id: brahmaId, quantity: 3 },
        { product_id: cocaId, quantity: 2 },
      ]);
      // entrega o pedido (delivered) e abre relato de falta em brahma
      await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [o1.public_id]);
      await call(s, BALCAO_ID, "public.advance_order($1::uuid)", [o1.public_id]);

      await become(s, "postgres");
      const items = await s.rows<{ id: string; product_id: string }>(
        `select oi.id, oi.product_id from public.order_items oi
         join public.orders o on o.id = oi.order_id
         where o.public_id = $1`,
        [o1.public_id],
      );
      const brahmaItem = items.find((i) => i.product_id === brahmaId)!.id;
      const cocaItem = items.find((i) => i.product_id === cocaId)!.id;

      await call(
        s,
        "service_role",
        "public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb)",
        [
          tokens[13],
          client,
          o1.public_id,
          JSON.stringify([{ order_item_id: brahmaItem, missing_quantity: 1 }]),
        ],
      );

      // motivo obrigatório e longo
      expect(
        staffUpdateOrderItemsResultSchema.parse(
          await call(s, BALCAO_ID, "public.staff_update_order_items($1::uuid, $2::jsonb, '   ')", [
            o1.public_id,
            JSON.stringify([{ order_item_id: brahmaItem, quantity: 2 }]),
          ]),
        ),
      ).toEqual({ ok: false, code: "motivo_obrigatorio" });

      expect(
        staffUpdateOrderItemsResultSchema.parse(
          await call(s, BALCAO_ID, "public.staff_update_order_items($1::uuid, $2::jsonb, $3)", [
            o1.public_id,
            JSON.stringify([{ order_item_id: brahmaItem, quantity: 2 }]),
            "m".repeat(81),
          ]),
        ),
      ).toEqual({ ok: false, code: "motivo_longo" });

      // sem mudança (changed: false) -> não grava auditoria, não dispara Realtime, não resolve relato
      await clearLogs(s);
      const noop = staffUpdateOrderItemsResultSchema.parse(
        await call(
          s,
          BALCAO_ID,
          "public.staff_update_order_items($1::uuid, $2::jsonb, 'Conferência')",
          [o1.public_id, JSON.stringify([{ order_item_id: brahmaItem, quantity: 3 }])],
        ),
      );
      expect(noop).toEqual({
        ok: true,
        changed: false,
        public_id: o1.public_id,
        status: "delivered",
        total_cents: prices["Brahma 600 ml"] * 3 + prices["Coca-Cola lata 350 ml"] * 2,
      });
      await become(s, "postgres");
      expect(await s.rows("select 1 from public.audit_log")).toEqual([]);
      expect(await readMessages(s)).toEqual([]);
      expect(
        (await s.first<{ status: string }>(
          "select status::text from public.missing_item_reports where order_item_id = $1",
          [brahmaItem],
        ))!.status,
      ).toBe("open");

      // reduz brahma 3 -> 2 e remove coca (0)
      await clearLogs(s);
      const reduced = staffUpdateOrderItemsResultSchema.parse(
        await call(
          s,
          BALCAO_ID,
          "public.staff_update_order_items($1::uuid, $2::jsonb, 'Cliente desistiu da Coca e faltou 1 Brahma')",
          [
            o1.public_id,
            JSON.stringify([
              { order_item_id: brahmaItem, quantity: 2 },
              { order_item_id: cocaItem, quantity: 0 },
            ]),
          ],
        ),
      );
      const expectedTotal = prices["Brahma 600 ml"] * 2;
      expect(reduced).toEqual({
        ok: true,
        changed: true,
        public_id: o1.public_id,
        status: "delivered",
        total_cents: expectedTotal,
        cancelled: false,
      });

      await become(s, "postgres");
      expect(
        (await s.first<{ status: string }>(
          "select status::text from public.missing_item_reports where order_item_id = $1",
          [brahmaItem],
        ))!.status,
      ).toBe("resolved");
      const audit = await s.rows<{
        entity: string;
        before: Record<string, unknown>;
        after: Record<string, unknown>;
      }>("select entity, before, after from public.audit_log");
      expect(audit).toHaveLength(1);
      expect(audit[0].entity).toBe("order_adjustment");
      expect(audit[0].before.total_cents).toBe(
        prices["Brahma 600 ml"] * 3 + prices["Coca-Cola lata 350 ml"] * 2,
      );
      expect(audit[0].after).toMatchObject({
        total_cents: expectedTotal,
        reason: "Cliente desistiu da Coca e faltou 1 Brahma",
      });
      const msgsReduced = await readMessages(s);
      expect(
        msgsReduced.some(
          (m) => m.event === "order_changed" && m.payload.public_id === o1.public_id,
        ),
      ).toBe(true);

      // zerar o último item de pedido delivered -> cancela limpando delivered_at
      const zeroed = staffUpdateOrderItemsResultSchema.parse(
        await call(s, BALCAO_ID, "public.staff_update_order_items($1::uuid, $2::jsonb, $3)", [
          o1.public_id,
          JSON.stringify([{ order_item_id: brahmaItem, quantity: 0 }]),
          "m".repeat(80),
        ]),
      );
      expect(zeroed).toEqual({
        ok: true,
        changed: true,
        public_id: o1.public_id,
        status: "cancelled",
        total_cents: 0,
        cancelled: true,
      });
      await become(s, "postgres");
      const orderRow = await s.first<{
        status: string;
        delivered_at: string | null;
        cancelled_at: string | null;
        cancelled_by: string | null;
        cancel_reason: string | null;
      }>(
        "select status::text, delivered_at, cancelled_at, cancelled_by::text, cancel_reason from public.orders where public_id = $1",
        [o1.public_id],
      );
      expect(orderRow).toMatchObject({
        status: "cancelled",
        delivered_at: null,
        cancelled_by: "staff",
        cancel_reason: "m".repeat(80),
      });
      expect(orderRow!.cancelled_at).not.toBeNull();

      // pedido já cancelado -> estado_invalido
      expect(
        staffUpdateOrderItemsResultSchema.parse(
          await call(
            s,
            BALCAO_ID,
            "public.staff_update_order_items($1::uuid, $2::jsonb, 'Tentativa')",
            [o1.public_id, JSON.stringify([{ order_item_id: randomUUID(), quantity: 1 }])],
          ),
        ),
      ).toMatchObject({ ok: false, code: "estado_invalido" });

      // fora_do_prazo: pedido de comanda FECHADA e business_day diferente de hoje
      const oOld = await qrOrder(s, 14, randomUUID(), [{ product_id: brahmaId, quantity: 1 }]);
      await call(s, BALCAO_ID, "public.close_table_session($1::uuid, true)", [tableIds[14]]);
      await become(s, "postgres");
      const oldItem = (await s.first<{ id: string }>(
        "select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.public_id = $1",
        [oOld.public_id],
      ))!;
      await s.exec(
        `update public.orders set business_day = (business_day - interval '1 day')::date where public_id = '${oOld.public_id}'`,
      );
      expect(
        staffUpdateOrderItemsResultSchema.parse(
          await call(
            s,
            BALCAO_ID,
            "public.staff_update_order_items($1::uuid, $2::jsonb, 'Ontem')",
            [oOld.public_id, JSON.stringify([{ order_item_id: oldItem.id, quantity: 0 }])],
          ),
        ),
      ).toEqual({ ok: false, code: "fora_do_prazo" });

      // outro restaurante nunca vê pedido do Vieiras (nao_encontrado), e staff nunca edita pedido do outro
      expect(
        await call(
          s,
          OUTRO_FUNC_ID,
          "public.staff_update_order_items($1::uuid, $2::jsonb, 'Hack')",
          [oOld.public_id, JSON.stringify([{ order_item_id: oldItem.id, quantity: 0 }])],
        ),
      ).toEqual({ ok: false, code: "nao_encontrado" });

      // pedido do outro restaurante funciona para ele mesmo (sanidade da fixture)
      const outroRes = staffPlaceOrderResultSchema.parse(
        await call(
          s,
          OUTRO_DONO_ID,
          "public.staff_place_order($1::uuid, $2::jsonb, null, $3::uuid)",
          [
            outroTableId,
            JSON.stringify([{ product_id: outroProductId, quantity: 1 }]),
            randomUUID(),
          ],
        ),
      );
      expect(outroRes.ok).toBe(true);
      expect(outroTableToken).toHaveLength(12);
    });
  });
});
