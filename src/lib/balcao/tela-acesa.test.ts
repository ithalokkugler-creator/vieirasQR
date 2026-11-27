import { describe, expect, it, vi } from "vitest";
import { criarTelaAcesa, type DocumentoLike, type SentinelaLike } from "./tela-acesa";

function montar(suporte = true) {
  const sentinelas: (SentinelaLike & { soltar(): void; liberada: boolean })[] = [];
  const ouvintesRelease: (() => void)[][] = [];
  const request = vi.fn(async (): Promise<SentinelaLike> => {
    const ouvintes: (() => void)[] = [];
    ouvintesRelease.push(ouvintes);
    const s = {
      released: false,
      liberada: false,
      release: vi.fn(async () => {
        s.liberada = true;
        s.released = true;
      }),
      addEventListener: (_: "release", fn: () => void) => ouvintes.push(fn),
      soltar() {
        s.released = true;
        for (const fn of ouvintes) fn();
      },
    };
    sentinelas.push(s);
    return s;
  });
  const navegador = suporte ? { wakeLock: { request } } : {};
  const ouvintesVis = new Set<() => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (_: "visibilitychange", fn: () => void) => ouvintesVis.add(fn),
    removeEventListener: (_: "visibilitychange", fn: () => void) => ouvintesVis.delete(fn),
  };
  const tela = criarTelaAcesa(navegador, doc as DocumentoLike);
  return {
    tela,
    request,
    sentinelas,
    doc,
    ouvintesVis,
    mudarVisibilidade(estado: "visible" | "hidden") {
      doc.visibilityState = estado;
      for (const fn of [...ouvintesVis]) fn();
    },
  };
}
const livre = () => new Promise((r) => setTimeout(r, 0));

describe("tela acesa (Screen Wake Lock)", () => {
  it("ativar pede o bloqueio da tela e fica 'ativo'", async () => {
    const m = montar();
    expect(m.tela.getEstado().situacao).toBe("inativo");
    expect(await m.tela.ativar()).toBe(true);
    expect(m.request).toHaveBeenCalledWith("screen");
    expect(m.tela.getEstado()).toEqual({ situacao: "ativo", pedidos: 1 });
  });

  it("sem suporte: só informa, sem lançar erro", async () => {
    const m = montar(false);
    expect(m.tela.getEstado().situacao).toBe("sem_suporte");
    expect(await m.tela.ativar()).toBe(false);
    expect(m.tela.getEstado().situacao).toBe("sem_suporte");
    await m.tela.desativar();
    expect(m.tela.getEstado().situacao).toBe("sem_suporte");
  });

  it("o navegador solta o bloqueio ao esconder a aba; ao voltar a ficar visível, pede de novo", async () => {
    const m = montar();
    await m.tela.ativar();
    m.mudarVisibilidade("hidden");
    m.sentinelas[0].soltar(); // o navegador libera sozinho
    expect(m.tela.getEstado().situacao).toBe("inativo");
    m.mudarVisibilidade("visible");
    await livre();
    expect(m.request).toHaveBeenCalledTimes(2);
    expect(m.tela.getEstado()).toEqual({ situacao: "ativo", pedidos: 2 });
  });

  it("aba escondida não pede (o navegador recusaria); pedido que falhou tenta de novo ao voltar", async () => {
    const m = montar();
    m.request.mockRejectedValueOnce(new DOMException("sem bateria", "NotAllowedError"));
    expect(await m.tela.ativar()).toBe(false);
    expect(m.tela.getEstado().situacao).toBe("erro");

    m.mudarVisibilidade("hidden");
    await livre();
    expect(m.request).toHaveBeenCalledTimes(1); // escondida: não tenta...
    m.mudarVisibilidade("visible");
    await livre();
    expect(m.request).toHaveBeenCalledTimes(2);
    expect(m.tela.getEstado().situacao).toBe("ativo");
  });

  it("voltar a ficar visível com o bloqueio ainda de pé não pede de novo", async () => {
    const m = montar();
    await m.tela.ativar();
    m.mudarVisibilidade("visible");
    await livre();
    expect(m.request).toHaveBeenCalledTimes(1);
  });

  it("dois pedidos ao mesmo tempo viram um só", async () => {
    const m = montar();
    const [a, b] = await Promise.all([m.tela.ativar(), m.tela.ativar()]);
    expect([a, b]).toEqual([true, true]);
    expect(m.request).toHaveBeenCalledTimes(1);
  });

  it("desativar solta o bloqueio e para de reagir à visibilidade", async () => {
    const m = montar();
    await m.tela.ativar();
    await m.tela.desativar();
    expect(m.sentinelas[0].liberada).toBe(true);
    expect(m.tela.getEstado().situacao).toBe("inativo");
    expect(m.ouvintesVis.size).toBe(0);
    m.mudarVisibilidade("visible");
    await livre();
    expect(m.request).toHaveBeenCalledTimes(1);
  });

  it("desativar com o pedido ainda em andamento solta o bloqueio que chegar", async () => {
    const m = montar();
    const pedido = m.tela.ativar();
    await m.tela.desativar();
    expect(await pedido).toBe(false);
    expect(m.sentinelas[0].liberada).toBe(true);
    expect(m.tela.getEstado().situacao).toBe("inativo");
  });
});
