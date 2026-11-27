import { describe, expect, it } from "vitest";
import { historico, iso } from "../../../tests/apoio/balcao";
import { casaComBusca, normalizarBusca } from "./busca";
import {
  descreverDesfecho,
  duracaoAteEntregaS,
  filtrarHistorico,
  filtrarPorMesa,
  numeroDaBusca,
  ordenarHistorico,
} from "./historico";

const T0 = Date.parse("2026-11-18T22:00:00Z");

describe("histórico do dia", () => {
  it("o mais recente primeiro, pela entrega ou pelo cancelamento", () => {
    const entregueCedo = historico({ entregueEmMs: T0 - 600_000 });
    const entregueTarde = historico({ entregueEmMs: T0 - 60_000 });
    const cancelado = historico({
      status: "cancelled",
      delivered_at: null,
      cancelled_at: iso(T0 - 300_000),
    });
    expect(ordenarHistorico([entregueCedo, cancelado, entregueTarde])).toEqual([
      entregueTarde,
      cancelado,
      entregueCedo,
    ]);
  });

  it("busca por mesa: prefixo do número; vazio ou sem dígito mostra tudo", () => {
    const lista = [1, 10, 12, 2, 21].map((n) => historico({ table_number: n }));
    const numeros = (busca: string) => filtrarPorMesa(lista, busca).map((h) => h.table_number);
    expect(numeros("")).toEqual([1, 10, 12, 2, 21]);
    expect(numeros("1")).toEqual([1, 10, 12]);
    expect(numeros("12")).toEqual([12]);
    expect(numeros("Mesa 2")).toEqual([2, 21]);
    expect(numeros("abc")).toEqual([1, 10, 12, 2, 21]);
    expect(numeros("99")).toEqual([]);
    expect(numeroDaBusca(" Mesa 12 ")).toBe("12");
  });

  it("desfecho: entregue, recusado pelo balcão (com o motivo) e cancelado pelo cliente", () => {
    expect(descreverDesfecho(historico())).toEqual({
      tom: "entregue",
      palavra: "ENTREGUE",
      detalhe: null,
    });
    expect(
      descreverDesfecho(
        historico({
          status: "cancelled",
          cancelled_by: "staff",
          cancel_reason: "Bebida acabou",
        }),
      ),
    ).toEqual({ tom: "recusado", palavra: "RECUSADO", detalhe: "Bebida acabou" });
    expect(
      descreverDesfecho(historico({ status: "cancelled", cancelled_by: "client" })),
    ).toMatchObject({ tom: "recusado", palavra: "CANCELADO PELO CLIENTE" });
  });

  it("filtra por status (todos, entregues, recusados) junto com a busca por mesa", () => {
    const lista = [
      historico({ table_number: 1, status: "delivered" }),
      historico({ table_number: 12, status: "cancelled", delivered_at: null }),
      historico({ table_number: 15, status: "delivered" }),
      historico({ table_number: 2, status: "cancelled", delivered_at: null }),
    ];
    expect(filtrarHistorico(lista, { status: "todos" })).toHaveLength(4);
    expect(filtrarHistorico(lista, { status: "entregues" }).map((h) => h.table_number)).toEqual([
      1, 15,
    ]);
    expect(filtrarHistorico(lista, { status: "recusados" }).map((h) => h.table_number)).toEqual([
      12, 2,
    ]);
    expect(
      filtrarHistorico(lista, { busca: "1", status: "entregues" }).map((h) => h.table_number),
    ).toEqual([1, 15]);
    expect(
      filtrarHistorico(lista, { busca: "1", status: "recusados" }).map((h) => h.table_number),
    ).toEqual([12]);
  });

  it("calcula duração até a entrega em segundos apenas para pedidos entregues com datas válidas", () => {
    const entregue = historico({
      status: "delivered",
      created_at: iso(T0 - 270_000),
      delivered_at: iso(T0),
    });
    expect(duracaoAteEntregaS(entregue)).toBe(270);

    expect(
      duracaoAteEntregaS(
        historico({ status: "delivered", created_at: iso(T0), delivered_at: iso(T0) }),
      ),
    ).toBe(0);

    expect(
      duracaoAteEntregaS(
        historico({
          status: "cancelled",
          created_at: iso(T0 - 60_000),
          delivered_at: null,
          cancelled_at: iso(T0),
        }),
      ),
    ).toBeNull();

    expect(
      duracaoAteEntregaS(
        historico({ status: "delivered", created_at: iso(T0), delivered_at: null }),
      ),
    ).toBeNull();

    expect(
      duracaoAteEntregaS(
        historico({ status: "delivered", created_at: iso(T0 + 5_000), delivered_at: iso(T0) }),
      ),
    ).toBeNull();
  });
});

describe("busca de bebidas", () => {
  it("ignora acento, maiúscula e pontuação", () => {
    expect(normalizarBusca("  Água  COM Gás! ")).toBe("agua com gas");
    expect(normalizarBusca("Coca-Cola")).toBe("coca cola");
  });

  it("todas as palavras precisam aparecer, em qualquer ordem", () => {
    expect(casaComBusca("Coca-Cola lata 350 ml", "coca lat")).toBe(true);
    expect(casaComBusca("Coca-Cola lata 350 ml", "lata coca")).toBe(true);
    expect(casaComBusca("Coca-Cola lata 350 ml", "pepsi")).toBe(false);
    expect(casaComBusca("Água com gás", "agua gas")).toBe(true);
    expect(casaComBusca("qualquer", "   ")).toBe(true);
  });
});
