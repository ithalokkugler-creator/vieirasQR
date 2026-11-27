import { describe, expect, it } from "vitest";
import { formatBRL, formatCount, formatDrinkCount, formatPercent } from "./format";

const NBSP = " ";

describe("formatBRL", () => {
  it("formata zero", () => {
    expect(formatBRL(0)).toBe(`R$${NBSP}0,00`);
  });

  it("formata 1 centavo", () => {
    expect(formatBRL(1)).toBe(`R$${NBSP}0,01`);
  });

  it("formata valores com dezena de centavos", () => {
    expect(formatBRL(5)).toBe(`R$${NBSP}0,05`);
    expect(formatBRL(50)).toBe(`R$${NBSP}0,50`);
  });

  it("formata preço de cardápio", () => {
    expect(formatBRL(1400)).toBe(`R$${NBSP}14,00`);
    expect(formatBRL(1999)).toBe(`R$${NBSP}19,99`);
  });

  it("usa ponto como separador de milhar", () => {
    expect(formatBRL(100000)).toBe(`R$${NBSP}1.000,00`);
    expect(formatBRL(123456)).toBe(`R$${NBSP}1.234,56`);
    expect(formatBRL(123456789)).toBe(`R$${NBSP}1.234.567,89`);
  });

  it("formata valores negativos (ex.: desconto, estorno)", () => {
    expect(formatBRL(-1)).toBe(`-R$${NBSP}0,01`);
    expect(formatBRL(-1400)).toBe(`-R$${NBSP}14,00`);
    expect(formatBRL(-123456)).toBe(`-R$${NBSP}1.234,56`);
  });

  it("é igual ao Intl pt-BR para os mesmos valores", () => {
    const intl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
    for (const cents of [0, 1, 9, 99, 100, 1400, 1999, 99999, 100000, 123456, 987654321]) {
      expect(formatBRL(cents)).toBe(intl.format(cents / 100));
    }
  });

  it("recusa valor que não seja inteiro em centavos", () => {
    expect(() => formatBRL(14.5)).toThrow(RangeError);
    expect(() => formatBRL(Number.NaN)).toThrow(RangeError);
    expect(() => formatBRL(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe("formatCount", () => {
  it("separa milhares com ponto", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(24)).toBe("24");
    expect(formatCount(1234)).toBe("1.234");
    expect(formatCount(1234567)).toBe("1.234.567");
    expect(formatCount(-1234)).toBe("-1.234");
  });

  it("recusa não inteiros", () => {
    expect(() => formatCount(1.5)).toThrow(RangeError);
  });
});

describe("formatPercent", () => {
  it("usa vírgula e não deixa zeros sobrando", () => {
    expect(formatPercent(10)).toBe("10");
    expect(formatPercent(12.5)).toBe("12,5");
    expect(formatPercent(7.25)).toBe("7,25");
  });

  it("recusa o que não é número", () => {
    expect(() => formatPercent(Number.NaN)).toThrow(RangeError);
  });
});

describe("formatDrinkCount", () => {
  it("singular e plural", () => {
    expect(formatDrinkCount(1)).toBe("1 bebida");
    expect(formatDrinkCount(2)).toBe("2 bebidas");
    expect(formatDrinkCount(15)).toBe("15 bebidas");
  });
});
