import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import {
  compararQuantidade,
  compararTempo,
  diaDaSemanaDe,
  formatarDuracao,
  larguraDaBarra,
  nivelDoCalor,
  rotuloDoCancelamento,
} from "./formato";

describe("duração em linguagem de balcão", () => {
  it("segundos, minutos e horas", () => {
    expect(formatarDuracao(null)).toBe("—");
    expect(formatarDuracao(0)).toBe("0 s");
    expect(formatarDuracao(45)).toBe("45 s");
    expect(formatarDuracao(240)).toBe("4 min");
    expect(formatarDuracao(260)).toBe("4 min 20 s");
    expect(formatarDuracao(360)).toBe("6 min");
    expect(formatarDuracao(3900)).toBe("1 h 05 min");
  });
});

describe("comparação com o período anterior", () => {
  it("quantidades: sobe, cai e igual", () => {
    expect(compararQuantidade(112, 100)).toEqual({
      direcao: "subiu",
      texto: "▲ 12% vs. anterior",
      boa: true,
    });
    expect(compararQuantidade(50, 100)).toMatchObject({
      direcao: "caiu",
      texto: "▼ 50% vs. anterior",
      boa: false,
    });
    expect(compararQuantidade(10, 10)).toMatchObject({ direcao: "igual", boa: null });
  });

  it("antes era zero: não inventa porcentagem", () => {
    expect(compararQuantidade(5, 0)).toMatchObject({ direcao: "sem-base", boa: null });
    expect(compararQuantidade(0, 0)).toMatchObject({ direcao: "igual", boa: null });
  });

  it("variação minúscula não vira '0%'", () => {
    expect(compararQuantidade(10001, 10000).texto).toBe("▲ menos de 1% vs. anterior");
  });

  it("tempos: cair é melhorar", () => {
    expect(compararTempo(230, 260)).toEqual({
      direcao: "caiu",
      texto: "▼ 30 s (melhorou)",
      boa: true,
    });
    expect(compararTempo(300, 240)).toMatchObject({ texto: "▲ 1 min (piorou)", boa: false });
    expect(compararTempo(null, 240)).toMatchObject({ direcao: "sem-base" });
    expect(compararTempo(240, null)).toMatchObject({ direcao: "sem-base" });
  });
});

describe("apoio dos gráficos", () => {
  it("dia da semana de uma data (domingo = 0), sem depender do fuso", () => {
    expect(diaDaSemanaDe("2026-11-13")).toBe(5); // sexta
    expect(diaDaSemanaDe("2026-11-14")).toBe(6);
    expect(diaDaSemanaDe("2026-11-15")).toBe(0);
  });

  it("barra proporcional com mínimo visível", () => {
    expect(larguraDaBarra(0, 10)).toBe(0);
    expect(larguraDaBarra(10, 10)).toBe(100);
    expect(larguraDaBarra(5, 10)).toBe(50);
    expect(larguraDaBarra(1, 1000)).toBe(2);
    expect(larguraDaBarra(5, 0)).toBe(0);
  });

  it("nível do mapa de calor", () => {
    expect(nivelDoCalor(0, 10)).toBe(0);
    expect(nivelDoCalor(3, 10)).toBe(1);
    expect(nivelDoCalor(5, 10)).toBe(2);
    expect(nivelDoCalor(10, 10)).toBe(3);
  });

  it("motivos de cancelamento em português", () => {
    expect(rotuloDoCancelamento("client", null)).toBe("Cancelado pelo cliente");
    expect(rotuloDoCancelamento("staff", "Bebida acabou")).toBe("Bebida acabou");
    expect(rotuloDoCancelamento("staff", null)).toBe("Recusado pelo balcão, sem motivo");
  });
});

describe("mapa de calor: contraste do texto sobre cada nível, nos dois temas", () => {
  /** Mistura sRGB como o color-mix(in srgb) do CSS: `a`% de A e o resto de B. */
  const misturar = (a: string, b: string, parteDeA: number) => {
    const canal = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const mix = [0, 1, 2]
      .map((i) => Math.round(canal(a, i) * parteDeA + canal(b, i) * (1 - parteDeA)))
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
    return `#${mix}`;
  };

  const temas = {
    claro: {
      primary: "#0b6b50",
      soft: "#ddf3ea",
      onSoft: "#0b6b50",
      onPrimary: "#ffffff",
      text: "#1b1b18",
      surface2: "#f1f0ea",
      muted: "#55554e",
    },
    escuro: {
      primary: "#3dd9a0",
      soft: "#12382c",
      onSoft: "#7ce8bf",
      onPrimary: "#04261b",
      text: "#f4f3ee",
      surface2: "#292925",
      muted: "#b8b7ae",
    },
  };

  for (const [nome, t] of Object.entries(temas)) {
    it(`tema ${nome}: todos os níveis passam de 4,5:1`, () => {
      expect(contrastRatio(t.muted, t.surface2), "nível 0").toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.onSoft, t.soft), "nível 1").toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.text, misturar(t.primary, t.soft, 0.4)),
        "nível 2",
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.onPrimary, t.primary), "nível 3").toBeGreaterThanOrEqual(4.5);
    });
  }
});
