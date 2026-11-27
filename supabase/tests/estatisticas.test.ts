import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  DONO_ID,
  OUTRO_DONO_ID,
  OUTRO_FUNC_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

/**
 * Estatísticas (etapa 5, CP1): `stats_report(p_from, p_to)`.
 *
 * CRITÉRIO DE PRONTO DA ETAPA 5 (seção 17): "os números batem com uma contagem manual dos pedidos de
 * teste". Aqui há um conjunto pequeno de pedidos FIXOS (datas e valores escritos no código) e os números
 * esperados foram CONTADOS À MÃO, na ordem, nos comentários de cada pedido (e conferidos pela soma
 * cruzada: por produto = por dia = por categoria = por mesa = por comanda = por origem = total).
 *
 * Fuso: America/Sao_Paulo (-03), sem horário de verão; virada do dia de operação às 05:00 (seed).
 * Calendário de novembro de 2026: 11 qua, 12 qui, 13 sex, 14 sáb, 15 dom.
 *
 * Período testado: 13/11 a 14/11 (2 dias). Período anterior (mesma duração): 11/11 a 12/11.
 *
 * Produtos (preço NO MOMENTO do pedido; o do cadastro muda depois, de propósito):
 *   A  Brahma 600 ml       R$ 14,00 (1400)   cadastro vira R$ 15,00 depois  (preço alterado depois)
 *   B  Heineken long neck  R$ 13,50 (1350)   cadastro vira "Heineken Premium" depois (nome alterado)
 *   C  Caipivodka          R$ 25,00 (2500)
 *   D  Licor importado     R$ 80,00 (8000)   ARQUIVADO depois de vender
 *
 * Pedidos do período (hora local; todas entregues, "qr" se não disser; segundos = depois do envio):
 *   O1  sex 13/11 20:00  mesa 1 comanda S1  A x2 + B x1          = 2800 + 1350 = 4150  (3 bebidas)  aceito 60 s, entregue 240 s
 *   O2  sex 13/11 22:30  mesa 2 comanda S2  A x1 + C x3          = 1400 + 7500 = 8900  (4 bebidas)  aceito 120 s, entregue 420 s (ATRASADO: > 360 s)
 *   O3  sáb 14/11 01:00  mesa 1 comanda S1  B x3, BALCÃO         = 4050                (3 bebidas)  aceito 30 s, entregue 300 s
 *       (1h da manhã de sábado: dia de operação = SEXTA 13/11, hora do relógio = 1)
 *   O4  sáb 14/11 21:00  mesa 1 comanda S3  A x1 + D x1          = 1400 + 8000 = 9400  (2 bebidas)  aceito 90 s, entregue 360 s (NÃO é atraso: o limite é "mais de" 360 s)
 *   O9  sáb 14/11 05:00  mesa 2 comanda S2  A x1, BALCÃO         = 1400                (1 bebida)   aceito 20 s, entregue 200 s
 *       (exatamente 05:00: já é o dia 14, e não o 13)
 *   O10 dom 15/11 00:30  mesa 1 comanda S3  B x1                 = 1350                (1 bebida)   aceito 40 s, entregue 280 s
 *       (dia de operação = SÁBADO 14/11, mesmo caindo no calendário de domingo)
 *
 * Fora das vendas do período (não entram em nenhum número, exceto "cancelados"):
 *   O5  sex 13/11 21:00  mesa 2  CANCELADO pelo cliente (sem motivo)           A x5
 *   O6  sáb 14/11 21:30  mesa 2  CANCELADO pelo balcão ("Bebida acabou")      B x1
 *   O7  sáb 14/11 22:00  mesa 2  PEDIDO DE TESTE (source test, entregue)      A x10
 *   O8  sáb 14/11 23:00  mesa 2  PENDENTE (ainda não é venda)                  A x1
 *   O11 dom 15/11 05:00  mesa 1  entregue, mas o dia de operação é 15/11 (FORA do período)  A x1
 *
 * Período anterior (11 a 12/11):
 *   P1  qua 11/11 20:00  mesa 1  qr     A x1 = 1400            entregue 300 s
 *   P2  qui 12/11 21:00  mesa 2  BALCÃO B x2 = 2700            entregue 180 s
 *   P3  sex 13/11 04:59  mesa 1  qr     A x1 = 1400            entregue 420 s (04:59 de sexta = dia 12/11, anterior)
 *   P4  qui 12/11 21:30  mesa 2  CANCELADO pelo cliente
 *
 * Chamados (service_calls): sex 21:00 garçom mesa 1, atendido em 120 s; sex 22:00 garçom mesa 2, atendido
 * em 240 s; sáb 01:30 (dia 13) conta mesa 1, atendida em 60 s; sáb 22:00 conta mesa 2, ABERTA;
 * dom 05:30 garçom (dia 15, fora do período).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jsonb do banco, conferido campo a campo nos testes
type Res = Record<string, any>;

let db: TestDb;
let relatorio: Res;
const PERIODO = ["2026-11-13", "2026-11-14"] as const;

const ids: Record<string, string> = {};

async function pedido(
  s: Session,
  o: {
    n: number;
    quando: string;
    mesa: string;
    sessao: string;
    itens: [string, number, number][]; // [produto, quantidade, preço gravado]
    origem?: "qr" | "staff" | "test";
    estado?: "delivered" | "cancelled" | "pending";
    aceitoApos?: number;
    entregueApos?: number;
    cancelPor?: "client" | "staff";
    motivo?: string | null;
  },
) {
  const estado = o.estado ?? "delivered";
  const total = o.itens.reduce((t, [, q, p]) => t + q * p, 0);
  const id = randomUUID();
  await s.rows(
    `insert into public.orders
       (id, restaurant_id, daily_number, table_id, session_id, status, source, idempotency_key,
        total_cents, created_at, accepted_at, delivered_at, cancelled_at, cancelled_by, cancel_reason)
     values ($1, $2, $3, $4, $5, $6::text::public.order_status, $7::text::public.order_source, gen_random_uuid(), $8,
        $9::timestamptz,
        case when $10::int is not null then $9::timestamptz + make_interval(secs => $10::int) end,
        case when $6::text = 'delivered' then $9::timestamptz + make_interval(secs => $11::int) end,
        case when $6::text = 'cancelled' then $9::timestamptz + interval '90 seconds' end,
        $12::public.order_cancelled_by, $13)`,
    [
      id,
      VIEIRAS_ID,
      o.n,
      ids[o.mesa],
      ids[o.sessao],
      estado,
      o.origem ?? "qr",
      total,
      o.quando,
      o.aceitoApos ?? null,
      o.entregueApos ?? null,
      o.cancelPor ?? null,
      o.motivo ?? null,
    ],
  );
  for (const [produto, quantidade, preco] of o.itens) {
    await s.rows(
      `insert into public.order_items
         (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
       select $1, $2, p.id, $4, $5, $6 from public.products p where p.id = $3`,
      [VIEIRAS_ID, id, ids[produto], nomeGravado[produto], preco, quantidade],
    );
  }
}

const nomeGravado: Record<string, string> = {
  A: "Brahma 600 ml",
  B: "Heineken long neck",
  C: "Caipivodka",
  D: "Licor importado",
};

async function sessao(s: Session, chave: string, mesa: string, de: string, ate: string | null) {
  ids[chave] = (await s.first<{ id: string }>(
    `insert into public.table_sessions (restaurant_id, table_id, opened_at, closed_at)
       values ($1, $2, $3::timestamptz, $4::timestamptz) returning id`,
    [VIEIRAS_ID, ids[mesa], de, ate],
  ))!.id;
}

async function chamado(
  s: Session,
  mesa: string,
  tipo: "waiter" | "bill",
  quando: string,
  resolvidoApos: number | null,
) {
  await s.rows(
    `insert into public.service_calls (restaurant_id, table_id, kind, status, created_at, resolved_at)
     values ($1, $2, $3::text::public.service_call_kind, case when $5::int is null then 'open'::public.service_call_status else 'done'::public.service_call_status end,
             $4::timestamptz, case when $5::int is not null then $4::timestamptz + make_interval(secs => $5::int) end)`,
    [VIEIRAS_ID, ids[mesa], tipo, quando, resolvidoApos],
  );
}

async function chamar(userId: string, de: string, ate: string): Promise<Res> {
  return db.as({ role: "authenticated", userId }, async (s) => {
    return (await s.first<{ r: Res }>("select public.stats_report($1::date, $2::date) as r", [
      de,
      ate,
    ]))!.r;
  });
}

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  const a = db.admin;

  for (const [chave, nome] of [
    ["A", "Brahma 600 ml"],
    ["B", "Heineken long neck"],
    ["C", "Caipivodka"],
  ] as const) {
    ids[chave] = (await a.first<{ id: string }>(
      "select id from public.products where restaurant_id = $1 and name = $2",
      [VIEIRAS_ID, nome],
    ))!.id;
  }
  ids.D = (await a.first<{ id: string }>(
    `insert into public.products (restaurant_id, category_id, name, price_cents)
     select $1, c.id, 'Licor importado', 8000 from public.categories c
     where c.restaurant_id = $1 and c.name = 'Doses' returning id`,
    [VIEIRAS_ID],
  ))!.id;
  for (const [chave, numero] of [
    ["m1", 1],
    ["m2", 2],
  ] as const) {
    ids[chave] = (await a.first<{ id: string }>(
      "select id from public.tables where restaurant_id = $1 and number = $2",
      [VIEIRAS_ID, numero],
    ))!.id;
  }

  // comandas (fechadas, para não bater no índice "uma aberta por mesa"; a S6 fica aberta)
  await sessao(a, "S1", "m1", "2026-11-13 19:50-03", "2026-11-14 02:00-03");
  await sessao(a, "S2", "m2", "2026-11-13 20:30-03", "2026-11-14 06:00-03");
  await sessao(a, "S3", "m1", "2026-11-14 20:50-03", "2026-11-15 01:30-03");
  await sessao(a, "S4", "m1", "2026-11-11 19:50-03", "2026-11-11 23:00-03");
  await sessao(a, "S5", "m2", "2026-11-12 20:50-03", "2026-11-12 23:00-03");
  await sessao(a, "S6", "m2", "2026-11-14 21:00-03", null);
  await sessao(a, "S7", "m1", "2026-11-13 03:00-03", "2026-11-13 05:30-03");
  await sessao(a, "S8", "m1", "2026-11-15 04:00-03", "2026-11-15 06:00-03");

  // pedidos do período (entregues)
  await pedido(a, {
    n: 1,
    quando: "2026-11-13 20:00-03",
    mesa: "m1",
    sessao: "S1",
    itens: [
      ["A", 2, 1400],
      ["B", 1, 1350],
    ],
    aceitoApos: 60,
    entregueApos: 240,
  });
  await pedido(a, {
    n: 2,
    quando: "2026-11-13 22:30-03",
    mesa: "m2",
    sessao: "S2",
    itens: [
      ["A", 1, 1400],
      ["C", 3, 2500],
    ],
    aceitoApos: 120,
    entregueApos: 420,
  });
  await pedido(a, {
    n: 3,
    quando: "2026-11-14 01:00-03",
    mesa: "m1",
    sessao: "S1",
    itens: [["B", 3, 1350]],
    origem: "staff",
    aceitoApos: 30,
    entregueApos: 300,
  });
  await pedido(a, {
    n: 4,
    quando: "2026-11-14 21:00-03",
    mesa: "m1",
    sessao: "S3",
    itens: [
      ["A", 1, 1400],
      ["D", 1, 8000],
    ],
    aceitoApos: 90,
    entregueApos: 360,
  });
  await pedido(a, {
    n: 9,
    quando: "2026-11-14 05:00-03",
    mesa: "m2",
    sessao: "S2",
    itens: [["A", 1, 1400]],
    origem: "staff",
    aceitoApos: 20,
    entregueApos: 200,
  });
  await pedido(a, {
    n: 10,
    quando: "2026-11-15 00:30-03",
    mesa: "m1",
    sessao: "S3",
    itens: [["B", 1, 1350]],
    aceitoApos: 40,
    entregueApos: 280,
  });

  // fora das vendas
  await pedido(a, {
    n: 5,
    quando: "2026-11-13 21:00-03",
    mesa: "m2",
    sessao: "S2",
    itens: [["A", 5, 1400]],
    estado: "cancelled",
    cancelPor: "client",
  });
  await pedido(a, {
    n: 6,
    quando: "2026-11-14 21:30-03",
    mesa: "m2",
    sessao: "S6",
    itens: [["B", 1, 1350]],
    estado: "cancelled",
    cancelPor: "staff",
    motivo: "Bebida acabou",
  });
  await pedido(a, {
    n: 7,
    quando: "2026-11-14 22:00-03",
    mesa: "m2",
    sessao: "S6",
    itens: [["A", 10, 1400]],
    origem: "test",
    aceitoApos: 10,
    entregueApos: 50,
  });
  await pedido(a, {
    n: 8,
    quando: "2026-11-14 23:00-03",
    mesa: "m2",
    sessao: "S6",
    itens: [["A", 1, 1400]],
    estado: "pending",
  });
  await pedido(a, {
    n: 11,
    quando: "2026-11-15 05:00-03",
    mesa: "m1",
    sessao: "S8",
    itens: [["A", 1, 1400]],
    aceitoApos: 30,
    entregueApos: 100,
  });

  // período anterior
  await pedido(a, {
    n: 12,
    quando: "2026-11-11 20:00-03",
    mesa: "m1",
    sessao: "S4",
    itens: [["A", 1, 1400]],
    aceitoApos: 30,
    entregueApos: 300,
  });
  await pedido(a, {
    n: 13,
    quando: "2026-11-12 21:00-03",
    mesa: "m2",
    sessao: "S5",
    itens: [["B", 2, 1350]],
    origem: "staff",
    aceitoApos: 30,
    entregueApos: 180,
  });
  await pedido(a, {
    n: 14,
    quando: "2026-11-13 04:59-03",
    mesa: "m1",
    sessao: "S7",
    itens: [["A", 1, 1400]],
    aceitoApos: 30,
    entregueApos: 420,
  });
  await pedido(a, {
    n: 15,
    quando: "2026-11-12 21:30-03",
    mesa: "m2",
    sessao: "S5",
    itens: [["A", 1, 1400]],
    estado: "cancelled",
    cancelPor: "client",
  });

  // um pedido ENTREGUE de outro restaurante, no mesmo período: nunca aparece nos números do Vieiras
  await a.rows(
    `insert into public.orders (restaurant_id, daily_number, table_id, session_id, status, idempotency_key,
        total_cents, created_at, accepted_at, delivered_at)
     values ('22222222-2222-4222-8222-222222222222', 77, 'f0000000-0000-4000-8000-000000000001',
        'f1000000-0000-4000-8000-000000000001', 'delivered', gen_random_uuid(), 1000,
        '2026-11-13 21:00-03', '2026-11-13 21:01-03', '2026-11-13 21:03-03')`,
  );
  await a.rows(
    `insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
     select o.restaurant_id, o.id, 'd0000000-0000-4000-8000-000000000001', 'Cerveja do Outro Bar', 1000, 1
     from public.orders o where o.daily_number = 77`,
  );

  // chamados
  await chamado(a, "m1", "waiter", "2026-11-13 21:00-03", 120);
  await chamado(a, "m2", "waiter", "2026-11-13 22:00-03", 240);
  await chamado(a, "m1", "bill", "2026-11-14 01:30-03", 60);
  await chamado(a, "m2", "bill", "2026-11-14 22:00-03", null);
  await chamado(a, "m1", "waiter", "2026-11-15 05:30-03", 30);

  // DEPOIS das vendas: preço e nome mudam, e a bebida D é arquivada. As vendas passadas não mudam.
  await a.rows("update public.products set price_cents = 1500 where id = $1", [ids.A]);
  await a.rows("update public.products set name = 'Heineken Premium' where id = $1", [ids.B]);
  await a.rows("update public.products set archived_at = now() where id = $1", [ids.D]);

  relatorio = await chamar(DONO_ID, PERIODO[0], PERIODO[1]);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

// ------------------------------------------------------------------------------------------
describe("os números batem com a contagem manual (13 e 14/11)", () => {
  it("o período, o período anterior e os dados do restaurante", () => {
    expect(relatorio.ok).toBe(true);
    expect(relatorio.period).toEqual({
      from: "2026-11-13",
      to: "2026-11-14",
      days: 2,
      previous_from: "2026-11-11",
      previous_to: "2026-11-12",
    });
    expect(relatorio.restaurant).toEqual({
      timezone: "America/Sao_Paulo",
      business_day_cutoff: "05:00",
      cutoff_hour: 5,
      late_after_s: 360,
    });
  });

  it("números do topo: 14 bebidas, R$ 292,50, 6 pedidos, 5 min até entregar, 2 cancelados", () => {
    // bebidas: O1 3 + O2 4 + O3 3 + O4 2 + O9 1 + O10 1 = 14
    // vendas: 4150 + 8900 + 4050 + 9400 + 1400 + 1350 = 29250
    //   celular (qr): O1 4150 + O2 8900 + O4 9400 + O10 1350 = 23800 | balcão (staff): O3 4050 + O9 1400 = 5450
    // pedidos entregues: 6 (4 qr + 2 staff)
    // tempo até entregar: (240 + 420 + 300 + 360 + 200 + 280) / 6 = 1800 / 6 = 300 s
    // cancelados: O5 + O6 = 2 (O7 de teste e O8 pendente não contam)
    expect(relatorio.overview.current).toEqual({
      drinks: 14,
      sales_cents: 29250,
      sales_qr_cents: 23800,
      sales_staff_cents: 5450,
      orders: 6,
      orders_qr: 4,
      orders_staff: 2,
      avg_deliver_s: 300,
      cancelled: 2,
    });
  });

  it("período anterior (11 e 12/11): 4 bebidas, R$ 55,00, 3 pedidos, 5 min, 1 cancelado", () => {
    // bebidas: P1 1 + P2 2 + P3 1 = 4 (P3 foi às 04:59 de sexta: dia 12/11)
    // vendas: 1400 + 2700 + 1400 = 5500 (qr: P1 + P3 = 2800; balcão: P2 = 2700)
    // tempo: (300 + 180 + 420) / 3 = 300 s | cancelados: P4
    expect(relatorio.overview.previous).toEqual({
      drinks: 4,
      sales_cents: 5500,
      sales_qr_cents: 2800,
      sales_staff_cents: 2700,
      orders: 3,
      orders_qr: 2,
      orders_staff: 1,
      avg_deliver_s: 300,
      cancelled: 1,
    });
  });

  it("bebidas por dia: a venda de 1h de sábado conta na sexta; 05:00 e 00:30 de domingo contam no sábado", () => {
    // sexta 13/11: O1 + O2 + O3 (1h de sábado) = 3 + 4 + 3 = 10 bebidas, 4150 + 8900 + 4050 = 17100, 3 pedidos
    // sábado 14/11: O4 + O9 (05:00) + O10 (00:30 de domingo) = 2 + 1 + 1 = 4 bebidas, 9400 + 1400 + 1350 = 12150, 3 pedidos
    expect(relatorio.by_day).toEqual([
      { day: "2026-11-13", drinks: 10, sales_cents: 17100, orders: 3 },
      { day: "2026-11-14", drinks: 4, sales_cents: 12150, orders: 3 },
    ]);
  });

  it("mais vendidas por quantidade e por valor usam o preço e o nome GRAVADOS (não os de hoje)", () => {
    // A Brahma: O1 2 + O2 1 + O4 1 + O9 1 = 5 x 1400 = 7000 (o cadastro agora diz 1500: seria 7500)
    // B Heineken: O1 1 + O3 3 + O10 1 = 5 x 1350 = 6750 (o cadastro agora se chama "Heineken Premium")
    // C Caipivodka: O2 3 x 2500 = 7500 | D Licor importado (ARQUIVADO): O4 1 x 8000 = 8000
    // soma: 7000 + 6750 + 7500 + 8000 = 29250 = vendas
    const resumo = (l: Res[]) => l.map((p) => [p.name, p.quantity, p.value_cents]);
    expect(resumo(relatorio.top_by_quantity)).toEqual([
      ["Brahma 600 ml", 5, 7000], // empate em 5: desempata o valor
      ["Heineken long neck", 5, 6750],
      ["Caipivodka", 3, 7500],
      ["Licor importado", 1, 8000],
    ]);
    expect(resumo(relatorio.top_by_value)).toEqual([
      ["Licor importado", 1, 8000],
      ["Caipivodka", 3, 7500],
      ["Brahma 600 ml", 5, 7000],
      ["Heineken long neck", 5, 6750],
    ]);
    expect(relatorio.top_by_quantity[0].product_id).toBe(ids.A);
    expect(relatorio.top_by_quantity[0]).toHaveProperty("image_thumb_path", null);
  });

  it("menos vendidas: só bebidas NÃO arquivadas, com as que venderam 0 primeiro", () => {
    const menos = relatorio.least_sold as Res[];
    expect(menos).toHaveLength(10);
    // no seed há dezenas de bebidas e só A, B e C venderam: as dez menos vendidas são todas de 0
    expect(menos.every((p) => p.quantity === 0)).toBe(true);
    const nomes = menos.map((p) => p.name);
    expect(nomes).not.toContain("Licor importado"); // arquivada: fora
    for (const vendida of ["Brahma 600 ml", "Heineken Premium", "Caipivodka"]) {
      expect(nomes).not.toContain(vendida);
    }
    // mesmo nome do cadastro (aqui a lista é do cardápio de hoje, não do pedido)
  });

  it("horários de pico: dia da semana do DIA DE OPERAÇÃO e hora do relógio (domingo = 0)", () => {
    // O1 sex hora 20: 3 | O2 sex hora 22: 4 | O3 sáb 01:00 = sexta, hora 1: 3
    // O4 sáb hora 21: 2 | O9 sáb hora 5: 1 | O10 dom 00:30 = sábado, hora 0: 1
    expect(relatorio.by_hour).toEqual([
      { dow: 5, hour: 1, drinks: 3 },
      { dow: 5, hour: 20, drinks: 3 },
      { dow: 5, hour: 22, drinks: 4 },
      { dow: 6, hour: 0, drinks: 1 },
      { dow: 6, hour: 5, drinks: 1 },
      { dow: 6, hour: 21, drinks: 2 },
    ]);
  });

  it("mesas que mais pedem", () => {
    // mesa 1: O1 + O3 + O4 + O10 = 4 pedidos, 2 comandas (S1, S3), 0 fichas, 3 + 3 + 2 + 1 = 9 bebidas, 18950
    // mesa 2: O2 + O9 = 2 pedidos, 1 comanda (S2), 0 fichas, 4 + 1 = 5 bebidas, 10300 (soma 29250)
    expect(relatorio.by_table).toEqual([
      { table_number: 1, orders: 4, sessions: 2, tabs: 0, drinks: 9, value_cents: 18950 },
      { table_number: 2, orders: 2, sessions: 1, tabs: 0, drinks: 5, value_cents: 10300 },
    ]);
  });

  it("por categoria (a bebida arquivada continua na categoria dela)", () => {
    // Cervejas (A + B): 5 + 5 = 10 bebidas, 7000 + 6750 = 13750 | Doses (D): 1, 8000 | Drinks (C): 3, 7500
    const categorias = (relatorio.by_category as Res[]).map((c) => [
      c.name,
      c.drinks,
      c.value_cents,
    ]);
    expect(categorias).toEqual([
      ["Cervejas", 10, 13750],
      ["Doses", 1, 8000],
      ["Drinks", 3, 7500],
    ]);
  });

  it("atendimento: tempos, atrasados e cancelados com motivos", () => {
    // até começar o preparo: (60 + 120 + 30 + 90 + 20 + 40) / 6 = 360 / 6 = 60 s
    // até entregar: 300 s | atrasados (> 360 s): só O2 (420 s); O4 com exatamente 360 s NÃO é atraso
    // cancelados: O5 (cliente, sem motivo) e O6 (balcão, "Bebida acabou")
    expect(relatorio.service).toEqual({
      delivered: 6,
      avg_accept_s: 60,
      avg_deliver_s: 300,
      late: 1,
      late_after_s: 360,
      cancelled: 2,
      cancelled_by_client: 1,
      cancelled_by_staff: 1,
      cancel_reasons: [
        { cancelled_by: "client", reason: null, count: 1 },
        { cancelled_by: "staff", reason: "Bebida acabou", count: 1 },
      ],
    });
  });

  it("ticket médio por pedido e por comanda", () => {
    // por pedido: 29250 / 6 = 4875
    // por comanda: S1 = O1 + O3 = 4150 + 4050 = 8200 | S2 = O2 + O9 = 8900 + 1400 = 10300 |
    //   S3 = O4 + O10 = 9400 + 1350 = 10750 (S6 só tem cancelado, teste e pendente: não conta)
    //   (8200 + 10300 + 10750) / 3 = 29250 / 3 = 9750
    expect(relatorio.ticket).toEqual({
      orders: 6,
      sales_cents: 29250,
      per_order_cents: 4875,
      sessions: 3,
      per_session_cents: 9750,
      tabs: 0,
      per_tab_cents: null,
      avg_tabs_per_session: 0,
      shared_sessions: 0,
    });
  });

  it("relatos de falta (zerados quando não há relatos no período)", () => {
    expect(relatorio.missing_reports).toEqual({
      total: 0,
      open: 0,
      resolved: 0,
      missing_count: 0,
      wrong_item_count: 0,
      avg_resolve_s: null,
      top_products: [],
    });
  });

  it("chamados por tipo e tempo até resolver", () => {
    // garçom: sex 21:00 (120 s) + sex 22:00 (240 s) = 2, resolvidos 2, média 180 s
    // conta: sáb 01:30 (dia 13, 60 s) + sáb 22:00 (aberta) = 2, resolvidos 1, média 60 s
    // o garçom de dom 05:30 é do dia 15: fora
    expect(relatorio.calls).toEqual({
      total: 4,
      open: 1,
      waiter: { count: 2, resolved: 2, avg_resolve_s: 180 },
      bill: { count: 2, resolved: 1, avg_resolve_s: 60 },
    });
  });

  it("as somas cruzadas fecham: produtos = dias = categorias = mesas = origem = total", () => {
    const total = relatorio.overview.current.sales_cents;
    const soma = (l: Res[], campo: string) => l.reduce((t, x) => t + x[campo], 0);
    expect(soma(relatorio.top_by_value, "value_cents")).toBe(total);
    expect(soma(relatorio.by_day, "sales_cents")).toBe(total);
    expect(soma(relatorio.by_category, "value_cents")).toBe(total);
    expect(soma(relatorio.by_table, "value_cents")).toBe(total);
    expect(
      relatorio.overview.current.sales_qr_cents + relatorio.overview.current.sales_staff_cents,
    ).toBe(total);
    expect(soma(relatorio.by_hour, "drinks")).toBe(relatorio.overview.current.drinks);
  });
});

describe("outros períodos e bordas", () => {
  it("um dia só: sábado 14/11 e o dia anterior (sexta) como comparação", async () => {
    const r = await chamar(DONO_ID, "2026-11-14", "2026-11-14");
    expect(r.period).toMatchObject({
      days: 1,
      previous_from: "2026-11-13",
      previous_to: "2026-11-13",
    });
    // sábado: O4 + O9 + O10 = 4 bebidas, 12150, 3 pedidos (3 de sexta no anterior: 10 bebidas, 17100)
    expect(r.overview.current).toMatchObject({
      drinks: 4,
      sales_cents: 12150,
      orders: 3,
      cancelled: 1,
    });
    expect(r.overview.previous).toMatchObject({
      drinks: 10,
      sales_cents: 17100,
      orders: 3,
      cancelled: 1,
    });
    expect(r.by_day).toHaveLength(1);
  });

  it("período sem pedidos: tudo zerado, sem erro, e os dias aparecem com zero", async () => {
    const r = await chamar(DONO_ID, "2026-10-01", "2026-10-03");
    expect(r.ok).toBe(true);
    expect(r.overview.current).toMatchObject({
      drinks: 0,
      sales_cents: 0,
      orders: 0,
      avg_deliver_s: null,
      cancelled: 0,
    });
    expect(r.by_day).toEqual([
      { day: "2026-10-01", drinks: 0, sales_cents: 0, orders: 0 },
      { day: "2026-10-02", drinks: 0, sales_cents: 0, orders: 0 },
      { day: "2026-10-03", drinks: 0, sales_cents: 0, orders: 0 },
    ]);
    expect(r.top_by_quantity).toEqual([]);
    expect(r.by_hour).toEqual([]);
    expect(r.by_table).toEqual([]);
    expect(r.ticket.per_order_cents).toBeNull();
    expect(r.calls).toMatchObject({ total: 0, open: 0 });
    // sem vendas, as menos vendidas são as do cardápio inteiro, todas com 0
    expect((r.least_sold as Res[]).every((p) => p.quantity === 0)).toBe(true);
  });

  it("recusa período inválido, longo demais ou ausente", async () => {
    expect(await chamar(DONO_ID, "2026-11-14", "2026-11-13")).toEqual({
      ok: false,
      code: "periodo_invalido",
    });
    expect(await chamar(DONO_ID, "2025-01-01", "2026-11-13")).toEqual({
      ok: false,
      code: "periodo_longo",
    });
    await db.as({ role: "authenticated", userId: DONO_ID }, async (s) => {
      expect(
        (await s.first<{ r: Res }>("select public.stats_report(null, '2026-11-13') as r"))!.r,
      ).toEqual({
        ok: false,
        code: "parametros_ausentes",
      });
    });
  });

  it("mudar a virada do dia (para 00:00) muda a conta: a venda de 1h de sábado passa para o sábado", async () => {
    const r = await db.as({ role: "postgres" }, async (s) => {
      await s.rows("update public.restaurants set business_day_cutoff = '00:00' where id = $1", [
        VIEIRAS_ID,
      ]);
      await s.rows("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: DONO_ID, role: "authenticated" }),
      ]);
      await s.exec("set local role authenticated");
      return (await s.first<{ r: Res }>(
        "select public.stats_report('2026-11-13', '2026-11-14') as r",
      ))!.r;
    });
    // virada 00:00: O3 (01:00 de sábado) vai para o sábado, O9 (05:00) fica no sábado, O10 (domingo 00:30) vai
    // para o domingo (fora do período 13-14); e P3 (sexta 04:59), que era de quinta, agora é de sexta:
    // sexta = O1 + O2 + P3 = 3 + 4 + 1 = 8 bebidas, 4150 + 8900 + 1400 = 14450, 3 pedidos
    // sábado = O3 + O4 + O9 = 3 + 2 + 1 = 6 bebidas, 4050 + 9400 + 1400 = 14850, 3 pedidos
    expect(r.by_day).toEqual([
      { day: "2026-11-13", drinks: 8, sales_cents: 14450, orders: 3 },
      { day: "2026-11-14", drinks: 6, sales_cents: 14850, orders: 3 },
    ]);
    expect(r.restaurant.business_day_cutoff).toBe("00:00");
  });
});

describe("planilha (stats_export)", () => {
  async function exportar(userId: string, de: string, ate: string): Promise<Res> {
    return db.as({ role: "authenticated", userId }, async (s) => {
      return (await s.first<{ r: Res }>("select public.stats_export($1::date, $2::date) as r", [
        de,
        ate,
      ]))!.r;
    });
  }

  it("uma linha por item vendido, na ordem do pedido, e a soma é exatamente as vendas registradas", async () => {
    const r = await exportar(DONO_ID, ...PERIODO);
    expect(r.ok).toBe(true);
    // itens: O1 2 + O2 2 + O3 1 + O4 2 + O9 1 + O10 1 = 9 linhas (cancelados, teste e pendente ficam de fora)
    expect(r.rows).toHaveLength(9);
    // ordem por hora do pedido: O1 20:00, O2 22:30 (sexta), O3 01:00, O9 05:00, O4 21:00, O10 00:30 (domingo)
    expect((r.rows as Res[]).map((l) => l.order_number)).toEqual([1, 1, 2, 2, 3, 9, 4, 4, 10]);
    expect(r.rows[0]).toEqual({
      order_number: 1,
      day: "2026-11-13",
      created_at_local: "2026-11-13 20:00:00",
      table_number: 1,
      session_code: ids.S1.replaceAll("-", "").slice(0, 6).toUpperCase(),
      tab_label: "Balcão",
      source: "qr",
      product_name: "Brahma 600 ml",
      category: "Cervejas",
      quantity: 2,
      unit_price_cents: 1400,
      total_cents: 2800,
      deliver_s: 240,
    });
    // o item gravado com o nome e o preço do pedido (cadastro hoje: "Heineken Premium", R$ 15,00)
    expect((r.rows as Res[]).map((l) => l.product_name)).toContain("Heineken long neck");
    // 1h de sábado (O3) é da sexta, pelo dia de operação
    expect((r.rows as Res[]).find((l) => l.order_number === 3)).toMatchObject({
      day: "2026-11-13",
      created_at_local: "2026-11-14 01:00:00",
      source: "staff",
    });
    expect((r.rows as Res[]).reduce((t, l) => t + l.total_cents, 0)).toBe(29250);
  });

  it("funcionário e outro restaurante: barrado e isolado; período inválido é recusado", async () => {
    expect(await exportar(BALCAO_ID, ...PERIODO)).toEqual({ ok: false, code: "somente_dono" });
    expect((await exportar(OUTRO_DONO_ID, ...PERIODO)).rows).toHaveLength(1);
    expect(await exportar(DONO_ID, "2026-11-14", "2026-11-13")).toEqual({
      ok: false,
      code: "periodo_invalido",
    });
    await db.as({ role: "anon" }, async (s) => {
      expect((await s.fails("select public.stats_export('2026-11-13', '2026-11-14')")).code).toBe(
        "42501",
      );
    });
  });
});

describe("fichas e relatos de falta em stats_report e stats_export", () => {
  it("calcula ticket por ficha, mesas compartilhadas, top de faltas e rotula session_code/tab_label no export", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const tab1 = (await s.first<{ id: string }>(
        `insert into public.session_tabs (restaurant_id, table_id, session_id, tab_number, label, opened_at, closed_at)
         values ($1, $2, $3, 1, null, '2026-11-13 19:55-03', '2026-11-14 02:00-03') returning id`,
        [VIEIRAS_ID, ids.m1, ids.S1],
      ))!.id;
      const tab2 = (await s.first<{ id: string }>(
        `insert into public.session_tabs (restaurant_id, table_id, session_id, tab_number, label, opened_at, closed_at)
         values ($1, $2, $3, 2, 'Ana', '2026-11-14 00:50-03', '2026-11-14 02:00-03') returning id`,
        [VIEIRAS_ID, ids.m1, ids.S1],
      ))!.id;
      const tab3 = (await s.first<{ id: string }>(
        `insert into public.session_tabs (restaurant_id, table_id, session_id, tab_number, label, opened_at, closed_at)
         values ($1, $2, $3, 1, null, '2026-11-14 20:55-03', '2026-11-15 01:30-03') returning id`,
        [VIEIRAS_ID, ids.m1, ids.S3],
      ))!.id;

      await s.rows(
        "update public.orders set tab_id = $1 where restaurant_id = $2 and daily_number = 1",
        [tab1, VIEIRAS_ID],
      );
      await s.rows(
        "update public.orders set tab_id = $1 where restaurant_id = $2 and daily_number = 3",
        [tab2, VIEIRAS_ID],
      );
      await s.rows(
        "update public.orders set tab_id = $1 where restaurant_id = $2 and daily_number = 4",
        [tab3, VIEIRAS_ID],
      );

      const o1ItemA = (await s.first<{ id: string; order_id: string }>(
        `select oi.id, oi.order_id
         from public.order_items oi
         join public.orders o on o.id = oi.order_id
         where o.restaurant_id = $1 and o.daily_number = 1 and oi.product_id = $2`,
        [VIEIRAS_ID, ids.A],
      ))!;
      const o2ItemC = (await s.first<{ id: string; order_id: string }>(
        `select oi.id, oi.order_id
         from public.order_items oi
         join public.orders o on o.id = oi.order_id
         where o.restaurant_id = $1 and o.daily_number = 2 and oi.product_id = $2`,
        [VIEIRAS_ID, ids.C],
      ))!;
      const o7ItemA = (await s.first<{ id: string; order_id: string }>(
        `select oi.id, oi.order_id
         from public.order_items oi
         join public.orders o on o.id = oi.order_id
         where o.restaurant_id = $1 and o.daily_number = 7`,
        [VIEIRAS_ID],
      ))!;

      // falta resolvida em 120s (no período, pedido O1)
      await s.rows(
        `insert into public.missing_item_reports
           (restaurant_id, order_id, order_item_id, table_id, session_id, tab_id, client_id,
            missing_quantity, reason, status, created_at, resolved_at)
         values ($1, $2, $3, $4, $5, $6, gen_random_uuid(), 2, 'missing', 'resolved',
                 '2026-11-13 20:10-03', '2026-11-13 20:12-03')`,
        [VIEIRAS_ID, o1ItemA.order_id, o1ItemA.id, ids.m1, ids.S1, tab1],
      );
      // item errado em aberto (no período, pedido O2)
      await s.rows(
        `insert into public.missing_item_reports
           (restaurant_id, order_id, order_item_id, table_id, session_id, tab_id, client_id,
            missing_quantity, reason, status, created_at)
         values ($1, $2, $3, $4, $5, null, gen_random_uuid(), 1, 'wrong_item', 'open',
                 '2026-11-13 22:40-03')`,
        [VIEIRAS_ID, o2ItemC.order_id, o2ItemC.id, ids.m2, ids.S2],
      );
      // pedido de teste (ignorado) e relato fora do período (ignorado)
      await s.rows(
        `insert into public.missing_item_reports
           (restaurant_id, order_id, order_item_id, table_id, session_id, client_id,
            missing_quantity, reason, status, created_at)
         values ($1, $2, $3, $4, $5, gen_random_uuid(), 1, 'missing', 'open', '2026-11-14 22:05-03')`,
        [VIEIRAS_ID, o7ItemA.order_id, o7ItemA.id, ids.m2, ids.S6],
      );
      await s.rows(
        `insert into public.missing_item_reports
           (restaurant_id, order_id, order_item_id, table_id, session_id, client_id,
            missing_quantity, reason, status, created_at)
         values ($1, $2, $3, $4, $5, gen_random_uuid(), 1, 'missing', 'open', '2026-11-15 05:00-03')`,
        [VIEIRAS_ID, o1ItemA.order_id, o1ItemA.id, ids.m1, ids.S1],
      );

      await s.exec("set local role authenticated");
      await s.rows("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: DONO_ID, role: "authenticated" }),
      ]);

      const rep = (await s.first<{ r: Res }>(
        "select public.stats_report($1::date, $2::date) as r",
        [...PERIODO],
      ))!.r;
      expect(rep.ticket).toEqual({
        orders: 6,
        sales_cents: 29250,
        per_order_cents: 4875,
        sessions: 3,
        per_session_cents: 9750,
        tabs: 3,
        per_tab_cents: 5867, // round((4150 + 4050 + 9400) / 3)
        avg_tabs_per_session: 1,
        shared_sessions: 1, // S1 tem tab1 e tab2
      });
      expect(rep.by_table).toEqual([
        { table_number: 1, orders: 4, sessions: 2, tabs: 3, drinks: 9, value_cents: 18950 },
        { table_number: 2, orders: 2, sessions: 1, tabs: 0, drinks: 5, value_cents: 10300 },
      ]);
      expect(rep.missing_reports).toEqual({
        total: 2,
        open: 1,
        resolved: 1,
        missing_count: 1,
        wrong_item_count: 1,
        avg_resolve_s: 120,
        top_products: [
          expect.objectContaining({
            product_id: ids.A,
            name: "Brahma 600 ml",
            reports: 1,
            missing_quantity: 2,
          }),
          expect.objectContaining({
            product_id: ids.C,
            name: "Caipivodka",
            reports: 1,
            missing_quantity: 1,
          }),
        ],
      });

      const exp = (await s.first<{ r: Res }>(
        "select public.stats_export($1::date, $2::date) as r",
        [...PERIODO],
      ))!.r;
      const porPedido = (n: number) => (exp.rows as Res[]).find((row) => row.order_number === n)!;
      expect(porPedido(1)).toMatchObject({
        session_code: ids.S1.replaceAll("-", "").slice(0, 6).toUpperCase(),
        tab_label: "Ficha 1",
      });
      expect(porPedido(3)).toMatchObject({
        session_code: ids.S1.replaceAll("-", "").slice(0, 6).toUpperCase(),
        tab_label: "Ficha 2 (Ana)",
      });
      expect(porPedido(2)).toMatchObject({
        session_code: ids.S2.replaceAll("-", "").slice(0, 6).toUpperCase(),
        tab_label: "Balcão",
      });
    });
  });
});

describe("quem pode ver as estatísticas", () => {
  it("o dono do Vieiras vê; o funcionário recebe somente_dono", async () => {
    expect((await chamar(DONO_ID, ...PERIODO)).ok).toBe(true);
    expect(await chamar(BALCAO_ID, ...PERIODO)).toEqual({ ok: false, code: "somente_dono" });
  });

  it("o funcionário e o dono de outro restaurante: o funcionário é barrado e o dono só vê o dele", async () => {
    expect(await chamar(OUTRO_FUNC_ID, ...PERIODO)).toEqual({ ok: false, code: "somente_dono" });
    const outro = await chamar(OUTRO_DONO_ID, ...PERIODO);
    // o pedido entregue do Outro Bar (1 cerveja de R$ 10,00, 3 min) é o único que ele enxerga
    expect(outro.overview.current).toMatchObject({
      drinks: 1,
      sales_cents: 1000,
      orders: 1,
      avg_deliver_s: 180,
    });
    expect((outro.top_by_quantity as Res[]).map((p) => p.name)).toEqual(["Cerveja do Outro Bar"]);
    expect((outro.least_sold as Res[]).map((p) => p.name)).toEqual(["Cerveja do Outro Bar"]);
    // e o Vieiras nunca enxerga o dele (os números do Vieiras acima não mudaram)
    expect(relatorio.overview.current.orders).toBe(6);
  });

  it("dono desativado recebe sem_permissao", async () => {
    const r = await db.as({ role: "postgres" }, async (s) => {
      await s.rows("update public.profiles set active = false where id = $1", [DONO_ID]);
      await s.rows("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: DONO_ID, role: "authenticated" }),
      ]);
      await s.exec("set local role authenticated");
      return (await s.first<{ r: Res }>(
        "select public.stats_report('2026-11-13', '2026-11-14') as r",
      ))!.r;
    });
    expect(r).toEqual({ ok: false, code: "sem_permissao" });
  });

  it("anon e service_role não executam a função (permission denied); as internas também não", async () => {
    for (const quem of ["anon", "service_role"] as const) {
      await db.as({ role: quem }, async (s) => {
        const erro = await s.fails("select public.stats_report('2026-11-13', '2026-11-14')");
        expect(erro.code, quem).toBe("42501");
      });
    }
    await db.as({ role: "authenticated", userId: DONO_ID }, async (s) => {
      const erro = await s.fails(
        "select private.stats_numeros('11111111-1111-4111-8111-111111111111', '2026-11-13', '2026-11-14')",
      );
      expect(erro.code).toBe("42501");
    });
    const publica = await db.admin.first<{ n: number }>(
      `select count(*)::int as n from pg_proc p where p.proname = 'stats_report'
         and (has_function_privilege('public', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'))`,
    );
    expect(publica!.n).toBe(0);
  });
});
