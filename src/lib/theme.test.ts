import { describe, expect, it } from "vitest";
import {
  applyTheme,
  readStoredTheme,
  storeTheme,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  type ThemeRoot,
} from "./theme";

function fakeRoot() {
  const attrs = new Map<string, string>();
  const root: ThemeRoot = {
    setAttribute: (name, value) => void attrs.set(name, value),
    removeAttribute: (name) => void attrs.delete(name),
  };
  return { root, attrs };
}

describe("applyTheme", () => {
  it("grava data-theme para claro e escuro", () => {
    const { root, attrs } = fakeRoot();
    applyTheme("dark", root);
    expect(attrs.get("data-theme")).toBe("dark");
    applyTheme("light", root);
    expect(attrs.get("data-theme")).toBe("light");
  });

  it("remove o atributo para voltar a seguir o sistema", () => {
    const { root, attrs } = fakeRoot();
    applyTheme("dark", root);
    applyTheme("system", root);
    expect(attrs.has("data-theme")).toBe(false);
  });
});

describe("tema guardado do painel", () => {
  const memoria = (inicial: Record<string, string> = {}) => {
    const dados = { ...inicial };
    return {
      getItem: (k: string) => dados[k] ?? null,
      setItem: (k: string, v: string) => {
        dados[k] = v;
      },
      removeItem: (k: string) => {
        delete dados[k];
      },
      dados,
    };
  };

  it("lê light e dark; qualquer outra coisa vira o sistema", () => {
    expect(readStoredTheme(memoria({ [THEME_STORAGE_KEY]: "dark" }))).toBe("dark");
    expect(readStoredTheme(memoria({ [THEME_STORAGE_KEY]: "light" }))).toBe("light");
    expect(readStoredTheme(memoria({ [THEME_STORAGE_KEY]: "roxo" }))).toBe("system");
    expect(readStoredTheme(memoria())).toBe("system");
    expect(readStoredTheme(null)).toBe("system");
  });

  it("armazenamento que lança (modo privado, dados bloqueados) não quebra", () => {
    const quebrado = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
      removeItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(readStoredTheme(quebrado)).toBe("system");
    expect(storeTheme(quebrado, "dark")).toBe(false);
    expect(storeTheme(null, "dark")).toBe(false);
  });

  it("grava claro e escuro; 'system' apaga a escolha", () => {
    const m = memoria();
    expect(storeTheme(m, "dark")).toBe(true);
    expect(m.dados[THEME_STORAGE_KEY]).toBe("dark");
    expect(storeTheme(m, "system")).toBe(true);
    expect(m.dados[THEME_STORAGE_KEY]).toBeUndefined();
  });

  describe("script de abertura (antes da primeira pintura)", () => {
    function rodar(storage: unknown, caminho = "/balcao") {
      const atributos: Record<string, string> = {};
      const documento = {
        documentElement: {
          setAttribute: (k: string, v: string) => {
            atributos[k] = v;
          },
        },
      };
      new Function("localStorage", "document", "location", THEME_INIT_SCRIPT)(storage, documento, {
        pathname: caminho,
      });
      return atributos;
    }

    it("aplica o tema escuro e o claro guardados", () => {
      expect(rodar(memoria({ [THEME_STORAGE_KEY]: "dark" }))).toEqual({ "data-theme": "dark" });
      expect(rodar(memoria({ [THEME_STORAGE_KEY]: "light" }))).toEqual({ "data-theme": "light" });
    });

    it("só vale em /balcao e /dono: o cardápio do cliente nunca recebe o tema", () => {
      const escuro = memoria({ [THEME_STORAGE_KEY]: "dark" });
      expect(rodar(escuro, "/balcao/mesas")).toEqual({ "data-theme": "dark" });
      expect(rodar(escuro, "/dono")).toEqual({ "data-theme": "dark" });
      expect(rodar(escuro, "/m/abc123def456")).toEqual({});
      expect(rodar(escuro, "/")).toEqual({});
      expect(rodar(escuro, "/balcaozinho")).toEqual({});
    });

    it("não grava nada sem escolha ou com valor inválido (vale o sistema)", () => {
      expect(rodar(memoria())).toEqual({});
      expect(rodar(memoria({ [THEME_STORAGE_KEY]: "x" }))).toEqual({});
    });

    it("não lança se o armazenamento falhar", () => {
      const quebrado = {
        getItem: () => {
          throw new Error("bloqueado");
        },
      };
      expect(rodar(quebrado)).toEqual({});
    });
  });
});
