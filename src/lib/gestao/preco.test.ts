import { describe, expect, it } from "vitest";
import { centavosDoPreco, mascararPreco, precoValido, textoDoPreco } from "./preco";

describe("máscara do preço", () => {
  it("os números entram pela direita, como no caixa eletrônico", () => {
    expect(mascararPreco("1")).toBe("R$ 0,01");
    expect(mascararPreco("14")).toBe("R$ 0,14");
    expect(mascararPreco("140")).toBe("R$ 1,40");
    expect(mascararPreco("1400")).toBe("R$ 14,00");
    expect(mascararPreco("123456")).toBe("R$ 1.234,56");
  });

  it("aceita o texto já mascarado (digitar mais um número) e texto colado", () => {
    expect(mascararPreco("R$ 14,00" + "5")).toBe("R$ 140,05");
    expect(mascararPreco("R$ 14,50")).toBe("R$ 14,50");
    expect(mascararPreco("14,50")).toBe("R$ 14,50");
    expect(mascararPreco("abc")).toBe("");
  });

  it("apagar o último número volta um passo; apagar tudo deixa o campo vazio", () => {
    expect(mascararPreco("R$ 14,0")).toBe("R$ 1,40");
    expect(mascararPreco("R$ 0,0")).toBe("");
    expect(mascararPreco("")).toBe("");
    expect(mascararPreco("R$ ")).toBe("");
    expect(mascararPreco("000")).toBe("");
  });

  it("corta número absurdo (não cabe em preço nenhum)", () => {
    expect(mascararPreco("123456789012")).toBe("R$ 123.456,78");
  });

  it("centavos do texto, e o contrário", () => {
    expect(centavosDoPreco("R$ 14,00")).toBe(1400);
    expect(centavosDoPreco("R$ 1.234,56")).toBe(123456);
    expect(centavosDoPreco("")).toBeNull();
    expect(centavosDoPreco("R$ 0,00")).toBeNull();
    expect(textoDoPreco(1400)).toBe("R$ 14,00");
    expect(textoDoPreco(5)).toBe("R$ 0,05");
    expect(textoDoPreco(500000)).toBe("R$ 5.000,00");
  });

  it("preço válido: de R$ 0,01 a R$ 5.000,00", () => {
    expect(precoValido(null)).toBe(false);
    expect(precoValido(0)).toBe(false);
    expect(precoValido(1)).toBe(true);
    expect(precoValido(500000)).toBe(true);
    expect(precoValido(500001)).toBe(false);
  });
});
