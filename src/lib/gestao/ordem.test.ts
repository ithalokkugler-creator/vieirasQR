import { describe, expect, it } from "vitest";
import { mesmaOrdem, moverPara, moverUm } from "./ordem";

describe("reordenação", () => {
  const lista = ["a", "b", "c", "d"];

  it("moverPara leva o item à posição pedida, sem alterar a lista original", () => {
    expect(moverPara(lista, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moverPara(lista, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(lista).toEqual(["a", "b", "c", "d"]);
  });

  it("posições fora da lista são limitadas às pontas; origem inválida não muda nada", () => {
    expect(moverPara(lista, 1, 99)).toEqual(["a", "c", "d", "b"]);
    expect(moverPara(lista, 2, -5)).toEqual(["c", "a", "b", "d"]);
    expect(moverPara(lista, 9, 0)).toEqual(lista);
    expect(moverPara(lista, 1, 1)).toEqual(lista);
  });

  it("moverUm sobe e desce pelo id; nas pontas fica igual", () => {
    expect(moverUm(lista, "c", -1)).toEqual(["a", "c", "b", "d"]);
    expect(moverUm(lista, "b", 1)).toEqual(["a", "c", "b", "d"]);
    expect(moverUm(lista, "a", -1)).toEqual(lista);
    expect(moverUm(lista, "d", 1)).toEqual(lista);
    expect(moverUm(lista, "x", 1)).toEqual(lista);
  });

  it("mesmaOrdem compara posição por posição", () => {
    expect(mesmaOrdem(["a", "b"], ["a", "b"])).toBe(true);
    expect(mesmaOrdem(["a", "b"], ["b", "a"])).toBe(false);
    expect(mesmaOrdem(["a"], ["a", "b"])).toBe(false);
  });
});
