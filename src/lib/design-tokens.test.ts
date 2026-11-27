import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { ALL_TOKENS, CONTRAST_PAIRS } from "./design-tokens";

const css = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8");

/** Devolve o texto entre as chaves do primeiro bloco que começa com `selector {`. */
function blockBody(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Bloco não encontrado em tokens.css: ${selector}`);
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`Bloco sem fechamento: ${selector}`);
}

function declarations(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}

const light = declarations(blockBody(":root"));
const darkMedia = declarations(blockBody(':root:not([data-theme="light"])'));
const darkForced = declarations(blockBody(':root[data-theme="dark"]'));

/** Valor efetivo de um token, resolvendo apelidos var(--outro). */
function resolve(
  vars: Record<string, string>,
  fallback: Record<string, string>,
  name: string,
): string {
  const raw = vars[name] ?? fallback[name];
  const alias = /^var\((--[a-z0-9-]+)\)$/.exec(raw ?? "");
  return alias ? resolve(vars, fallback, alias[1]) : raw;
}

describe("tokens.css", () => {
  it("o tema escuro por preferência do sistema e o forçado são idênticos", () => {
    expect(darkMedia).toEqual(darkForced);
  });

  it("todo token de cor existe no tema claro e os hex batem com a preparação", () => {
    for (const t of ALL_TOKENS) {
      const value = resolve(light, light, t.cssVar);
      expect(value?.toUpperCase(), `${t.cssVar} (claro)`).toBe(t.light.toUpperCase());
    }
  });

  it("todo token de cor tem valor escuro e os hex batem com a preparação", () => {
    for (const t of ALL_TOKENS) {
      const value = resolve(darkForced, light, t.cssVar);
      expect(value?.toUpperCase(), `${t.cssVar} (escuro)`).toBe(t.dark.toUpperCase());
    }
  });

  it("apelidos apontam para o token certo", () => {
    for (const t of ALL_TOKENS.filter((x) => x.aliasOf)) {
      expect(light[t.cssVar]).toBe(`var(${t.aliasOf})`);
    }
  });

  it("não deixa tokens órfãos no CSS (cor sem entrada na tabela)", () => {
    const known = new Set(ALL_TOKENS.map((t) => t.cssVar));
    const colorVars = Object.keys(light).filter(
      (k) => !k.startsWith("--dur-") && k !== "--ease-out",
    );
    for (const name of colorVars)
      expect(known.has(name), `${name} falta em design-tokens.ts`).toBe(true);
  });
});

describe("tokens.css: temas fixos da prévia da gestão (G2)", () => {
  const previaClara = declarations(blockBody('[data-tema-previa="claro"]'));
  const previaEscura = declarations(blockBody('[data-tema-previa="escuro"]'));
  const corDe = (vars: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(vars).filter(([k]) => !k.startsWith("--dur-") && k !== "--ease-out"),
    );

  it("o tema claro da prévia tem os mesmos valores do tema claro", () => {
    expect(previaClara).toEqual(corDe(light));
  });

  it("o tema escuro da prévia tem os mesmos valores do tema escuro", () => {
    expect({ ...corDe(light), ...darkForced }).toEqual(previaEscura);
  });
});

describe("contraste (WCAG)", () => {
  for (const theme of ["claro", "escuro"] as const) {
    describe(`tema ${theme}`, () => {
      const vars = theme === "claro" ? light : darkForced;
      for (const pair of CONTRAST_PAIRS) {
        it(`${pair.note}: ${pair.fg} sobre ${pair.bg} >= ${pair.min}:1`, () => {
          const ratio = contrastRatio(resolve(vars, light, pair.fg), resolve(vars, light, pair.bg));
          expect(ratio).toBeGreaterThanOrEqual(pair.min);
        });
      }
    });
  }

  it("reproduz alguns números citados na preparação", () => {
    const c = (a: string, b: string) => Math.round(contrastRatio(a, b) * 10) / 10;
    expect(c("#1B1B18", "#FFFFFF")).toBe(17.3);
    expect(c("#FFFFFF", "#0B6B50")).toBe(6.5);
    expect(c("#F4F3EE", "#1D1D1A")).toBe(15.2);
    expect(c("#04261B", "#3DD9A0")).toBe(9);
  });
});
