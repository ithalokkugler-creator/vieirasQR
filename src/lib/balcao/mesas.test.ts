import { describe, expect, it } from "vitest";
import { chamado, comanda, historico, iso, mesa, pedido, uuid } from "../../../tests/apoio/balcao";
import type { PanelMissingReport, PanelSessionTab } from "./contratos";
import {
  comandaDaMesa,
  contarMesasPorFiltro,
  estadoDaMesa,
  filtrarMesas,
  linhasDeMesas,
  mesasAtivasPorPrioridade,
  ROTULO_ESTADO_MESA,
  type LinhaDaMesa,
} from "./mesas";

const T0 = Date.parse("2026-11-18T22:00:00Z");

function falta(sobrescrever: Partial<PanelMissingReport> = {}): PanelMissingReport {
  return {
    id: uuid(),
    order_public_id: uuid(),
    daily_number: 1,
    order_item_id: uuid(),
    product_id: uuid(),
    product_name: "Chope Brahma",
    unit_price_cents: 1400,
    ordered_quantity: 2,
    missing_quantity: 1,
    reason: "missing",
    note: null,
    table_id: uuid(),
    table_number: 12,
    session_id: uuid(),
    tab_id: null,
    tab_number: null,
    tab_label: null,
    created_at: iso(T0),
    ...sobrescrever,
  };
}

function ficha(sobrescrever: Partial<PanelSessionTab> = {}): PanelSessionTab {
  return {
    id: uuid(),
    tab_number: 1,
    label: null,
    opened_at: iso(T0),
    closed_at: null,
    orders_count: 1,
    open_orders: 0,
    total_cents: 1400,
    ...sobrescrever,
  };
}

describe("estado da mesa", () => {
  const base = { chamados: 0, pendentes: 0, emPreparo: 0, bloqueada: false, temComanda: false };

  it("livre, ocupada, pedido novo, em preparo, chamando, faltando e bloqueada", () => {
    expect(estadoDaMesa(base)).toBe("livre");
    expect(estadoDaMesa({ ...base, temComanda: true })).toBe("ocupada");
    expect(estadoDaMesa({ ...base, temComanda: true, pendentes: 1 })).toBe("novo");
    expect(estadoDaMesa({ ...base, temComanda: true, emPreparo: 2 })).toBe("em_preparo");
    expect(estadoDaMesa({ ...base, chamados: 1 })).toBe("chamando");
    expect(estadoDaMesa({ ...base, faltas: 1 })).toBe("faltando");
    expect(estadoDaMesa({ ...base, bloqueada: true })).toBe("bloqueada");
  });

  it("o que pede ação ganha: faltando > chamando > novo > em preparo > bloqueada > ocupada", () => {
    const tudo = {
      faltas: 1,
      chamados: 1,
      pendentes: 1,
      emPreparo: 1,
      bloqueada: true,
      temComanda: true,
    };
    expect(estadoDaMesa(tudo)).toBe("faltando");
    expect(estadoDaMesa({ ...tudo, faltas: 0 })).toBe("chamando");
    expect(estadoDaMesa({ ...tudo, faltas: 0, chamados: 0 })).toBe("novo");
    expect(estadoDaMesa({ ...tudo, faltas: 0, chamados: 0, pendentes: 0 })).toBe("em_preparo");
    expect(estadoDaMesa({ ...tudo, faltas: 0, chamados: 0, pendentes: 0, emPreparo: 0 })).toBe(
      "bloqueada",
    );
    expect(
      estadoDaMesa({
        ...tudo,
        faltas: 0,
        chamados: 0,
        pendentes: 0,
        emPreparo: 0,
        bloqueada: false,
      }),
    ).toBe("ocupada");
  });

  it("todo estado tem uma palavra (a cor nunca vem sozinha)", () => {
    expect(ROTULO_ESTADO_MESA.faltando).toBe("ITEM FALTANDO");
    expect(Object.values(ROTULO_ESTADO_MESA).every((r) => r.length > 0)).toBe(true);
  });
});

describe("linhas das mesas", () => {
  it("só mesas ativas, por número, com tempo e total da comanda", () => {
    const m12 = mesa({
      number: 12,
      session: comanda({ abertaEmMs: T0 - 600_000, total_cents: 4200 }),
    });
    const m3 = mesa({ number: 3 });
    const inativa = mesa({ number: 99, active: false });
    const linhas = linhasDeMesas({
      tables: [m12, inativa, m3],
      orders: [],
      service_calls: [],
    });
    expect(linhas.map((l) => l.numero)).toEqual([3, 12]);
    expect(linhas[0]).toMatchObject({
      estado: "livre",
      abertaEm: null,
      totalCents: null,
      faltas: 0,
      fichasAbertas: 0,
    });
    expect(linhas[1]).toMatchObject({ estado: "ocupada", totalCents: 4200 });
    expect(linhas[1].abertaEm).toBe(iso(T0 - 600_000));
  });

  it("conta pedidos abertos, chamados, faltas e fichas abertas de cada mesa", () => {
    const f1 = ficha({ tab_number: 1, closed_at: null });
    const f2 = ficha({ tab_number: 2, closed_at: iso(T0 - 10_000) });
    const f3 = ficha({ tab_number: 3, closed_at: null });
    const m = mesa({ number: 7, session: comanda({ tabs: [f1, f2, f3] }) });
    const outra = mesa({ number: 8 });
    const comFalta = mesa({ number: 9, session: comanda() });
    const linhas = linhasDeMesas({
      tables: [m, outra, comFalta],
      orders: [
        pedido({ table_id: m.id, table_number: 7 }),
        pedido({ table_id: m.id, table_number: 7, status: "preparing" }),
      ],
      service_calls: [
        chamado({ table_id: outra.id, table_number: 8 }),
        chamado({ table_id: comFalta.id, table_number: 9 }),
      ],
      missing_reports: [falta({ table_id: comFalta.id, table_number: 9 })],
    });
    expect(linhas[0]).toMatchObject({
      numero: 7,
      estado: "novo",
      pedidosAbertos: 2,
      faltas: 0,
      fichasAbertas: 2,
    });
    expect(linhas[1]).toMatchObject({ numero: 8, estado: "chamando", chamados: 1, faltas: 0 });
    expect(linhas[2]).toMatchObject({ numero: 9, estado: "faltando", chamados: 1, faltas: 1 });
  });

  it("mesa bloqueada com comanda mostra o selo mesmo quando o estado é outro", () => {
    const m = mesa({ ordering_blocked: true, session: comanda() });
    const [linha] = linhasDeMesas({
      tables: [m],
      orders: [pedido({ table_id: m.id })],
      service_calls: [],
    });
    expect(linha.estado).toBe("novo");
    expect(linha.bloqueada).toBe(true);
  });
});

describe("comanda da mesa", () => {
  it("pedidos abertos, encerrados desta comanda (fallback por abertura), chamados, faltas e fichas", () => {
    const ficha2 = ficha({ tab_number: 2, label: "Ana" });
    const ficha1 = ficha({ tab_number: 1, label: "João" });
    const m = mesa({
      number: 12,
      session: comanda({ abertaEmMs: T0 - 1_800_000, tabs: [ficha2, ficha1] }),
    });
    const antiga = historico({ table_number: 12, created_at: iso(T0 - 7_200_000) }); // comanda anterior
    const desta = historico({ table_number: 12, created_at: iso(T0 - 900_000) });
    const deOutra = historico({ table_number: 5, created_at: iso(T0 - 900_000) });
    const aberto = pedido({ table_id: m.id, table_number: 12, criadoEmMs: T0 - 60_000 });
    const faltaNova = falta({ table_id: m.id, created_at: iso(T0 - 10_000) });
    const faltaAntiga = falta({ table_id: m.id, created_at: iso(T0 - 30_000) });
    const resultado = comandaDaMesa(
      {
        tables: [m],
        orders: [aberto, pedido({ table_id: uuid() })],
        history: [desta, antiga, deOutra],
        service_calls: [chamado({ table_id: m.id }), chamado({ table_id: uuid() })],
        missing_reports: [faltaNova, faltaAntiga, falta({ table_id: uuid() })],
      },
      m.id,
    );
    expect(resultado.abertos).toEqual([aberto]);
    expect(resultado.encerrados).toEqual([desta]);
    expect(resultado.chamados).toHaveLength(1);
    expect(resultado.faltas).toEqual([faltaAntiga, faltaNova]);
    expect(resultado.fichas).toEqual([ficha1, ficha2]);
  });

  it("com session_id no histórico, filtra exatamente pela comanda atual", () => {
    const sessaoAtual = comanda({ abertaEmMs: T0 - 1_800_000 });
    const outraSessao = uuid();
    const m = mesa({ number: 12, session: sessaoAtual });
    const daSessaoAtual = historico({
      table_number: 12,
      session_id: sessaoAtual.id,
      created_at: iso(T0 - 2_000_000),
    });
    const deSessaoAnterior = historico({
      table_number: 12,
      session_id: outraSessao,
      created_at: iso(T0 - 900_000),
    });
    const resultado = comandaDaMesa(
      {
        tables: [m],
        orders: [],
        history: [daSessaoAtual, deSessaoAnterior],
        service_calls: [],
      },
      m.id,
    );
    expect(resultado.encerrados).toEqual([daSessaoAtual]);
  });

  it("mesa sem comanda aberta: só os pedidos abertos, nada do histórico e sem fichas", () => {
    const m = mesa({ number: 12 });
    const resultado = comandaDaMesa(
      { tables: [m], orders: [], history: [historico({ table_number: 12 })], service_calls: [] },
      m.id,
    );
    expect(resultado.encerrados).toEqual([]);
    expect(resultado.faltas).toEqual([]);
    expect(resultado.fichas).toEqual([]);
  });
});

describe("filtros, busca e prioridade das mesas", () => {
  function linha(numero: number, estado: LinhaDaMesa["estado"]): LinhaDaMesa {
    return {
      id: uuid(),
      numero,
      estado,
      bloqueada: estado === "bloqueada",
      abertaEm: estado === "livre" ? null : iso(T0 - 600_000),
      totalCents: estado === "livre" ? null : 2800,
      pedidosAbertos: estado === "novo" || estado === "em_preparo" ? 1 : 0,
      chamados: estado === "chamando" ? 1 : 0,
      faltas: estado === "faltando" ? 1 : 0,
      fichasAbertas: 0,
    };
  }

  const amostra: LinhaDaMesa[] = [
    linha(1, "livre"),
    linha(2, "ocupada"),
    linha(10, "novo"),
    linha(11, "em_preparo"),
    linha(12, "chamando"),
    linha(13, "faltando"),
    linha(14, "bloqueada"),
    linha(20, "livre"),
  ];

  it("conta corretamente cada filtro", () => {
    expect(contarMesasPorFiltro(amostra)).toEqual({
      todas: 8,
      atencao: 5,
      ocupadas: 6,
      livres: 2,
    });
  });

  it("filtra por categoria e busca numérica por prefixo", () => {
    expect(filtrarMesas(amostra, "todas").map((l) => l.numero)).toEqual([
      1, 2, 10, 11, 12, 13, 14, 20,
    ]);
    expect(filtrarMesas(amostra, "atencao").map((l) => l.numero)).toEqual([10, 11, 12, 13, 14]);
    expect(filtrarMesas(amostra, "ocupadas").map((l) => l.numero)).toEqual([2, 10, 11, 12, 13, 14]);
    expect(filtrarMesas(amostra, "livres").map((l) => l.numero)).toEqual([1, 20]);

    expect(filtrarMesas(amostra, "todas", "1").map((l) => l.numero)).toEqual([
      1, 10, 11, 12, 13, 14,
    ]);
    expect(filtrarMesas(amostra, "ocupadas", "Mesa 1").map((l) => l.numero)).toEqual([
      10, 11, 12, 13, 14,
    ]);
    expect(filtrarMesas(amostra, "livres", "2").map((l) => l.numero)).toEqual([20]);
    expect(filtrarMesas(amostra, "todas", "abc").map((l) => l.numero)).toHaveLength(8);
  });

  it("ordena mesas não livres por urgência do estado e depois por número", () => {
    const baguncadas: LinhaDaMesa[] = [
      linha(1, "livre"),
      linha(9, "ocupada"),
      linha(3, "ocupada"),
      linha(8, "bloqueada"),
      linha(7, "em_preparo"),
      linha(6, "novo"),
      linha(5, "chamando"),
      linha(4, "faltando"),
      linha(2, "faltando"),
    ];
    expect(mesasAtivasPorPrioridade(baguncadas).map((l) => `${l.numero}:${l.estado}`)).toEqual([
      "2:faltando",
      "4:faltando",
      "5:chamando",
      "6:novo",
      "7:em_preparo",
      "8:bloqueada",
      "3:ocupada",
      "9:ocupada",
    ]);
  });
});
