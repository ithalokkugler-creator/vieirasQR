import { describe, expect, it } from "vitest";
import { contadorDaBarra } from "./contador-barra";

describe("contadorDaBarra", () => {
  it("sem nada esperando, não mostra selo", () => {
    expect(contadorDaBarra(0, 0)).toBeNull();
    expect(contadorDaBarra(0, 0, 0)).toBeNull();
  });

  it("pedidos novos, chamados e faltas somam no selo e aparecem no nome acessível", () => {
    expect(contadorDaBarra(1, 0)).toEqual({ total: 1, rotulo: "Pedidos, 1 novo" });
    expect(contadorDaBarra(3, 0)).toEqual({ total: 3, rotulo: "Pedidos, 3 novos" });
    expect(contadorDaBarra(0, 1)).toEqual({ total: 1, rotulo: "Pedidos, 1 chamado" });
    expect(contadorDaBarra(2, 2)).toEqual({ total: 4, rotulo: "Pedidos, 2 novos, 2 chamados" });
    expect(contadorDaBarra(0, 0, 1)).toEqual({ total: 1, rotulo: "Pedidos, 1 falta" });
    expect(contadorDaBarra(0, 0, 3)).toEqual({ total: 3, rotulo: "Pedidos, 3 faltas" });
    expect(contadorDaBarra(2, 1, 1)).toEqual({
      total: 4,
      rotulo: "Pedidos, 2 novos, 1 chamado, 1 falta",
    });
    expect(contadorDaBarra(1, 0, 2)).toEqual({
      total: 3,
      rotulo: "Pedidos, 1 novo, 2 faltas",
    });
  });
});
