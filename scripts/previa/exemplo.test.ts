/* eslint-disable @typescript-eslint/no-explicit-any -- jsonb do banco, conferido campo a campo nos testes */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resultadoDaPlanilhaSchema } from "@/lib/estatisticas/contratos";
import { BOM, COLUNAS, montarCsv } from "@/lib/estatisticas/csv";
import { BancoPrevia } from "./banco.mts";
import { DIAS_DE_EXEMPLO, gerarPedidosDeExemplo } from "./exemplo.mts";

/**
 * O botão "Gerar 30 dias de pedidos de exemplo" da prévia: determinístico, sem duplicar, sem apagar
 * pedido real, e o que ele grava aparece certo nas estatísticas.
 */

let banco: BancoPrevia;

beforeAll(async () => {
  banco = await BancoPrevia.abrir();
}, 120_000);
afterAll(async () => {
  await banco?.fechar();
});

const contar = (sql: string) =>
  banco.admin(async (q) => Number((await q.query<{ n: number }>(sql)).rows[0].n));

// 20:00 em São Paulo, quinta 19/11/2026 (o "hoje" da prévia nos testes)
const NOITE = new Date("2026-11-19T23:00:00Z");

describe("gerar pedidos de exemplo", () => {
  it("grava 30 dias de pedidos, itens, comandas, cancelados, testes e chamados", async () => {
    const r = await gerarPedidosDeExemplo(banco, { agora: NOITE });
    expect(r.dias).toBe(DIAS_DE_EXEMPLO);
    expect(r.pedidos).toBeGreaterThan(250);
    expect(r.entregues + r.cancelados).toBe(r.pedidos);
    expect(r.cancelados).toBeGreaterThan(5);
    expect(r.cancelados).toBeLessThan(r.pedidos * 0.15);
    expect(r.testes).toBeGreaterThan(3);
    expect(r.chamados).toBeGreaterThan(50);
    expect(r.fichas).toBeGreaterThan(r.comandas);
    expect(r.faltas).toBeGreaterThan(0);

    expect(await contar("select count(*) as n from public.orders where source <> 'test'")).toBe(
      r.pedidos,
    );
    expect(await contar("select count(*) as n from public.orders where source = 'test'")).toBe(
      r.testes,
    );
    expect(await contar("select count(*) as n from public.order_items")).toBe(r.itens);
    expect(await contar("select count(*) as n from public.session_tabs")).toBe(r.fichas);
    expect(await contar("select count(*) as n from public.missing_item_reports")).toBe(r.faltas);
    expect(await contar("select count(*) as n from public.service_calls")).toBe(r.chamados);
    // todos os dias têm movimento, e o dia de operação de hoje (quinta) também
    expect(
      await contar(
        "select count(distinct business_day) as n from public.orders where source <> 'test'",
      ),
    ).toBe(DIAS_DE_EXEMPLO);
    expect(
      await contar("select count(*) as n from public.orders where business_day = '2026-11-19'"),
    ).toBeGreaterThan(0);
    // nada em estado aberto, nada no futuro, nada de comanda ou ficha aberta, nem falta aberta
    expect(
      await contar(
        "select count(*) as n from public.orders where status in ('pending', 'preparing')",
      ),
    ).toBe(0);
    expect(
      await contar(
        `select count(*) as n from public.orders where coalesce(delivered_at, cancelled_at) > '${NOITE.toISOString()}'`,
      ),
    ).toBe(0);
    expect(
      await contar("select count(*) as n from public.table_sessions where closed_at is null"),
    ).toBe(0);
    expect(
      await contar("select count(*) as n from public.session_tabs where closed_at is null"),
    ).toBe(0);
    expect(
      await contar("select count(*) as n from public.missing_item_reports where status = 'open'"),
    ).toBe(0);
  });

  it("é determinístico e não duplica: rodar de novo dá exatamente o mesmo histórico", async () => {
    const impressao = () =>
      banco.admin(async (q) => {
        const { rows } = await q.query<{ h: string }>(
          `select md5(string_agg(o.daily_number::text || o.created_at::text || o.total_cents::text
                                 || o.status::text || coalesce(o.delivered_at::text, ''),
                                 '|' order by o.id)) as h
             from public.orders o`,
        );
        return rows[0].h;
      });
    const antes = await impressao();
    const primeiro = await contar("select count(*) as n from public.orders");
    const fichasAntes = await contar("select count(*) as n from public.session_tabs");
    const faltasAntes = await contar("select count(*) as n from public.missing_item_reports");
    const resumo = await gerarPedidosDeExemplo(banco, { agora: NOITE });
    expect(await contar("select count(*) as n from public.orders")).toBe(primeiro);
    expect(await contar("select count(*) as n from public.session_tabs")).toBe(fichasAntes);
    expect(await contar("select count(*) as n from public.missing_item_reports")).toBe(faltasAntes);
    expect(resumo.pedidos + resumo.testes).toBe(primeiro);
    expect(await impressao()).toBe(antes);
  });

  it("os números do dia são sequenciais, sem repetir, e o contador fica depois do último", async () => {
    expect(
      await contar(`select count(*) as n from (
        select business_day, count(*) c, max(daily_number) m
          from public.orders where source <> 'test' group by business_day) x where x.c <> x.m`),
    ).toBe(0);
    expect(
      await contar(`select count(*) as n from private.order_counters c
        where c.last_number <> (select max(daily_number) from public.orders o
          where o.business_day = c.business_day and o.source <> 'test')`),
    ).toBe(0);
  });

  it("não apaga os pedidos reais e numera os de exemplo depois deles", async () => {
    await banco.admin(async (q) => {
      const mesa = (
        await q.query<{ id: string }>(
          "select id from public.tables where number = 5 and restaurant_id = (select id from public.restaurants limit 1)",
        )
      ).rows[0].id;
      const sessao = (
        await q.query<{ id: string }>(
          "insert into public.table_sessions (restaurant_id, table_id) select restaurant_id, id from public.tables where id = $1 returning id",
          [mesa],
        )
      ).rows[0].id;
      await q.query(
        `insert into public.orders (restaurant_id, daily_number, table_id, session_id, status, source, idempotency_key, total_cents, created_at)
         select restaurant_id, 99, id, $2::uuid, 'pending', 'qr', gen_random_uuid(), 1400, '2026-11-19 19:00-03'
           from public.tables where id = $1`,
        [mesa, sessao],
      );
    });
    // o pedido real do dia 19 é o nº 99: o exemplo desse dia recomeça depois dele
    await gerarPedidosDeExemplo(banco, { agora: NOITE });
    expect(
      await contar(
        "select count(*) as n from public.orders where status = 'pending' and id::text not like 'e5e5e5e5-%'",
      ),
    ).toBe(1);
    expect(
      await contar(
        "select min(daily_number) as n from public.orders where business_day = '2026-11-19' and source <> 'test' and id::text like 'e5e5e5e5-%'",
      ),
    ).toBe(100);
  });

  it("de manhã o 'hoje' também tem movimento (almoço), e à 1h da manhã o hoje é o dia anterior", async () => {
    // 09:00 de quinta (12:00 UTC): hoje = 19/11, ainda sem noite: almoço
    await gerarPedidosDeExemplo(banco, { agora: new Date("2026-11-19T15:00:00Z") });
    expect(
      await contar(
        "select count(*) as n from public.orders where business_day = '2026-11-19' and source <> 'test' and id::text like 'e5e5e5e5-%'",
      ),
    ).toBeGreaterThan(0);
    // 01:00 de sexta 20/11 (04:00 UTC): o dia de operação ainda é quinta 19/11
    const r = await gerarPedidosDeExemplo(banco, { agora: new Date("2026-11-20T04:00:00Z") });
    expect(r.dias).toBe(DIAS_DE_EXEMPLO);
    expect(
      await contar(
        "select count(*) as n from public.orders where business_day = '2026-11-20' and id::text like 'e5e5e5e5-%'",
      ),
    ).toBe(0);
  });

  it("as estatísticas do dono batem com a contagem direta nos pedidos de exemplo", async () => {
    const resumo = await gerarPedidosDeExemplo(banco, { agora: NOITE });
    const dono = await banco.admin(
      async (q) =>
        (
          await q.query<{ id: string }>(
            "select id from public.profiles where role = 'owner' limit 1",
          )
        ).rows[0].id,
    );
    const relatorio = await banco.comoAtor(
      { papel: "authenticated", claims: { sub: dono, role: "authenticated" } },
      async (q) =>
        (
          await q.query<{ r: Record<string, any> }>(
            "select public.stats_report('2026-10-21', '2026-11-19') as r",
          )
        ).rows[0].r,
    );
    expect(relatorio.ok).toBe(true);
    const direto = await banco.admin(async (q) => {
      const { rows } = await q.query<{
        pedidos: number;
        bebidas: number;
        vendas: number;
        cancelados: number;
      }>(
        `select count(*) filter (where o.status = 'delivered')::int as pedidos,
                coalesce(sum(i.q) filter (where o.status = 'delivered'), 0)::int as bebidas,
                coalesce(sum(i.v) filter (where o.status = 'delivered'), 0)::int as vendas,
                count(*) filter (where o.status = 'cancelled')::int as cancelados
           from public.orders o
           left join lateral (select sum(quantity) q, sum(quantity * unit_price_cents) v
                                from public.order_items where order_id = o.id) i on true
          where o.source <> 'test' and o.business_day between '2026-10-21' and '2026-11-19'`,
      );
      return rows[0];
    });
    const atual = relatorio.overview.current;
    expect(atual.orders).toBe(direto.pedidos);
    expect(atual.drinks).toBe(direto.bebidas);
    expect(atual.sales_cents).toBe(direto.vendas);
    expect(atual.cancelled).toBe(direto.cancelados);
    expect(relatorio.by_day).toHaveLength(30);
    expect(relatorio.by_day.every((d: { orders: number }) => d.orders > 0)).toBe(true);
    // um quarto do cardápio nunca vende: as menos vendidas começam pelos zeros, em ordem crescente
    const menos = relatorio.least_sold as { quantity: number }[];
    expect(menos.filter((p) => p.quantity === 0).length).toBeGreaterThanOrEqual(4);
    expect(menos.map((p) => p.quantity)).toEqual(
      [...menos.map((p) => p.quantity)].sort((a, b) => a - b),
    );
    expect(relatorio.top_by_quantity).toHaveLength(10);
    expect(relatorio.calls.total).toBeGreaterThan(50);
    expect(relatorio.by_hour.length).toBeGreaterThan(20);
    // o horário de pico é à noite, não de madrugada
    const pico = [...relatorio.by_hour].sort(
      (a: { drinks: number }, b: { drinks: number }) => b.drinks - a.drinks,
    )[0];
    expect([20, 21, 22, 23]).toContain(pico.hour);

    // fichas por celular e avisos de falta no relatório
    expect(relatorio.ticket.tabs).toBeGreaterThan(0);
    expect(relatorio.ticket.per_tab_cents).toBeGreaterThan(0);
    expect(relatorio.ticket.avg_tabs_per_session).toBeGreaterThan(1);
    expect(relatorio.ticket.shared_sessions).toBeGreaterThan(0);
    expect((relatorio.by_table as { tabs: number }[]).some((m) => m.tabs > 0)).toBe(true);
    expect(relatorio.missing_reports.total).toBe(resumo.faltas);
    expect(relatorio.missing_reports.open).toBe(0);
    expect(relatorio.missing_reports.top_products.length).toBeGreaterThan(0);

    // exportação CSV inclui Comanda e Ficha sem expor UUID de client_id
    const exportadoRaw = await banco.comoAtor(
      { papel: "authenticated", claims: { sub: dono, role: "authenticated" } },
      async (q) =>
        (
          await q.query<{ r: unknown }>(
            "select public.stats_export('2026-10-21', '2026-11-19') as r",
          )
        ).rows[0].r,
    );
    const exportado = resultadoDaPlanilhaSchema.parse(exportadoRaw);
    expect(exportado.ok).toBe(true);
    if (!exportado.ok) throw new Error("stats_export recusado");

    const csv = montarCsv(exportado.rows);
    const linhas = csv.slice(BOM.length).split("\r\n").filter(Boolean);
    const cabecalho = linhas[0].split(";");
    expect(cabecalho).toEqual([...COLUNAS]);
    expect(cabecalho).toContain("Comanda");
    expect(cabecalho).toContain("Ficha");

    const idxComanda = cabecalho.indexOf("Comanda");
    const idxFicha = cabecalho.indexOf("Ficha");
    const comandasCsv = linhas.slice(1).map((l) => l.split(";")[idxComanda]);
    const fichasCsv = linhas.slice(1).map((l) => l.split(";")[idxFicha]);
    expect(comandasCsv.every((c) => /^#[0-9A-F]{6}$/.test(c))).toBe(true);
    expect(fichasCsv.some((f) => /^Ficha \d+$/.test(f))).toBe(true);
    expect(fichasCsv.some((f) => /^Ficha \d+ \(.+\)$/.test(f))).toBe(true);
    expect(fichasCsv.some((f) => f === "Balcão")).toBe(true);
    expect(csv).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});
