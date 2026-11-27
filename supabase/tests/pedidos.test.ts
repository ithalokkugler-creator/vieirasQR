import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Actor, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  createVieirasOrder,
  DONO_ID,
  OUTRO_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

/**
 * Funções do pedido do cliente (etapa 2, CP1): place_order, get_order_status,
 * cancel_order_by_client, create_service_call, get_table_by_token e get_menu.
 *
 * Quase tudo roda como "postgres" (dono das funções, que também prepara dados e altera o
 * restaurante dentro da mesma transação, desfeita no fim de cada teste). Para controlar o relógio
 * usa-se private.place_order_at(p_now, ...): é o mesmo código de public.place_order, que apenas
 * passa p_now nulo (relógio real). Os testes de permissão e alguns de ponta a ponta usam o
 * papel service_role e as funções públicas de verdade.
 *
 * PGlite tem uma conexão só, então a corrida entre dois pedidos simultâneos não é exercitada aqui:
 * o desenho (trava advisory por restaurante + contador com upsert + índices únicos) está nos
 * comentários das migrações, e o `db reset` com Docker prova que aplicam no Postgres real.
 */

type Res = {
  ok: boolean;
  code?: string;
  reason?: string;
  public_id?: string;
  daily_number?: number;
  total_cents?: number;
  table_number?: number;
  created_at?: string;
  replayed?: boolean;
  items?: { product_id: string; name: string; reason: string }[];
  next_open_at?: string | null;
  paused_until?: string;
  [key: string]: unknown;
};

let db: TestDb;
const postgres = { role: "postgres" } as const;
const anon = { role: "anon" } as const;
const server = { role: "service_role" } as const;
const dono = { role: "authenticated", userId: DONO_ID } as const;
const balcao = { role: "authenticated", userId: BALCAO_ID } as const;

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Quarta-feira, 18/11/2026, 20:00 em São Paulo (UTC-3, sem horário de verão)
const WED_20H = "2026-11-18T20:00:00-03:00";

const tokens: Record<number, string> = {};
const productId: Record<string, string> = {};
const price: Record<string, number> = {};
let outroToken: string;
let outroProduct: string;

const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";
const HEINEKEN = "Heineken long neck";
const CHOPE = "Chope 300 ml";

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);

  // O seed deixa require_live_panel = true (a regra do painel vivo continua valendo). Quase todos os
  // testes abaixo exercitam OUTRAS regras de place_order com relógios simulados (p_now), então esta
  // suíte desliga a exigência nos dois restaurantes; os testes da regra do painel (seção "painel
  // vivo") ligam de volta e conferem o comportamento exato. Os testes de integração e e2e, com
  // relógio real, NÃO desligam: gravam um batimento recente.
  await db.admin.exec(`
    update public.restaurants set require_live_panel = false;
    delete from public.audit_log; -- a preparação acima não conta como histórico
  `);

  const tables = await db.admin.rows<{ number: number; qr_token: string }>(
    "select number, qr_token from public.tables where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const t of tables) tokens[t.number] = t.qr_token;

  const products = await db.admin.rows<{ id: string; name: string; price_cents: number }>(
    "select id, name, price_cents from public.products where restaurant_id = $1",
    [VIEIRAS_ID],
  );
  for (const p of products) {
    productId[p.name] = p.id;
    price[p.name] = p.price_cents;
  }

  outroToken = (await db.admin.first<{ qr_token: string }>(
    "select qr_token from public.tables where restaurant_id = $1",
    [OUTRO_ID],
  ))!.qr_token;
  outroProduct = (await db.admin.first<{ id: string }>(
    "select id from public.products where restaurant_id = $1",
    [OUTRO_ID],
  ))!.id;
}, 120_000);
afterAll(async () => {
  await db?.close();
});

// ------------------------------------------------------------------------------------------
// Ajudantes
// ------------------------------------------------------------------------------------------
const item = (name: string, quantity = 1) => ({ product_id: productId[name], quantity });

type PlaceArgs = {
  token?: string;
  client?: string;
  key?: string;
  items?: unknown;
  note?: string | null;
  at?: string | null;
};

/** Chama o núcleo (private.place_order_at) com relógio controlado. Cada chamada é de um aparelho novo, a menos que informado. */
async function place(s: Session, a: PlaceArgs = {}): Promise<Res> {
  const row = await s.first<{ r: Res }>(
    "select private.place_order_at($1::timestamptz, $2, $3::uuid, $4::uuid, $5::jsonb, $6) as r",
    [
      a.at ?? null,
      a.token === undefined ? tokens[1] : a.token,
      a.client ?? randomUUID(),
      a.key ?? randomUUID(),
      JSON.stringify(a.items === undefined ? [item(BRAHMA)] : a.items),
      a.note ?? null,
    ],
  );
  return row!.r;
}

/** Chama a função pública (relógio real), como o servidor do site faz. */
async function placePublic(s: Session, a: PlaceArgs = {}): Promise<Res> {
  const row = await s.first<{ r: Res }>(
    "select public.place_order($1, $2::uuid, $3::uuid, $4::jsonb, $5) as r",
    [
      a.token === undefined ? tokens[1] : a.token,
      a.client ?? randomUUID(),
      a.key ?? randomUUID(),
      JSON.stringify(a.items === undefined ? [item(BRAHMA)] : a.items),
      a.note ?? null,
    ],
  );
  return row!.r;
}

const count = async (s: Session, sql: string, params?: unknown[]) =>
  Number((await s.first<{ n: number }>(sql, params))!.n);

const ordersCount = (s: Session) =>
  count(s, "select count(*) n from public.orders where restaurant_id = $1", [VIEIRAS_ID]);
const sessionsCount = (s: Session) =>
  count(s, "select count(*) n from public.table_sessions where restaurant_id = $1", [VIEIRAS_ID]);

const setRestaurant = (s: Session, assignments: string) =>
  s.exec(`update public.restaurants set ${assignments} where id = '${VIEIRAS_ID}'`);

/** Falha de negócio esperada, sem nada gravado (pedidos, comandas e itens do Vieiras ficam como estavam). */
async function expectRejected(
  s: Session,
  run: () => Promise<Res>,
  expected: Partial<Res>,
): Promise<Res> {
  const before = [
    await ordersCount(s),
    await sessionsCount(s),
    await count(s, "select count(*) n from public.order_items where restaurant_id = $1", [
      VIEIRAS_ID,
    ]),
    await count(s, "select count(*) n from private.order_counters"),
  ];
  const result = await run();
  expect(result).toMatchObject({ ok: false, ...expected });
  const after = [
    await ordersCount(s),
    await sessionsCount(s),
    await count(s, "select count(*) n from public.order_items where restaurant_id = $1", [
      VIEIRAS_ID,
    ]),
    await count(s, "select count(*) n from private.order_counters"),
  ];
  expect(after, "uma recusa não grava nada (pedido, comanda, item, contador)").toEqual(before);
  return result;
}

// ------------------------------------------------------------------------------------------
describe("place_order: pedido feliz", () => {
  it("grava pedido e itens com nome e preço do banco, total, número do dia e comanda (função pública, relógio real)", async () => {
    await db.as(server, async (s) => {
      const client = randomUUID();
      const r = await placePublic(s, {
        client,
        items: [item(BRAHMA, 2), item(COCA, 1)],
        note: "  sem gelo  ",
      });

      expect(r.ok).toBe(true);
      expect(r.replayed).toBe(false);
      expect(r.public_id).toMatch(UUID_PATTERN);
      expect(r.daily_number).toBe(1);
      expect(r.table_number).toBe(1);
      expect(r.total_cents).toBe(2 * price[BRAHMA] + price[COCA]);

      const order = (await s.first<{
        status: string;
        source: string;
        client_id: string;
        note: string;
        total_cents: number;
        session_id: string;
        business_day: string;
        handled_by: string | null;
      }>(
        `select status::text, source::text, client_id, note, total_cents, session_id,
                business_day::text, handled_by
         from public.orders where public_id = $1`,
        [r.public_id],
      ))!;
      expect(order).toMatchObject({
        status: "pending",
        source: "qr",
        client_id: client,
        note: "sem gelo",
        total_cents: r.total_cents,
        handled_by: null,
      });
      const expectedDay = (await s.first<{ d: string }>(
        `select ((created_at at time zone 'America/Sao_Paulo') - interval '5 hours')::date::text as d
         from public.orders where public_id = $1`,
        [r.public_id],
      ))!.d;
      expect(order.business_day).toBe(expectedDay);

      const items = await s.rows<{
        product_name: string;
        unit_price_cents: number;
        quantity: number;
      }>(
        `select i.product_name, i.unit_price_cents, i.quantity
         from public.order_items i join public.orders o on o.id = i.order_id
         where o.public_id = $1 order by i.product_name`,
        [r.public_id],
      );
      expect(items).toEqual([
        { product_name: BRAHMA, unit_price_cents: price[BRAHMA], quantity: 2 },
        { product_name: COCA, unit_price_cents: price[COCA], quantity: 1 },
      ]);

      const sessions = await s.rows<{ id: string; table_number: number; closed_at: string | null }>(
        `select s.id, t.number as table_number, s.closed_at
         from public.table_sessions s join public.tables t on t.id = s.table_id
         where s.restaurant_id = $1`,
        [VIEIRAS_ID],
      );
      expect(sessions).toHaveLength(1);
      expect(sessions[0]).toMatchObject({ table_number: 1, closed_at: null });
      expect(sessions[0].id).toBe(order.session_id);
    });
  });

  it("o segundo pedido da mesa reaproveita a comanda aberta e recebe o número seguinte", async () => {
    await db.as(postgres, async (s) => {
      const first = await place(s, { at: WED_20H });
      const second = await place(s, { at: "2026-11-18T20:01:00-03:00", items: [item(CHOPE, 3)] });
      expect([first.daily_number, second.daily_number]).toEqual([1, 2]);

      const rows = await s.rows<{ session_id: string }>(
        "select distinct session_id from public.orders where restaurant_id = $1",
        [VIEIRAS_ID],
      );
      expect(rows).toHaveLength(1);
      expect(await sessionsCount(s)).toBe(1);
      expect(second.total_cents).toBe(3 * price[CHOPE]);
    });
  });

  it("outra mesa abre a própria comanda; mesa com comanda fechada abre uma nova", async () => {
    await db.as(postgres, async (s) => {
      await place(s, { at: WED_20H });
      await place(s, { at: WED_20H, token: tokens[2] });
      expect(await sessionsCount(s)).toBe(2);

      await s.exec(
        `update public.table_sessions set closed_at = '2026-11-18T20:30:00-03:00'
         where table_id = (select id from public.tables where qr_token = '${tokens[1]}')`,
      );
      const again = await place(s, { at: "2026-11-18T21:00:00-03:00" });
      expect(again.ok).toBe(true);
      expect(await sessionsCount(s)).toBe(3);
      expect(
        await count(
          s,
          `select count(*) n from public.table_sessions where closed_at is null and table_id =
             (select id from public.tables where qr_token = $1)`,
          [tokens[1]],
        ),
      ).toBe(1);
    });
  });

  it("ignora campos extras nos itens: preço nunca vem do celular", async () => {
    await db.as(postgres, async (s) => {
      const r = await place(s, {
        items: [
          { product_id: productId[BRAHMA], quantity: 2, price_cents: 1, unit_price_cents: 1 },
        ],
      });
      expect(r.total_cents).toBe(2 * price[BRAHMA]);
    });
  });

  it("aceita quantidade 1 e 20, e 15 bebidas diferentes", async () => {
    await db.as(postgres, async (s) => {
      expect((await place(s, { items: [item(BRAHMA, 1)] })).ok).toBe(true);
      expect((await place(s, { items: [item(BRAHMA, 20)] })).total_cents).toBe(20 * price[BRAHMA]);
      const fifteen = Object.keys(productId)
        .slice(0, 15)
        .map((n) => item(n));
      expect(fifteen).toHaveLength(15);
      const r = await place(s, { items: fifteen });
      expect(r.ok).toBe(true);
      expect(
        await count(
          s,
          "select count(*) n from public.order_items i join public.orders o on o.id = i.order_id where o.public_id = $1",
          [r.public_id],
        ),
      ).toBe(15);
    });
  });

  it("o pedido não muda quando o preço ou o nome da bebida mudam depois", async () => {
    await db.as(postgres, async (s) => {
      const r = await place(s, { items: [item(BRAHMA, 2)] });
      await s.exec(
        `update public.products set price_cents = 9999, name = 'Brahma Duplo Malte' where id = '${productId[BRAHMA]}'`,
      );
      const order = (await s.first<{ total_cents: number }>(
        "select total_cents from public.orders where public_id = $1",
        [r.public_id],
      ))!;
      expect(order.total_cents).toBe(2 * price[BRAHMA]);
      const line = (await s.first<{ product_name: string; unit_price_cents: number }>(
        `select i.product_name, i.unit_price_cents from public.order_items i
         join public.orders o on o.id = i.order_id where o.public_id = $1`,
        [r.public_id],
      ))!;
      expect(line).toEqual({ product_name: BRAHMA, unit_price_cents: price[BRAHMA] });

      const status = (await s.first<{ r: { items: { name: string }[]; total_cents: number } }>(
        "select public.get_order_status($1) as r",
        [r.public_id],
      ))!.r;
      expect(status.items[0].name).toBe(BRAHMA);
      expect(status.total_cents).toBe(2 * price[BRAHMA]);

      // e um pedido novo já usa o preço novo
      const novo = await place(s, { items: [{ product_id: productId[BRAHMA], quantity: 1 }] });
      expect(novo.total_cents).toBe(9999);
    });
  });

  it("uma recusa não consome número do dia, e um pedido desfeito (transação revertida) também não deixa buraco", async () => {
    await db.as(postgres, async (s) => {
      await place(s, { at: WED_20H });
      await expectRejected(s, () => place(s, { at: WED_20H, items: [] }), {
        code: "pedido_invalido",
      });
      expect((await place(s, { at: WED_20H })).daily_number).toBe(2);
    });
    // a transação acima foi desfeita: o contador também (volta a 1)
    await db.as(postgres, async (s) => {
      expect((await place(s, { at: WED_20H })).daily_number).toBe(1);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("place_order: idempotência", () => {
  it("a mesma chave devolve o mesmo pedido, sem duplicar pedido nem itens", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const key = randomUUID();
      const first = await place(s, { client, key, items: [item(BRAHMA, 2), item(COCA)] });
      const itemsBefore = await count(s, "select count(*) n from public.order_items");

      const again = await place(s, { client, key, items: [item(BRAHMA, 2), item(COCA)] });
      expect(again).toEqual({ ...first, replayed: true });
      expect(first.replayed).toBe(false);

      expect(await ordersCount(s)).toBe(1);
      expect(await count(s, "select count(*) n from public.order_items")).toBe(itemsBefore);
      // não gastou número do dia
      expect((await place(s, {})).daily_number).toBe(2);
    });
  });

  it("repetição devolve o pedido original mesmo que o conteúdo enviado agora seja outro", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const key = randomUUID();
      const first = await place(s, { client, key, items: [item(BRAHMA, 2)] });
      const again = await place(s, { client, key, items: [item(CHOPE, 5)], note: "outra" });
      expect(again.public_id).toBe(first.public_id);
      expect(again.total_cents).toBe(first.total_cents);
    });
  });

  it("a repetição passa mesmo se, entretanto, o restaurante fechou ou a mesa foi bloqueada", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const key = randomUUID();
      const first = await place(s, { client, key });
      await setRestaurant(s, "ordering_enabled = false");
      await s.exec(
        `update public.tables set ordering_blocked = true where qr_token = '${tokens[1]}'`,
      );
      const again = await place(s, { client, key });
      expect(again).toEqual({ ...first, replayed: true });
    });
  });

  it("chave reutilizada por outro aparelho é recusada e não revela o pedido alheio", async () => {
    await db.as(postgres, async (s) => {
      const key = randomUUID();
      await place(s, { client: randomUUID(), key });
      const r = await expectRejected(s, () => place(s, { client: randomUUID(), key }), {
        code: "pedido_invalido",
        reason: "chave_reutilizada",
      });
      expect(r.public_id).toBeUndefined();
    });
  });

  it("chaves diferentes criam pedidos diferentes", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const a = await place(s, { client });
      const b = await place(s, { client });
      expect(a.public_id).not.toBe(b.public_id);
      expect(await ordersCount(s)).toBe(2);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("place_order: mesa", () => {
  it("token inexistente, malformado ou nulo: mesa_invalida", async () => {
    await db.as(postgres, async (s) => {
      for (const token of [
        "AAAAAAAAAAAA", // formato válido, não existe
        "abc", // curto demais
        "AAAAAAAAAAAAA", // longo demais
        "OOOOOOOOOOOO", // letras que o alfabeto não usa
        "AAAAAAAAAAA1", // dígito 1 não existe no alfabeto
        "'; drop table orders; --",
        "",
      ]) {
        await expectRejected(s, () => place(s, { token }), {
          code: "mesa_invalida",
          reason: "nao_encontrada",
        });
      }
      const row = await s.first<{ r: Res }>(
        "select private.place_order_at(null, null, $1::uuid, $2::uuid, '[]'::jsonb, null) as r",
        [randomUUID(), randomUUID()],
      );
      expect(row!.r).toMatchObject({
        ok: false,
        code: "pedido_invalido",
        reason: "parametros_ausentes",
      });
    });
  });

  it("mesa desativada: mesa_invalida/inativa", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(`update public.tables set active = false where qr_token = '${tokens[3]}'`);
      await expectRejected(s, () => place(s, { token: tokens[3] }), {
        code: "mesa_invalida",
        reason: "inativa",
      });
      expect((await place(s, { token: tokens[4] })).ok).toBe(true); // as outras seguem
    });
  });

  it("mesa bloqueada para pedidos: mesa_invalida/bloqueada", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `update public.tables set ordering_blocked = true where qr_token = '${tokens[3]}'`,
      );
      await expectRejected(s, () => place(s, { token: tokens[3] }), {
        code: "mesa_invalida",
        reason: "bloqueada",
      });
    });
  });

  it("o QR trocado ('Gerar novo') invalida o token antigo", async () => {
    await db.as(postgres, async (s) => {
      const old = tokens[5];
      await s.exec(
        `update public.tables set qr_token = private.generate_qr_token() where qr_token = '${old}'`,
      );
      await expectRejected(s, () => place(s, { token: old }), { code: "mesa_invalida" });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("place_order: o restaurante aceita pedidos agora?", () => {
  it("desligado (ordering_enabled = false)", async () => {
    await db.as(postgres, async (s) => {
      await setRestaurant(s, "ordering_enabled = false");
      await expectRejected(s, () => place(s), { code: "pedidos_fechados", reason: "desligado" });
    });
  });

  it("pausado: só enquanto ordering_paused_until estiver no futuro", async () => {
    await db.as(postgres, async (s) => {
      await setRestaurant(s, "ordering_paused_until = '2026-11-18T20:30:00-03:00'");
      const r = await expectRejected(s, () => place(s, { at: WED_20H }), {
        code: "pedidos_fechados",
        reason: "pausado",
      });
      expect(new Date(r.paused_until!).getTime()).toBe(Date.parse("2026-11-18T20:30:00-03:00"));

      // exatamente na hora do fim da pausa e depois: aceita
      expect((await place(s, { at: "2026-11-18T20:30:00-03:00" })).ok).toBe(true);
      expect((await place(s, { at: "2026-11-18T20:31:00-03:00" })).ok).toBe(true);
    });
  });

  it("desligado vence pausado, que vence fora do horário, que vence painel offline", async () => {
    await db.as(postgres, async (s) => {
      await setRestaurant(
        s,
        `ordering_enabled = false, ordering_paused_until = '2027-01-01T00:00:00Z',
         opening_hours = '{"mon": []}', require_live_panel = true`,
      );
      expect(await place(s, { at: WED_20H })).toMatchObject({ reason: "desligado" });
      await setRestaurant(s, "ordering_enabled = true");
      expect(await place(s, { at: WED_20H })).toMatchObject({ reason: "pausado" });
      await setRestaurant(s, "ordering_paused_until = null");
      expect(await place(s, { at: WED_20H })).toMatchObject({ reason: "fora_do_horario" });
      await setRestaurant(s, "opening_hours = null");
      expect(await place(s, { at: WED_20H })).toMatchObject({ reason: "painel_offline" });
      await setRestaurant(s, `panel_last_seen_at = '2026-11-18T19:59:30-03:00'`);
      expect((await place(s, { at: WED_20H })).ok).toBe(true);
    });
  });

  describe("horário de funcionamento", () => {
    // quarta 18:00 até quinta 02:00 (passa da meia-noite); sexta duas faixas
    const HOURS = JSON.stringify({
      wed: [{ open: "18:00", close: "02:00" }],
      fri: [
        { open: "12:00", close: "15:00" },
        { open: "18:00", close: "03:00" },
      ],
    });

    const statusAt = async (s: Session, at: string) => (await place(s, { at })).reason ?? "ok";

    it("faixa que passa da meia-noite vale até o fim, no dia seguinte, mesmo sem faixa nesse dia", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, `opening_hours = '${HOURS}'`);
        expect(await statusAt(s, "2026-11-18T17:59:59-03:00")).toBe("fora_do_horario"); // qua, antes
        expect(await statusAt(s, "2026-11-18T18:00:00-03:00")).toBe("ok"); // abertura é inclusiva
        expect(await statusAt(s, "2026-11-18T23:59:00-03:00")).toBe("ok");
        expect(await statusAt(s, "2026-11-19T00:30:00-03:00")).toBe("ok"); // qui, de madrugada
        expect(await statusAt(s, "2026-11-19T01:59:59-03:00")).toBe("ok");
        expect(await statusAt(s, "2026-11-19T02:00:00-03:00")).toBe("fora_do_horario"); // fechamento é exclusivo
        expect(await statusAt(s, "2026-11-19T20:00:00-03:00")).toBe("fora_do_horario"); // qui sem faixa
        expect(await statusAt(s, "2026-11-17T20:00:00-03:00")).toBe("fora_do_horario"); // ter sem faixa
      });
    });

    it("vários turnos no mesmo dia, cada um com o seu fim", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, `opening_hours = '${HOURS}'`);
        expect(await statusAt(s, "2026-11-20T11:59:00-03:00")).toBe("fora_do_horario"); // sex
        expect(await statusAt(s, "2026-11-20T14:59:00-03:00")).toBe("ok");
        expect(await statusAt(s, "2026-11-20T15:00:00-03:00")).toBe("fora_do_horario");
        expect(await statusAt(s, "2026-11-20T16:00:00-03:00")).toBe("fora_do_horario");
        expect(await statusAt(s, "2026-11-20T18:00:00-03:00")).toBe("ok");
        expect(await statusAt(s, "2026-11-21T02:59:00-03:00")).toBe("ok"); // sáb de madrugada
        expect(await statusAt(s, "2026-11-21T03:00:00-03:00")).toBe("fora_do_horario");
      });
    });

    it("usa o fuso do restaurante, não o do servidor", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, `opening_hours = '${HOURS}'`);
        // 21:00 UTC de quarta = 18:00 em São Paulo
        expect(await statusAt(s, "2026-11-18T21:00:00Z")).toBe("ok");
        expect(await statusAt(s, "2026-11-18T20:59:00Z")).toBe("fora_do_horario");
        // com outro fuso no restaurante, a mesma hora cai em outro lugar
        await setRestaurant(s, "timezone = 'Asia/Tokyo'");
        expect(await statusAt(s, "2026-11-18T21:00:00Z")).toBe("fora_do_horario"); // 06:00 de quinta no Japão
      });
    });

    it("informa a próxima abertura (next_open_at) quando está fora do horário", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, `opening_hours = '${HOURS}'`);
        const before = await place(s, { at: "2026-11-18T17:00:00-03:00" });
        expect(before.timezone).toBe("America/Sao_Paulo");
        expect(new Date(before.next_open_at!).getTime()).toBe(
          Date.parse("2026-11-18T18:00:00-03:00"),
        );
        // quinta 03:00: a próxima é a sexta 12:00
        const after = await place(s, { at: "2026-11-19T03:00:00-03:00" });
        expect(new Date(after.next_open_at!).getTime()).toBe(
          Date.parse("2026-11-20T12:00:00-03:00"),
        );
        // sexta 15:30: a próxima é sexta 18:00
        const gap = await place(s, { at: "2026-11-20T15:30:00-03:00" });
        expect(new Date(gap.next_open_at!).getTime()).toBe(Date.parse("2026-11-20T18:00:00-03:00"));
      });
    });

    it("nulo e {} significam sempre aberto; todos os dias vazios, sempre fechado", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, "opening_hours = null");
        expect(await statusAt(s, "2026-11-19T04:00:00-03:00")).toBe("ok");
        await setRestaurant(s, "opening_hours = '{}'");
        expect(await statusAt(s, "2026-11-19T04:00:00-03:00")).toBe("ok");
        await setRestaurant(
          s,
          `opening_hours = '{"mon":[],"tue":[],"wed":[],"thu":[],"fri":[],"sat":[],"sun":[]}'`,
        );
        const closed = await place(s, { at: WED_20H });
        expect(closed).toMatchObject({ code: "pedidos_fechados", reason: "fora_do_horario" });
        expect(closed.next_open_at).toBeNull();
      });
    });
  });

  describe("painel vivo (require_live_panel)", () => {
    it("liga: sem batimento recente, recusa; com batimento de até 2 min, aceita", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, "require_live_panel = true, panel_last_seen_at = null");
        await expectRejected(s, () => place(s, { at: WED_20H }), {
          code: "pedidos_fechados",
          reason: "painel_offline",
        });

        await setRestaurant(s, "panel_last_seen_at = '2026-11-18T19:59:00-03:00'"); // 60 s antes
        expect((await place(s, { at: WED_20H })).ok).toBe(true);

        await setRestaurant(s, "panel_last_seen_at = '2026-11-18T19:58:00-03:00'"); // exatamente 2 min
        expect((await place(s, { at: WED_20H })).ok).toBe(true);

        await setRestaurant(s, "panel_last_seen_at = '2026-11-18T19:57:59-03:00'"); // 2 min e 1 s
        expect(await place(s, { at: WED_20H })).toMatchObject({ reason: "painel_offline" });
      });
    });

    it("desligado (como no seed): o painel não precisa existir", async () => {
      await db.as(postgres, async (s) => {
        await setRestaurant(s, "require_live_panel = false, panel_last_seen_at = null");
        expect((await place(s, { at: WED_20H })).ok).toBe(true);
      });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("place_order: limites contra abuso", () => {
  it("até 3 pedidos pendentes por aparelho; o quarto é recusado, outro aparelho passa", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      for (let i = 0; i < 3; i++) {
        expect((await place(s, { client, at: `2026-11-18T20:0${i}:00-03:00` })).ok).toBe(true);
      }
      await expectRejected(s, () => place(s, { client, at: "2026-11-18T20:05:00-03:00" }), {
        code: "muitos_pedidos",
        reason: "aparelho",
      });
      // vale também em outra mesa: o limite é do aparelho
      await expectRejected(
        s,
        () => place(s, { client, token: tokens[2], at: "2026-11-18T20:05:00-03:00" }),
        { code: "muitos_pedidos", reason: "aparelho" },
      );
      expect((await place(s, { at: "2026-11-18T20:05:00-03:00" })).ok).toBe(true);
    });
  });

  it("pedido que sai da fila (cancelado, em preparo) libera vaga do aparelho", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const orders: Res[] = [];
      for (let i = 0; i < 3; i++) {
        orders.push(await place(s, { client, at: `2026-11-18T20:0${i}:00-03:00` }));
      }
      expect(await place(s, { client, at: "2026-11-18T20:05:00-03:00" })).toMatchObject({
        reason: "aparelho",
      });

      const cancel = (await s.first<{ r: Res }>(
        "select public.cancel_order_by_client($1, $2) as r",
        [orders[0].public_id, client],
      ))!.r;
      expect(cancel.ok).toBe(true);
      expect((await place(s, { client, at: "2026-11-18T20:05:00-03:00" })).ok).toBe(true);

      // agora há 3 pendentes de novo; um que o balcão começou a preparar libera outra vaga
      expect(await place(s, { client, at: "2026-11-18T20:06:00-03:00" })).toMatchObject({
        reason: "aparelho",
      });
      await s.exec(
        `update public.orders set status = 'preparing', accepted_at = now() where public_id = '${orders[1].public_id}'`,
      );
      expect((await place(s, { client, at: "2026-11-18T20:06:00-03:00" })).ok).toBe(true);
    });
  });

  it("até 6 pedidos por mesa a cada 10 minutos (janela deslizante); outras mesas não são afetadas", async () => {
    await db.as(postgres, async (s) => {
      const t0 = Date.parse(WED_20H);
      const at = (ms: number) => new Date(t0 + ms).toISOString();
      for (let i = 0; i < 6; i++) {
        expect((await place(s, { at: at(i * 1000) })).ok).toBe(true); // 6 aparelhos diferentes
      }
      await expectRejected(s, () => place(s, { at: at(9 * 60_000) }), {
        code: "muitos_pedidos",
        reason: "mesa",
      });
      expect((await place(s, { token: tokens[2], at: at(9 * 60_000) })).ok).toBe(true);

      // 10 min e 1 s depois do primeiro, só 5 ainda contam: passa
      expect((await place(s, { at: at(10 * 60_000 + 1000) })).ok).toBe(true);
    });
  });

  it("pedido cancelado conta na janela da mesa; pedido lançado pelo balcão (source staff) não", async () => {
    await db.as(postgres, async (s) => {
      const t0 = Date.parse(WED_20H);
      const at = (ms: number) => new Date(t0 + ms).toISOString();
      for (let i = 0; i < 6; i++) await place(s, { at: at(i * 1000) });
      await s.exec(
        `update public.orders set status = 'cancelled', cancelled_at = now(), cancelled_by = 'client'`,
      );
      expect(await place(s, { at: at(60_000) })).toMatchObject({ reason: "mesa" });

      await s.exec(`update public.orders set source = 'staff'`);
      expect((await place(s, { at: at(60_000) })).ok).toBe(true);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("place_order: bebidas e observação", () => {
  it("bebida esgotada: esgotado, com id e nome, e nada é gravado (nem comanda)", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `update public.products set is_available = false where name in ('${HEINEKEN}', '${CHOPE}')`,
      );
      const r = await expectRejected(
        s,
        () => place(s, { items: [item(BRAHMA), item(CHOPE), item(HEINEKEN)] }),
        { code: "esgotado" },
      );
      expect(r.items).toEqual([
        { product_id: productId[CHOPE], name: CHOPE, reason: "esgotado" },
        { product_id: productId[HEINEKEN], name: HEINEKEN, reason: "esgotado" },
      ]);
      expect(await sessionsCount(s)).toBe(0);
    });
  });

  it("bebida arquivada ou em categoria desativada: esgotado com motivo 'removida'", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(`update public.products set archived_at = now() where name = '${HEINEKEN}'`);
      const r = await place(s, { items: [item(HEINEKEN)] });
      expect(r).toMatchObject({ ok: false, code: "esgotado" });
      expect(r.items).toEqual([
        { product_id: productId[HEINEKEN], name: HEINEKEN, reason: "removida" },
      ]);

      await s.exec(
        `update public.categories set active = false where id = (select category_id from public.products where name = '${COCA}')`,
      );
      const r2 = await place(s, { items: [item(COCA)] });
      expect(r2).toMatchObject({ code: "esgotado" });
      expect(r2.items![0]).toMatchObject({ name: COCA, reason: "removida" });
    });
  });

  it("bebida de outro restaurante ou id inexistente: pedido_invalido/bebida_inexistente (sem vazar nome)", async () => {
    await db.as(postgres, async (s) => {
      for (const id of [outroProduct, randomUUID()]) {
        const r = await expectRejected(
          s,
          () => place(s, { items: [item(BRAHMA), { product_id: id, quantity: 1 }] }),
          { code: "pedido_invalido", reason: "bebida_inexistente" },
        );
        expect(JSON.stringify(r)).not.toContain("Outro Bar");
      }
      // e o inverso: o cardápio do Vieiras não passa no token do Outro Bar
      await expectRejected(s, () => place(s, { token: outroToken, items: [item(BRAHMA)] }), {
        code: "pedido_invalido",
        reason: "bebida_inexistente",
      });
    });
  });

  it("quantidade fora de 1 a 20, fracionária ou que não é número: quantidade_invalida", async () => {
    await db.as(postgres, async (s) => {
      for (const quantity of [0, 21, -1, 1.5, 100000, "2", null, true]) {
        await expectRejected(
          s,
          () => place(s, { items: [{ product_id: productId[BRAHMA], quantity }] }),
          { code: "pedido_invalido", reason: "quantidade_invalida" },
        );
      }
      await expectRejected(s, () => place(s, { items: [{ product_id: productId[BRAHMA] }] }), {
        reason: "quantidade_invalida",
      });
    });
  });

  it("mais de 15 bebidas diferentes: muitas_bebidas (16 recusa, 15 passa)", async () => {
    await db.as(postgres, async (s) => {
      const sixteen = Object.keys(productId)
        .slice(0, 16)
        .map((n) => item(n));
      expect(sixteen).toHaveLength(16);
      await expectRejected(s, () => place(s, { items: sixteen }), {
        code: "pedido_invalido",
        reason: "muitas_bebidas",
      });
    });
  });

  it("lista vazia, ausente ou que não é lista: pedido_invalido", async () => {
    await db.as(postgres, async (s) => {
      await expectRejected(s, () => place(s, { items: [] }), { reason: "lista_vazia" });
      for (const items of [{}, "abc", 5, null, { product_id: productId[BRAHMA], quantity: 1 }]) {
        await expectRejected(s, () => place(s, { items }), { reason: "itens_formato" });
      }
      const row = await s.first<{ r: Res }>(
        "select private.place_order_at(null, $1, $2::uuid, $3::uuid, null, null) as r",
        [tokens[1], randomUUID(), randomUUID()],
      );
      expect(row!.r).toMatchObject({ ok: false, reason: "itens_formato" });
    });
  });

  it("item mal formado ou bebida repetida: pedido_invalido", async () => {
    await db.as(postgres, async (s) => {
      await expectRejected(s, () => place(s, { items: ["x"] }), { reason: "itens_formato" });
      await expectRejected(s, () => place(s, { items: [null] }), { reason: "itens_formato" });
      await expectRejected(s, () => place(s, { items: [{ quantity: 1 }] }), {
        reason: "bebida_invalida",
      });
      await expectRejected(s, () => place(s, { items: [{ product_id: 7, quantity: 1 }] }), {
        reason: "bebida_invalida",
      });
      await expectRejected(
        s,
        () => place(s, { items: [{ product_id: "não-é-uuid", quantity: 1 }] }),
        { reason: "bebida_invalida" },
      );
      await expectRejected(s, () => place(s, { items: [item(BRAHMA, 1), item(BRAHMA, 2)] }), {
        reason: "itens_repetidos",
      });
    });
  });

  it("observação: até 140 caracteres, sem espaços nas pontas, vazia vira nula", async () => {
    await db.as(postgres, async (s) => {
      let clock = Date.parse(WED_20H);
      const later = () => new Date((clock += 11 * 60_000)).toISOString(); // fora da janela de 10 min da mesa
      const noteOf = async (r: Res) =>
        (await s.first<{ note: string | null }>(
          "select note from public.orders where public_id = $1",
          [r.public_id],
        ))!.note;

      expect(await noteOf(await place(s, { at: later(), note: "a".repeat(140) }))).toBe(
        "a".repeat(140),
      );
      expect(await noteOf(await place(s, { at: later(), note: "ã".repeat(140) }))).toBe(
        "ã".repeat(140),
      ); // conta caracteres, não bytes
      expect(await noteOf(await place(s, { at: later(), note: "  sem gelo \n" }))).toBe("sem gelo");
      expect(await noteOf(await place(s, { at: later(), note: "   \t\n " }))).toBeNull();
      expect(await noteOf(await place(s, { at: later(), note: "" }))).toBeNull();
      expect(await noteOf(await place(s, { at: later(), note: null }))).toBeNull();

      await expectRejected(s, () => place(s, { at: later(), note: "a".repeat(141) }), {
        code: "pedido_invalido",
        reason: "observacao_longa",
      });
      await expectRejected(s, () => place(s, { at: later(), note: "ã".repeat(141) }), {
        reason: "observacao_longa",
      });
      // espaços das pontas não contam para o limite
      expect((await place(s, { at: later(), note: `  ${"a".repeat(140)}  ` })).ok).toBe(true);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("número do dia e dia de operação (virada às 05:00)", () => {
  it("reinicia no dia de operação seguinte e nunca repete dentro do dia", async () => {
    await db.as(postgres, async (s) => {
      const placeAt = async (at: string, token = tokens[1]) =>
        (await place(s, { at, token })).daily_number;

      // dia de operação 17/11: de 17/11 05:00 até 18/11 04:59:59
      expect(await placeAt("2026-11-17T20:00:00-03:00")).toBe(1);
      expect(await placeAt("2026-11-18T00:30:00-03:00", tokens[2])).toBe(2); // depois da meia-noite, ainda o dia 17
      expect(await placeAt("2026-11-18T04:59:59-03:00", tokens[3])).toBe(3);
      // 05:00 em ponto: novo dia de operação (18/11)
      expect(await placeAt("2026-11-18T05:00:00-03:00", tokens[4])).toBe(1);
      expect(await placeAt("2026-11-18T21:00:00-03:00", tokens[5])).toBe(2);
      // e de novo no dia seguinte
      expect(await placeAt("2026-11-19T05:00:00-03:00", tokens[6])).toBe(1);

      const rows = await s.rows<{ business_day: string; daily_number: number }>(
        `select business_day::text, daily_number from public.orders
         where restaurant_id = $1 order by business_day, daily_number`,
        [VIEIRAS_ID],
      );
      expect(rows).toEqual([
        { business_day: "2026-11-17", daily_number: 1 },
        { business_day: "2026-11-17", daily_number: 2 },
        { business_day: "2026-11-17", daily_number: 3 },
        { business_day: "2026-11-18", daily_number: 1 },
        { business_day: "2026-11-18", daily_number: 2 },
        { business_day: "2026-11-19", daily_number: 1 },
      ]);
    });
  });

  it("a numeração é por restaurante", async () => {
    await db.as(postgres, async (s) => {
      const vieiras = await place(s, { at: "2026-06-10T20:00:00-03:00" });
      const outro = await place(s, {
        at: "2026-06-10T20:00:00-03:00",
        token: outroToken,
        items: [{ product_id: outroProduct, quantity: 2 }],
      });
      expect(vieiras.daily_number).toBe(1);
      expect(outro).toMatchObject({
        ok: true,
        daily_number: 1,
        table_number: 1,
        total_cents: 2000,
      });
    });
  });

  it("respeita a virada configurada no restaurante", async () => {
    await db.as(postgres, async (s) => {
      await setRestaurant(s, "business_day_cutoff = '00:00'");
      expect((await place(s, { at: "2026-11-18T23:59:00-03:00" })).daily_number).toBe(1);
      expect(
        (await place(s, { at: "2026-11-19T00:00:00-03:00", token: tokens[2] })).daily_number,
      ).toBe(1);
      expect(
        (await place(s, { at: "2026-11-19T00:01:00-03:00", token: tokens[3] })).daily_number,
      ).toBe(2);
    });
  });

  it("segue em frente se alguém gravou pedido por fora do contador", async () => {
    await db.as(postgres, async (s) => {
      const first = await place(s, { at: WED_20H });
      await s.exec(
        `update public.orders set daily_number = 40 where public_id = '${first.public_id}'`,
      );
      expect((await place(s, { at: WED_20H })).daily_number).toBe(41);
    });
  });

  it("o banco garante: número do dia repetido no mesmo dia e restaurante é recusado", async () => {
    await db.as(postgres, async (s) => {
      await place(s, { at: WED_20H });
      const o = (await s.first<{ table_id: string; session_id: string; business_day: string }>(
        "select table_id, session_id, business_day::text from public.orders where restaurant_id = $1",
        [VIEIRAS_ID],
      ))!;
      const error = await s.fails(
        `insert into public.orders (restaurant_id, daily_number, table_id, session_id, idempotency_key, total_cents, created_at)
         values ('${VIEIRAS_ID}', 1, '${o.table_id}', '${o.session_id}', gen_random_uuid(), 0, '${WED_20H}')`,
      );
      expect(error.code).toBe(UNIQUE_VIOLATION);
      expect(error.message).toContain("orders_restaurant_day_number_key");
    });
  });

  it("business_day é sempre derivado de created_at, mesmo em gravação direta", async () => {
    await db.as(postgres, async (s) => {
      const { tableId, sessionId } = await createVieirasOrder(s, 7);
      await s.exec(
        `insert into public.orders (restaurant_id, daily_number, business_day, table_id, session_id, idempotency_key, total_cents, created_at)
         values ('${VIEIRAS_ID}', 9, '2000-01-01', '${tableId}', '${sessionId}', gen_random_uuid(), 0, '2026-11-18T04:00:00-03:00')`,
      );
      const row = await s.first<{ business_day: string }>(
        "select business_day::text from public.orders where daily_number = 9",
      );
      expect(row!.business_day).toBe("2026-11-17");
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("get_order_status", () => {
  const EXPECTED_KEYS = [
    "accepted_at",
    "cancel_reason",
    "cancelled_at",
    "cancelled_by",
    "created_at",
    "daily_number",
    "delivered_at",
    "items",
    "ok",
    "public_id",
    "server_time",
    "status",
    "table_number",
    "total_cents",
  ];

  type Status = Res & {
    status?: string;
    accepted_at?: string | null;
    delivered_at?: string | null;
    cancelled_at?: string | null;
    cancel_reason?: string | null;
    cancelled_by?: string | null;
    items?: { name: string; quantity: number }[];
    server_time?: string;
  };
  const statusOf = async (s: Session, publicId: string | undefined) =>
    (await s.first<{ r: Status }>("select public.get_order_status($1::uuid) as r", [
      publicId ?? null,
    ]))!.r;

  it("devolve o necessário para a tela de acompanhamento e nada além (sem client_id nem ids internos)", async () => {
    await db.as(server, async (s) => {
      const client = randomUUID();
      const key = randomUUID();
      const placed = await placePublic(s, {
        client,
        key,
        items: [item(CHOPE, 2), item(BRAHMA, 1)],
        note: "segredo da observação",
        token: tokens[12],
      });
      const r = await statusOf(s, placed.public_id);

      expect(Object.keys(r).sort()).toEqual(EXPECTED_KEYS);
      expect(r).toMatchObject({
        ok: true,
        public_id: placed.public_id,
        status: "pending",
        daily_number: 1,
        table_number: 12,
        total_cents: 2 * price[CHOPE] + price[BRAHMA],
        accepted_at: null,
        delivered_at: null,
        cancelled_at: null,
        cancel_reason: null,
        cancelled_by: null,
      });
      expect(r.items).toEqual([
        { name: BRAHMA, quantity: 1 },
        { name: CHOPE, quantity: 2 },
      ]);
      expect(r.items!.every((i) => Object.keys(i).sort().join() === "name,quantity")).toBe(true);
      expect(Math.abs(Date.parse(r.server_time!) - Date.now())).toBeLessThan(60_000);

      const text = JSON.stringify(r);
      expect(text).not.toContain(client);
      expect(text).not.toContain(key);
      expect(text).not.toContain("segredo da observação");
      for (const internal of [
        "client_id",
        "idempotency_key",
        "session_id",
        "restaurant_id",
        "table_id",
        "handled_by",
        "seen_at",
      ]) {
        expect(text).not.toContain(internal);
      }
      // nem o id interno do pedido
      const internalId = (await s.first<{ id: string }>(
        "select id from public.orders where public_id = $1",
        [placed.public_id],
      ))!.id;
      expect(text).not.toContain(internalId);
    });
  });

  it("acompanha os horários de cada passo e o motivo de cancelamento", async () => {
    await db.as(postgres, async (s) => {
      const placed = await place(s, { at: WED_20H });

      await s.exec(
        `update public.orders set status = 'preparing', accepted_at = '2026-11-18T20:03:00-03:00' where public_id = '${placed.public_id}'`,
      );
      const preparing = await statusOf(s, placed.public_id);
      expect(preparing.status).toBe("preparing");
      expect(Date.parse(preparing.accepted_at!)).toBe(Date.parse("2026-11-18T20:03:00-03:00"));

      await s.exec(
        `update public.orders set status = 'delivered', delivered_at = '2026-11-18T20:08:00-03:00' where public_id = '${placed.public_id}'`,
      );
      const delivered = await statusOf(s, placed.public_id);
      expect(delivered.status).toBe("delivered");
      expect(Date.parse(delivered.delivered_at!)).toBe(Date.parse("2026-11-18T20:08:00-03:00"));

      const other = await place(s, { at: WED_20H });
      await s.exec(
        `update public.orders set status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff',
                cancel_reason = 'Bebida acabou' where public_id = '${other.public_id}'`,
      );
      expect(await statusOf(s, other.public_id)).toMatchObject({
        status: "cancelled",
        cancel_reason: "Bebida acabou",
        cancelled_by: "staff",
      });
    });
  });

  it("id desconhecido ou nulo: nao_encontrado", async () => {
    await db.as(server, async (s) => {
      expect(await statusOf(s, randomUUID())).toEqual({ ok: false, code: "nao_encontrado" });
      expect(await statusOf(s, undefined)).toEqual({ ok: false, code: "nao_encontrado" });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("cancel_order_by_client", () => {
  const cancel = async (s: Session, publicId: string | undefined, client: string | null) =>
    (await s.first<{ r: Res }>("select public.cancel_order_by_client($1::uuid, $2::uuid) as r", [
      publicId ?? null,
      client,
    ]))!.r;
  const rowOf = (s: Session, publicId: string | undefined) =>
    s.first<{
      status: string;
      cancelled_at: string | null;
      cancelled_by: string | null;
      cancel_reason: string | null;
      handled_by: string | null;
    }>(
      `select status::text, cancelled_at, cancelled_by::text, cancel_reason, handled_by
       from public.orders where public_id = $1`,
      [publicId],
    );

  it("cancel_order_by_client foi revogada da API (service_role, anon e authenticated recebem 42501)", async () => {
    for (const actor of [server, anon, dono, balcao] as Actor[]) {
      await db.as(actor, async (s) => {
        const error = await s.fails("select public.cancel_order_by_client($1::uuid, $2::uuid)", [
          randomUUID(),
          randomUUID(),
        ]);
        expect(error.code, `${actor.role}`).toBe(PERMISSION_DENIED);
      });
    }
  });

  it("cancela o pedido pendente do próprio aparelho", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const placed = await placePublic(s, { client });
      expect(await cancel(s, placed.public_id, client)).toEqual({
        ok: true,
        status: "cancelled",
        cancelled_by: "client",
        replayed: false,
      });
      const row = (await rowOf(s, placed.public_id))!;
      expect(row).toMatchObject({
        status: "cancelled",
        cancelled_by: "client",
        cancel_reason: null,
        handled_by: null,
      });
      expect(row.cancelled_at).not.toBeNull();
      // o pedido e os itens continuam gravados (histórico)
      expect(await count(s, "select count(*) n from public.order_items")).toBe(1);
    });
  });

  it("repetir o cancelamento dá certo e não muda nada (idempotente)", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const placed = await placePublic(s, { client });
      await cancel(s, placed.public_id, client);
      const first = (await rowOf(s, placed.public_id))!;
      expect(await cancel(s, placed.public_id, client)).toEqual({
        ok: true,
        status: "cancelled",
        cancelled_by: "client",
        replayed: true,
      });
      expect(await rowOf(s, placed.public_id)).toEqual(first);
    });
  });

  it("outro aparelho, pedido inexistente ou parâmetro nulo: nao_encontrado, e o pedido segue pendente", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const placed = await placePublic(s, { client });
      expect(await cancel(s, placed.public_id, randomUUID())).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await cancel(s, randomUUID(), client)).toEqual({ ok: false, code: "nao_encontrado" });
      expect(await cancel(s, placed.public_id, null)).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(await cancel(s, undefined, client)).toEqual({ ok: false, code: "nao_encontrado" });
      expect((await rowOf(s, placed.public_id))!.status).toBe("pending");
    });
  });

  it("só cancela enquanto pendente: em preparo, entregue ou cancelado pelo balcão, nao_cancelavel", async () => {
    await db.as(postgres, async (s) => {
      const client = randomUUID();
      const make = async () =>
        (await place(s, { client, at: WED_20H, token: tokens[1 + Math.floor(Math.random() * 14)] }))
          .public_id!;

      const preparing = await make();
      await s.exec(
        `update public.orders set status = 'preparing', accepted_at = now() where public_id = '${preparing}'`,
      );
      expect(await cancel(s, preparing, client)).toEqual({
        ok: false,
        code: "nao_cancelavel",
        status: "preparing",
        cancelled_by: null,
      });

      const delivered = await make();
      await s.exec(
        `update public.orders set status = 'delivered', delivered_at = now() where public_id = '${delivered}'`,
      );
      expect(await cancel(s, delivered, client)).toMatchObject({
        code: "nao_cancelavel",
        status: "delivered",
      });

      const byStaff = await make();
      await s.exec(
        `update public.orders set status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff', cancel_reason = 'Mesa vazia ou engano'
         where public_id = '${byStaff}'`,
      );
      expect(await cancel(s, byStaff, client)).toEqual({
        ok: false,
        code: "nao_cancelavel",
        status: "cancelled",
        cancelled_by: "staff",
      });

      expect((await rowOf(s, preparing))!.status).toBe("preparing");
      expect((await rowOf(s, delivered))!.status).toBe("delivered");
      expect((await rowOf(s, byStaff))!.cancelled_by).toBe("staff");
    });
  });

  it("pedido lançado sem aparelho (client_id nulo, como o do balcão) não é cancelável por ninguém daqui", async () => {
    await db.as(postgres, async (s) => {
      await createVieirasOrder(s, 3);
      const publicId = (await s.first<{ public_id: string }>(
        "select public_id from public.orders where client_id is null",
      ))!.public_id;
      expect(await cancel(s, publicId, randomUUID())).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
    });
  });

  it("cancelled_by só pode existir em pedido cancelado (CHECK)", async () => {
    await db.as(postgres, async (s) => {
      const placed = await place(s, { at: WED_20H });
      const error = await s.fails(
        `update public.orders set cancelled_by = 'client' where public_id = '${placed.public_id}'`,
      );
      expect(error.code).toBe(CHECK_VIOLATION);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("create_service_call", () => {
  const call = async (
    s: Session,
    token: string,
    kind: "waiter" | "bill" = "waiter",
    client = randomUUID(),
  ) =>
    (await s.first<{ r: Res }>(
      "select public.create_service_call($1, $2::uuid, $3::public.service_call_kind) as r",
      [token, client, kind],
    ))!.r;
  const openCalls = (s: Session, token: string) =>
    s.rows<{ kind: string; session_id: string | null; status: string; client_id: string }>(
      `select c.kind::text, c.session_id, c.status::text, c.client_id
       from public.service_calls c join public.tables t on t.id = c.table_id
       where t.qr_token = $1 order by c.created_at, c.kind`,
      [token],
    );

  it("cria o chamado e NÃO abre comanda só por causa dele", async () => {
    await db.as(server, async (s) => {
      const r = await call(s, tokens[1], "waiter");
      expect(r).toMatchObject({ ok: true, kind: "waiter", table_number: 1, already_open: false });
      expect(r.created_at).toBeTruthy();
      const rows = await openCalls(s, tokens[1]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "open", session_id: null });
      expect(await sessionsCount(s)).toBe(0);
    });
  });

  it("liga o chamado à comanda aberta, quando há", async () => {
    await db.as(postgres, async (s) => {
      await place(s, { at: WED_20H });
      await call(s, tokens[1], "bill");
      const session = (await s.first<{ id: string }>(
        `select s.id from public.table_sessions s join public.tables t on t.id = s.table_id
         where s.closed_at is null and t.qr_token = $1`,
        [tokens[1]],
      ))!.id;
      expect((await openCalls(s, tokens[1]))[0].session_id).toBe(session);
    });
  });

  it("chamado aberto do mesmo tipo na mesma mesa é reaproveitado (mesmo de outro aparelho)", async () => {
    await db.as(server, async (s) => {
      const first = await call(s, tokens[1], "waiter");
      const again = await call(s, tokens[1], "waiter", randomUUID());
      expect(again).toMatchObject({ ok: true, already_open: true, kind: "waiter" });
      expect(again.created_at).toBe(first.created_at);
      expect(await openCalls(s, tokens[1])).toHaveLength(1);
    });
  });

  it("tipos diferentes e mesas diferentes têm chamados independentes", async () => {
    await db.as(server, async (s) => {
      expect((await call(s, tokens[1], "waiter")).already_open).toBe(false);
      expect((await call(s, tokens[1], "bill")).already_open).toBe(false);
      expect((await call(s, tokens[2], "waiter")).already_open).toBe(false);
      expect(await count(s, "select count(*) n from public.service_calls")).toBe(3);
    });
  });

  it("depois de resolvido, um novo chamado é criado", async () => {
    await db.as(postgres, async (s) => {
      await call(s, tokens[1], "waiter");
      await s.exec("update public.service_calls set status = 'done', resolved_at = now()");
      const r = await call(s, tokens[1], "waiter");
      expect(r.already_open).toBe(false);
      expect(await count(s, "select count(*) n from public.service_calls")).toBe(2);
      expect(
        await count(s, "select count(*) n from public.service_calls where status = 'open'"),
      ).toBe(1);
    });
  });

  it("mesa desconhecida ou desativada: mesa_invalida; mesa bloqueada para pedidos ainda pode chamar", async () => {
    await db.as(postgres, async (s) => {
      expect(await call(s, "AAAAAAAAAAAA")).toMatchObject({
        ok: false,
        code: "mesa_invalida",
        reason: "nao_encontrada",
      });
      expect(await call(s, "x")).toMatchObject({ code: "mesa_invalida" });
      await s.exec(`update public.tables set active = false where qr_token = '${tokens[3]}'`);
      expect(await call(s, tokens[3])).toMatchObject({ code: "mesa_invalida", reason: "inativa" });
      await s.exec(
        `update public.tables set ordering_blocked = true where qr_token = '${tokens[4]}'`,
      );
      expect(await call(s, tokens[4])).toMatchObject({ ok: true });
      expect(await count(s, "select count(*) n from public.service_calls")).toBe(1);
    });
  });

  it("o banco garante um só chamado aberto por mesa e tipo (índice único parcial)", async () => {
    await db.as(postgres, async (s) => {
      await call(s, tokens[1], "waiter");
      const row = (await s.first<{ table_id: string }>(
        "select table_id from public.service_calls",
      ))!;
      const error = await s.fails(
        `insert into public.service_calls (restaurant_id, table_id, kind) values ('${VIEIRAS_ID}', '${row.table_id}', 'waiter')`,
      );
      expect(error.code).toBe(UNIQUE_VIOLATION);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("get_table_by_token e get_menu", () => {
  const tableInfo = async (s: Session, token: string | null) =>
    (await s.first<{
      r: Res & { ordering?: Res; restaurant_id?: string; restaurant_name?: string };
    }>("select public.get_table_by_token($1) as r", [token]))!.r;

  type MenuProduct = Record<string, unknown> & { id: string; name: string; is_available: boolean };
  type Menu = {
    ok: boolean;
    code?: string;
    restaurant?: Record<string, unknown>;
    categories?: { id: string; name: string; sort_order: number; products: MenuProduct[] }[];
  };
  const menuOf = async (s: Session, id: string = VIEIRAS_ID) =>
    (await s.first<{ r: Menu }>("select public.get_menu($1::uuid) as r", [id]))!.r;

  it("get_table_by_token: mesa, restaurante e estado de aceitação", async () => {
    await db.as(server, async (s) => {
      const r = await tableInfo(s, tokens[7]);
      expect(r).toEqual({
        ok: true,
        restaurant_id: VIEIRAS_ID,
        restaurant_name: "Vieiras",
        table_number: 7,
        ordering: { accepting: true },
      });
    });
  });

  it("get_table_by_token: motivos de não aceitar pedidos (são os mesmos de place_order)", async () => {
    await db.as(postgres, async (s) => {
      await setRestaurant(s, "ordering_enabled = false");
      expect((await tableInfo(s, tokens[1])).ordering).toEqual({
        accepting: false,
        reason: "desligado",
      });
      await setRestaurant(
        s,
        "ordering_enabled = true, ordering_paused_until = now() + interval '10 minutes'",
      );
      expect((await tableInfo(s, tokens[1])).ordering).toMatchObject({
        accepting: false,
        reason: "pausado",
      });
      await setRestaurant(s, `ordering_paused_until = null, opening_hours = '{"mon": []}'`);
      expect((await tableInfo(s, tokens[1])).ordering).toMatchObject({
        accepting: false,
        reason: "fora_do_horario",
        next_open_at: null,
      });
      await setRestaurant(
        s,
        "opening_hours = null, require_live_panel = true, panel_last_seen_at = null",
      );
      expect((await tableInfo(s, tokens[1])).ordering).toEqual({
        accepting: false,
        reason: "painel_offline",
      });
      await setRestaurant(s, "panel_last_seen_at = now()");
      expect((await tableInfo(s, tokens[1])).ordering).toEqual({ accepting: true });
    });
  });

  it("get_table_by_token: mesa bloqueada mostra o cardápio, sem aceitar pedidos; mesa inativa ou token ruim é inválido", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `update public.tables set ordering_blocked = true where qr_token = '${tokens[2]}'`,
      );
      expect((await tableInfo(s, tokens[2])).ordering).toEqual({
        accepting: false,
        reason: "mesa_bloqueada",
      });
      await setRestaurant(s, "ordering_enabled = false");
      expect((await tableInfo(s, tokens[2])).ordering).toMatchObject({ reason: "desligado" }); // vale o do restaurante

      await s.exec(`update public.tables set active = false where qr_token = '${tokens[3]}'`);
      expect(await tableInfo(s, tokens[3])).toEqual({
        ok: false,
        code: "mesa_invalida",
        reason: "inativa",
      });
      for (const token of ["AAAAAAAAAAAA", "curto", "", null]) {
        expect(await tableInfo(s, token)).toEqual({
          ok: false,
          code: "mesa_invalida",
          reason: "nao_encontrada",
        });
      }
    });
  });

  it("get_menu: restaurante, categorias e bebidas ordenadas, só com o que o cliente pode ver", async () => {
    await db.as(server, async (s) => {
      const m = await menuOf(s);
      expect(m.ok).toBe(true);
      expect(Object.keys(m.restaurant!).sort()).toEqual([
        "accent_color",
        "id",
        "logo_path",
        "name",
        "notice",
        "service_fee_percent",
      ]);
      expect(m.restaurant).toMatchObject({
        id: VIEIRAS_ID,
        name: "Vieiras",
        notice: null,
        service_fee_percent: 10,
      });

      expect(m.categories).toHaveLength(11);
      const orders = m.categories!.map((c) => c.sort_order);
      expect(orders).toEqual([...orders].sort((a, b) => a - b));
      expect(m.categories![0].name).toBe("Cervejas");

      const total = m.categories!.reduce((n, c) => n + c.products.length, 0);
      expect(total).toBe(24);
      for (const c of m.categories!) {
        const sorts = c.products.map((p) => p.sort_order as number);
        expect(sorts).toEqual([...sorts].sort((a, b) => a - b));
      }
      const brahma = m.categories![0].products.find((p) => p.name === BRAHMA)!;
      expect(Object.keys(brahma).sort()).toEqual([
        "description",
        "id",
        "image_credit",
        "image_full_path",
        "image_source_url",
        "image_thumb_path",
        "is_alcoholic",
        "is_available",
        "is_featured",
        "name",
        "price_cents",
        "sort_order",
      ]);
      expect(brahma).toMatchObject({
        id: productId[BRAHMA],
        price_cents: price[BRAHMA],
        is_available: true,
        is_alcoholic: true,
      });

      const text = JSON.stringify(m);
      for (const internal of [
        "panel_last_seen_at",
        "opening_hours",
        "ordering_",
        "archived_at",
        "restaurant_id",
        "qr_token",
      ]) {
        expect(text).not.toContain(internal);
      }
    });
  });

  it("get_menu: esgotadas aparecem marcadas; arquivadas, categorias desativadas e categorias vazias não", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(`update public.products set is_available = false where name = '${HEINEKEN}'`);
      await s.exec(`update public.products set archived_at = now() where name = '${CHOPE}'`);
      await s.exec(`update public.categories set active = false where name = 'Doses'`);
      await s.exec(
        `insert into public.categories (restaurant_id, name, sort_order) values ('${VIEIRAS_ID}', 'Categoria vazia', 5)`,
      );
      await s.exec(
        `insert into public.categories (restaurant_id, name, sort_order) values ('${VIEIRAS_ID}', 'Só arquivada', 6)`,
      );
      await s.exec(
        `insert into public.products (restaurant_id, category_id, name, price_cents, archived_at)
         select '${VIEIRAS_ID}', id, 'Velha', 100, now() from public.categories where name = 'Só arquivada'`,
      );

      const m = await menuOf(s);
      const names = m.categories!.map((c) => c.name);
      expect(names).not.toContain("Doses");
      expect(names).not.toContain("Categoria vazia");
      expect(names).not.toContain("Só arquivada");
      const all = m.categories!.flatMap((c) => c.products);
      expect(all.find((p) => p.name === HEINEKEN)).toMatchObject({ is_available: false });
      expect(all.find((p) => p.name === CHOPE)).toBeUndefined();
      expect(all.find((p) => p.name === "Velha")).toBeUndefined();
    });
  });

  it("get_menu: aviso só aparece quando ativo e com texto; restaurante desconhecido: nao_encontrado", async () => {
    await db.as(postgres, async (s) => {
      await setRestaurant(s, "notice_text = 'Happy hour até 19h', notice_active = false");
      expect((await menuOf(s)).restaurant!.notice).toBeNull();
      await setRestaurant(s, "notice_active = true");
      expect((await menuOf(s)).restaurant!.notice).toBe("Happy hour até 19h");
      await setRestaurant(s, "notice_text = '   '");
      expect((await menuOf(s)).restaurant!.notice).toBeNull();

      expect(await menuOf(s, randomUUID())).toEqual({ ok: false, code: "nao_encontrado" });
      const outro = await menuOf(s, OUTRO_ID);
      expect(outro.categories).toHaveLength(1);
      expect(JSON.stringify(outro)).not.toContain("Brahma");
    });
  });

  it("get_menu: restaurante sem bebidas devolve lista vazia (cardápio vazio)", async () => {
    await db.as(postgres, async (s) => {
      await s.exec(
        `update public.products set archived_at = now() where restaurant_id = '${VIEIRAS_ID}'`,
      );
      expect((await menuOf(s)).categories).toEqual([]);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("permissões: só service_role executa", () => {
  const PUBLIC_FUNCTIONS = [
    "place_order(text, uuid, uuid, jsonb, text)",
    "get_order_status(uuid)",
    "create_service_call(text, uuid, public.service_call_kind)",
    "get_table_by_token(text)",
    "get_menu(uuid)",
    "get_table_client_history(text, uuid)",
    "report_missing_items(text, uuid, uuid, jsonb, public.missing_item_reason, text)",
    "set_client_tab_label(text, uuid, text)",
  ];

  // uma chamada válida de cada função, para provar o bloqueio por permissão (e não por argumento)
  const calls: Record<string, () => { sql: string; params: unknown[] }> = {
    place_order: () => ({
      sql: "select public.place_order($1, $2::uuid, $3::uuid, $4::jsonb, null)",
      params: [tokens[1], randomUUID(), randomUUID(), JSON.stringify([item(BRAHMA)])],
    }),
    get_order_status: () => ({
      sql: "select public.get_order_status($1::uuid)",
      params: [randomUUID()],
    }),
    create_service_call: () => ({
      sql: "select public.create_service_call($1, $2::uuid, 'waiter')",
      params: [tokens[1], randomUUID()],
    }),
    get_table_by_token: () => ({
      sql: "select public.get_table_by_token($1)",
      params: [tokens[1]],
    }),
    get_menu: () => ({ sql: "select public.get_menu($1::uuid)", params: [VIEIRAS_ID] }),
    get_table_client_history: () => ({
      sql: "select public.get_table_client_history($1, $2::uuid)",
      params: [tokens[1], randomUUID()],
    }),
    report_missing_items: () => ({
      sql: "select public.report_missing_items($1, $2::uuid, $3::uuid, $4::jsonb, 'missing', null)",
      params: [tokens[1], randomUUID(), randomUUID(), JSON.stringify([])],
    }),
    set_client_tab_label: () => ({
      sql: "select public.set_client_tab_label($1, $2::uuid, 'Mesa')",
      params: [tokens[1], randomUUID()],
    }),
  };

  it.each(Object.keys(calls))(
    "%s: anon e authenticated (dono e funcionário) levam 'permission denied'",
    async (name) => {
      for (const actor of [anon, dono, balcao] as Actor[]) {
        await db.as(actor, async (s) => {
          const { sql, params } = calls[name]();
          const error = await s.fails(sql, params);
          expect(error.code, `${name} como ${actor.role}`).toBe(PERMISSION_DENIED);
        });
      }
    },
  );

  it.each(Object.keys(calls))("%s: service_role executa", async (name) => {
    await db.as(server, async (s) => {
      const { sql, params } = calls[name]();
      await s.rows(sql, params);
    });
  });

  it("nenhum privilégio de execução para PUBLIC, anon ou authenticated; só service_role (e cancel_order_by_client revogada para todos)", async () => {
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
      [PUBLIC_FUNCTIONS.map((f) => f.replace("public.", ""))],
    );
    expect(rows).toHaveLength(PUBLIC_FUNCTIONS.length);
    for (const r of rows) {
      expect(r, r.fn).toMatchObject({ pub: false, anon: false, auth: false, srv: true });
    }

    const revoked = await db.admin.first<{
      pub: boolean;
      anon: boolean;
      auth: boolean;
      srv: boolean;
    }>(
      `select has_function_privilege('public', 'public.cancel_order_by_client(uuid, uuid)'::regprocedure, 'execute') as pub,
              has_function_privilege('anon', 'public.cancel_order_by_client(uuid, uuid)'::regprocedure, 'execute') as anon,
              has_function_privilege('authenticated', 'public.cancel_order_by_client(uuid, uuid)'::regprocedure, 'execute') as auth,
              has_function_privilege('service_role', 'public.cancel_order_by_client(uuid, uuid)'::regprocedure, 'execute') as srv`,
    );
    expect(revoked).toEqual({ pub: false, anon: false, auth: false, srv: false });
  });

  it("todas são SECURITY DEFINER com search_path vazio", async () => {
    const rows = await db.admin.rows<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
    }>(
      `select p.proname, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in
         ('place_order','get_order_status','cancel_order_by_client','create_service_call','get_table_by_token','get_menu',
          'get_table_client_history','report_missing_items','set_client_tab_label')`,
    );
    expect(rows).toHaveLength(9);
    for (const r of rows) {
      expect(r.prosecdef, r.proname).toBe(true);
      expect(r.proconfig, r.proname).toContain('search_path=""');
    }
  });

  it("as funções internas (private) não são executáveis por ninguém da API, nem pelo service_role", async () => {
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
         ('place_order_at','ordering_state','opening_hours_open_at','opening_hours_next_open',
          'order_result','order_replay','orders_set_business_day')`,
    );
    expect(rows).toHaveLength(7);
    for (const r of rows)
      expect(r, r.proname).toMatchObject({ anon: false, auth: false, srv: false, pub: false });

    await db.as(server, async (s) => {
      const error = await s.fails(
        "select private.place_order_at(null, $1, $2::uuid, $3::uuid, '[]'::jsonb, null)",
        [tokens[1], randomUUID(), randomUUID()],
      );
      expect(error.code).toBe(PERMISSION_DENIED);
    });
  });

  it("o contador do número do dia é inacessível pela API", async () => {
    for (const actor of [anon, dono, server] as Actor[]) {
      await db.as(actor, async (s) => {
        const error = await s.fails("select * from private.order_counters");
        expect(error.code).toBe(PERMISSION_DENIED);
      });
    }
  });

  it("funcionário e anon continuam sem escrever em pedidos, itens e chamados diretamente", async () => {
    await db.as(balcao, async (s) => {
      const error = await s.fails(
        "update public.orders set status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff'",
      );
      expect(error.code).toBe(PERMISSION_DENIED);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("esquema novo: restaurants e auditoria", () => {
  it("require_live_panel: padrão true no banco (o seed também, veja migracoes-e-seed); só o dono altera", async () => {
    await db.as(postgres, async (s) => {
      await s.exec("insert into public.restaurants (name, slug) values ('Novo', 'novo')");
      expect(
        (await s.first<{ v: boolean }>(
          "select require_live_panel as v from public.restaurants where slug = 'novo'",
        ))!.v,
      ).toBe(true);
    });
    await db.as(dono, async (s) => {
      expect(await s.affected("update public.restaurants set require_live_panel = true")).toBe(1);
    });
    await db.as(balcao, async (s) => {
      const error = await s.fails("update public.restaurants set require_live_panel = true");
      expect(error.code).toBe(PERMISSION_DENIED);
    });
  });

  it("opening_hours: formatos válidos são aceitos", async () => {
    await db.as(postgres, async (s) => {
      for (const v of [
        "null",
        "'{}'",
        `'{"mon": []}'`,
        `'{"wed": [{"open": "18:00", "close": "02:00"}]}'`,
        `'{"mon": [{"open": "00:00", "close": "23:59"}], "sun": [{"open": "12:00", "close": "00:00"}, {"open": "01:00", "close": "02:00"}]}'`,
      ]) {
        await setRestaurant(s, `opening_hours = ${v}`);
      }
    });
  });

  it("opening_hours: formatos inválidos são recusados pelo banco", async () => {
    await db.as(postgres, async (s) => {
      for (const v of [
        `'[]'`,
        `'"mon"'`,
        `'{"monday": []}'`,
        `'{"MON": []}'`,
        `'{"mon": {}}'`,
        `'{"mon": ["18:00"]}'`,
        `'{"mon": [{"open": "25:00", "close": "02:00"}]}'`,
        `'{"mon": [{"open": "18:60", "close": "02:00"}]}'`,
        `'{"mon": [{"open": "6:00", "close": "02:00"}]}'`,
        `'{"mon": [{"open": "18:00", "close": "18:00"}]}'`,
        `'{"mon": [{"open": "18:00"}]}'`,
        `'{"mon": [{"open": "18:00", "close": "02:00", "x": 1}]}'`,
        `'{"mon": [{"open": 18, "close": "02:00"}]}'`,
      ]) {
        const error = await s.fails(`update public.restaurants set opening_hours = ${v}`);
        expect(error.code, v).toBe(CHECK_VIOLATION);
      }
    });
  });

  it("pedidos, itens e chamados não entram no audit_log (só cardápio, mesas, restaurante e perfis)", async () => {
    await db.as(postgres, async (s) => {
      const placed = await place(s, {
        at: WED_20H,
        items: [item(BRAHMA, 2), item(COCA)],
        note: "x",
      });
      await place(s, { at: WED_20H, token: tokens[2] });
      await s.exec(
        `select public.cancel_order_by_client(public_id, client_id) from public.orders where public_id = '${placed.public_id}'`,
      );
      await s.exec(`select public.create_service_call('${tokens[1]}', gen_random_uuid(), 'bill')`);
      await s.exec(`update public.service_calls set status = 'done', resolved_at = now()`);
      await s.exec(
        `update public.orders set status = 'preparing', accepted_at = now() where status = 'pending'`,
      );

      expect(await count(s, "select count(*) n from public.audit_log")).toBe(0);
      const triggers = await s.rows<{ tgname: string }>(
        `select tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
         where not tgisinternal and c.relname in ('orders', 'order_items', 'service_calls', 'table_sessions')
           and tgname like 'audit%'`,
      );
      expect(triggers).toEqual([]);
    });
  });
});
