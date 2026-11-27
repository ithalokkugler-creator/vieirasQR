import { describe, expect, it } from "vitest";
import { acaoDoEscNaBusca, casaComBusca, normalizarBusca } from "./busca";

describe("busca de bebidas", () => {
  it("ignora acento, maiúscula e pontuação; todas as palavras precisam aparecer", () => {
    expect(normalizarBusca("  Guaraná  Antarctica! ")).toBe("guarana antarctica");
    expect(casaComBusca("Coca-Cola lata 350 ml", "coca lat")).toBe(true);
    expect(casaComBusca("Coca-Cola lata 350 ml", "coca pet")).toBe(false);
    expect(casaComBusca("Brahma 600 ml", "")).toBe(true);
  });
});

describe("Esc no campo de busca de uma folha", () => {
  it("com texto, limpa; com o campo vazio, fecha a folha", () => {
    expect(acaoDoEscNaBusca("coca")).toBe("limpar");
    expect(acaoDoEscNaBusca(" ")).toBe("limpar");
    expect(acaoDoEscNaBusca("")).toBe("fechar");
  });
});
