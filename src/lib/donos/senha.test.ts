import { describe, expect, it } from "vitest";
import {
  ALFABETO_DA_SENHA,
  GRUPOS_DA_SENHA,
  TAMANHO_DO_GRUPO,
  gerarSenhaProvisoria,
  temFormatoDeSenhaProvisoria,
} from "./senha";

describe("gerarSenhaProvisoria", () => {
  it("gera 16 caracteres em 4 grupos de 4, com hífen, só do alfabeto sem letras confusas", () => {
    for (let i = 0; i < 200; i++) {
      const senha = gerarSenhaProvisoria();
      expect(senha).toHaveLength(GRUPOS_DA_SENHA * TAMANHO_DO_GRUPO + (GRUPOS_DA_SENHA - 1));
      expect(senha.split("-")).toHaveLength(4);
      expect(temFormatoDeSenhaProvisoria(senha)).toBe(true);
      expect(senha).not.toMatch(/[O0Il1]/);
    }
  });

  it("passa do mínimo de 8 caracteres do Auth (config.toml) com folga", () => {
    expect(gerarSenhaProvisoria().replaceAll("-", "").length).toBeGreaterThanOrEqual(16);
  });

  it("o alfabeto tem 56 símbolos distintos e nenhum se confunde", () => {
    expect(new Set(ALFABETO_DA_SENHA).size).toBe(56);
    expect(ALFABETO_DA_SENHA).not.toMatch(/[O0Il1]/);
  });

  it("não repete: mil senhas, mil diferentes", () => {
    const vistas = new Set(Array.from({ length: 1000 }, () => gerarSenhaProvisoria()));
    expect(vistas.size).toBe(1000);
  });

  it("usa todo o alfabeto, sem viés grosseiro (20 mil sorteios, cada símbolo perto do esperado)", () => {
    const contagem = new Map<string, number>();
    const total = 20_000;
    let sorteados = 0;
    while (sorteados < total) {
      for (const c of gerarSenhaProvisoria().replaceAll("-", "")) {
        contagem.set(c, (contagem.get(c) ?? 0) + 1);
        sorteados++;
      }
    }
    expect(contagem.size).toBe(ALFABETO_DA_SENHA.length);
    const esperado = sorteados / ALFABETO_DA_SENHA.length;
    for (const [simbolo, n] of contagem) {
      expect(n, simbolo).toBeGreaterThan(esperado * 0.7);
      expect(n, simbolo).toBeLessThan(esperado * 1.3);
    }
  });

  it("escolhe cada posição pelo sorteio recebido (e não por Math.random)", () => {
    let i = 0;
    const senha = gerarSenhaProvisoria(() => i++ % ALFABETO_DA_SENHA.length);
    expect(senha).toBe("ABCD-EFGH-JKLM-NPQR");
  });

  it("reconhece só o formato certo", () => {
    expect(temFormatoDeSenhaProvisoria("ABCD-EFGH-JKLM-NPQR")).toBe(true);
    expect(temFormatoDeSenhaProvisoria("ABCDEFGHJKLMNPQR")).toBe(false);
    expect(temFormatoDeSenhaProvisoria("ABCD-EFGH-JKLM-NPQ0")).toBe(false);
    expect(temFormatoDeSenhaProvisoria("")).toBe(false);
  });
});
