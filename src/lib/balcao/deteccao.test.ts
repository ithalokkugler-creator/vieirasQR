import { describe, expect, it } from "vitest";
import { chamado, iso, pedido, retrato, uuid } from "../../../tests/apoio/balcao";
import type { PanelMissingReport } from "./contratos";
import {
  analisarFila,
  entradaDoSom,
  esperaEmSegundos,
  faixaDeEspera,
  sinaisIguais,
} from "./deteccao";
import { criarRelogioServidor, parseInstante } from "./relogio";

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

describe("parseInstante", () => {
  it("aceita microssegundos do Postgres, frações curtas e fuso", () => {
    expect(parseInstante("2026-11-18T22:00:00.123456+00:00")).toBe(T0 + 123);
    expect(parseInstante("2026-11-18T22:00:00.5+00:00")).toBe(T0 + 500);
    expect(parseInstante("2026-11-18T22:00:00.12+00:00")).toBe(T0 + 120);
    expect(parseInstante("2026-11-18T19:00:00-03:00")).toBe(T0);
    expect(parseInstante("2026-11-18T22:00:00Z")).toBe(T0);
    expect(Number.isNaN(parseInstante("ontem"))).toBe(true);
  });
});

describe("relógio do servidor", () => {
  it("usa server_time + relógio monotônico, nunca o relógio do computador", () => {
    let mono = 5_000;
    const relogio = criarRelogioServidor(() => mono);
    expect(relogio.agoraMs()).toBeNull();
    expect(relogio.sincronizar("2026-11-18T22:00:00+00:00", 5_000)).toBe(true);
    expect(relogio.agoraMs()).toBe(T0);
    mono += 90_000; // 90 s depois
    expect(relogio.agoraMs()).toBe(T0 + 90_000);
    // o relógio do computador (Date.now) é irrelevante
    const antes = Date.now;
    Date.now = () => 0;
    try {
      expect(relogio.agoraMs()).toBe(T0 + 90_000);
    } finally {
      Date.now = antes;
    }
  });

  it("monotônico que recua não faz o tempo andar para trás", () => {
    let mono = 100;
    const relogio = criarRelogioServidor(() => mono);
    relogio.sincronizar("2026-11-18T22:00:00+00:00", 100);
    mono = 50;
    expect(relogio.agoraMs()).toBe(T0);
  });

  it("server_time ilegível é recusado", () => {
    const relogio = criarRelogioServidor(() => 0);
    expect(relogio.sincronizar("ontem", 0)).toBe(false);
    expect(relogio.agoraMs()).toBeNull();
  });
});

describe("faixas de espera", () => {
  it("normal até warn, atenção até late, atrasado a partir de late (180 s e 360 s)", () => {
    expect(faixaDeEspera(0, 180, 360)).toBe("normal");
    expect(faixaDeEspera(179.9, 180, 360)).toBe("normal");
    expect(faixaDeEspera(180, 180, 360)).toBe("atencao");
    expect(faixaDeEspera(359.9, 180, 360)).toBe("atencao");
    expect(faixaDeEspera(360, 180, 360)).toBe("atrasado");
  });

  it("espera nunca é negativa e data ilegível conta como zero", () => {
    expect(esperaEmSegundos({ created_at: iso(T0 + 5_000) }, T0)).toBe(0);
    expect(esperaEmSegundos({ created_at: "lixo" }, T0)).toBe(0);
    expect(esperaEmSegundos({ created_at: iso(T0 - 125_000) }, T0)).toBe(125);
  });
});

describe("analisarFila (sinais para o som)", () => {
  it("pedido pendente sem seen_at é 'novo não visto'; visto, preparando e entregue não", () => {
    const novo = pedido({ criadoEmMs: T0 - 1000 });
    const visto = pedido({ criadoEmMs: T0 - 1000, seen_at: iso(T0) });
    const preparando = pedido({ criadoEmMs: T0 - 1000, status: "preparing", seen_at: iso(T0) });
    const sinais = analisarFila(retrato({ orders: [novo, visto, preparando] }), T0);
    expect(sinais.pedidosNovosNaoVistos).toEqual([novo.public_id]);
    expect(sinais.haPedidoNovoNaoVisto).toBe(true);
    expect(sinais.haChamadoAberto).toBe(false);
    expect(sinais.haPedidoAtrasado).toBe(false);
  });

  it("chamado aberto aparece como chamado novo", () => {
    const c = chamado();
    const sinais = analisarFila(retrato({ service_calls: [c] }), T0);
    expect(sinais.chamadosAbertos).toEqual([c.id]);
    expect(sinais.haChamadoAberto).toBe(true);
  });

  it("atrasado e atenção seguem os limites do RESTAURANTE e o relógio do servidor", () => {
    const aos = (s: number) => pedido({ criadoEmMs: T0 - s * 1000, seen_at: iso(T0) });
    const p170 = aos(170);
    const p200 = aos(200);
    const p400 = aos(400);
    const emPreparo = pedido({ criadoEmMs: T0 - 500_000, status: "preparing", seen_at: iso(T0) });

    let sinais = analisarFila(retrato({ orders: [p170, p200, p400, emPreparo] }), T0);
    expect(sinais.pedidosEmAtencao).toEqual([p200.public_id]);
    expect(sinais.pedidosAtrasados).toEqual([p400.public_id, emPreparo.public_id]);

    // o dono muda os limites (60 s e 120 s): o mesmo retrato muda de faixa
    sinais = analisarFila(
      retrato({ orders: [p170, p200, p400], restaurant: { warn_after_s: 60, late_after_s: 120 } }),
      T0,
    );
    expect(sinais.pedidosAtrasados).toEqual([p170.public_id, p200.public_id, p400.public_id]);

    // 30 s depois no relógio do servidor, o de 170 s já passou de 180 s
    sinais = analisarFila(retrato({ orders: [p170] }), T0 + 30_000);
    expect(sinais.pedidosEmAtencao).toEqual([p170.public_id]);
  });

  it("entradaDoSom junta novos, atrasados e faltas no alerta de pedido; chamados à parte", () => {
    const novo = pedido({ criadoEmMs: T0 });
    const velho = pedido({ criadoEmMs: T0 - 400_000, seen_at: iso(T0) });
    const c = chamado();
    const f = falta();
    const sinais = analisarFila(
      retrato({ orders: [novo, velho], service_calls: [c], missing_reports: [f] }),
      T0,
    );
    expect(sinais.faltasAbertas).toEqual([f.id]);
    expect(sinais.haFaltaAberta).toBe(true);
    const entrada = entradaDoSom(sinais);
    expect([...entrada.alertaPedido].sort()).toEqual(
      [novo.public_id, velho.public_id, `falta:${f.id}`].sort(),
    );
    expect([...entrada.chamados]).toEqual([c.id]);
  });

  it("sinaisIguais detecta mudança quando falta aberta entra ou sai", () => {
    const f = falta();
    const semFalta = analisarFila(retrato({}), T0);
    const comFalta = analisarFila(retrato({ missing_reports: [f] }), T0);
    expect(semFalta.faltasAbertas).toEqual([]);
    expect(semFalta.haFaltaAberta).toBe(false);
    expect(sinaisIguais(semFalta, comFalta)).toBe(false);
    expect(sinaisIguais(comFalta, analisarFila(retrato({ missing_reports: [f] }), T0))).toBe(true);
  });
});
