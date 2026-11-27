import { describe, expect, it, vi } from "vitest";
import { pedido, retrato } from "../../../tests/apoio/balcao";
import type { Agendador } from "./conexao";
import { analisarFila, sinaisIguais } from "./deteccao";
import { criarRelogioReativo } from "./relogio-reativo";

function agendadorFalso() {
  const ativos = new Set<() => void>();
  const agendador: Agendador = {
    cada(_ms, fn) {
      ativos.add(fn);
      return () => ativos.delete(fn);
    },
  };
  return { agendador, ativos, tique: () => [...ativos].forEach((fn) => fn()) };
}

describe("relógio reativo (o tique fora do hook do painel)", () => {
  it("um temporizador só serve a todos e só existe enquanto alguém assina", () => {
    const { agendador, ativos, tique } = agendadorFalso();
    const relogio = criarRelogioReativo({ agoraServidorMs: () => 5, agendador });
    expect(ativos.size).toBe(0);

    const a = vi.fn();
    const b = vi.fn();
    const sairA = relogio.subscribe(a);
    const sairB = relogio.subscribe(b);
    expect(ativos.size).toBe(1);

    tique();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    sairA();
    tique();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);

    sairB();
    expect(ativos.size).toBe(0);
  });

  it("agora vem do relógio do servidor e o monotônico vem de fora", () => {
    let agora: number | null = null;
    let mono = 10;
    const relogio = criarRelogioReativo({
      agoraServidorMs: () => agora,
      monotonico: () => mono,
    });
    expect(relogio.agoraMs()).toBeNull();
    agora = 1_700_000_000_000;
    mono = 250;
    expect(relogio.agoraMs()).toBe(1_700_000_000_000);
    expect(relogio.monoMs()).toBe(250);
  });

  it("assinar de novo depois de zerar religa o temporizador", () => {
    const { agendador, ativos } = agendadorFalso();
    const relogio = criarRelogioReativo({ agoraServidorMs: () => 0, agendador });
    relogio.subscribe(() => {})();
    expect(ativos.size).toBe(0);
    relogio.subscribe(() => {});
    expect(ativos.size).toBe(1);
  });
});

describe("sinaisIguais (só redesenha a tela se os sinais mudaram)", () => {
  const T0 = Date.parse("2026-11-18T22:00:00Z");

  it("o mesmo retrato visto um segundo depois é igual (nada a redesenhar)", () => {
    const velho = pedido({ criadoEmMs: T0 - 355_000, seen_at: "2026-11-18T21:55:00+00:00" });
    const snapshot = retrato({ orders: [velho] });
    const antes = analisarFila(snapshot, T0);
    expect(sinaisIguais(antes, analisarFila(snapshot, T0 + 1_000))).toBe(true); // 355 s -> 356 s: segue em atenção
  });

  it("detecta a mudança de faixa no limite de atraso", () => {
    const p = pedido({ criadoEmMs: T0 - 359_000, seen_at: "2026-11-18T21:55:00+00:00" });
    const snapshot = retrato({ orders: [p] });
    const a = analisarFila(snapshot, T0);
    const mesmo = analisarFila(snapshot, T0 + 500);
    const depois = analisarFila(snapshot, T0 + 1_500);
    expect(sinaisIguais(a, mesmo)).toBe(true);
    expect(sinaisIguais(a, depois)).toBe(false);
    expect(depois.pedidosAtrasados).toEqual([p.public_id]);
  });
});
