import { describe, expect, it } from "vitest";
import {
  LIMITE_DO_ARQUIVO_DE_ENTRADA,
  mensagemDoProblema,
  problemaDoArquivo,
} from "./foto-entrada";

const arquivo = (type: string, name: string, size = 1_000_000) => ({ type, name, size });

describe("problemaDoArquivo", () => {
  it("aceita JPG, PNG e WebP, inclusive sem tipo quando a extensão é de imagem", () => {
    expect(problemaDoArquivo(arquivo("image/jpeg", "a.jpg"))).toBeNull();
    expect(problemaDoArquivo(arquivo("image/png", "a.png"))).toBeNull();
    expect(problemaDoArquivo(arquivo("image/webp", "a.webp"))).toBeNull();
    expect(problemaDoArquivo(arquivo("", "IMG_1.JPEG"))).toBeNull();
  });

  it("reconhece HEIC pelo tipo e pelo nome", () => {
    expect(problemaDoArquivo(arquivo("image/heic", "a.heic"))).toBe("heic");
    expect(problemaDoArquivo(arquivo("", "IMG_0001.HEIC"))).toBe("heic");
    expect(problemaDoArquivo(arquivo("image/heif", "x"))).toBe("heic");
  });

  it("recusa o que não é imagem, arquivo vazio e arquivo grande demais", () => {
    expect(problemaDoArquivo(arquivo("application/pdf", "cardapio.pdf"))).toBe("nao_imagem");
    expect(problemaDoArquivo(arquivo("", "notas.txt"))).toBe("nao_imagem");
    expect(problemaDoArquivo(arquivo("image/png", "a.png", 0))).toBe("vazio");
    expect(
      problemaDoArquivo(arquivo("image/jpeg", "a.jpg", LIMITE_DO_ARQUIVO_DE_ENTRADA + 1)),
    ).toBe("grande");
    expect(
      problemaDoArquivo(arquivo("image/jpeg", "a.jpg", LIMITE_DO_ARQUIVO_DE_ENTRADA)),
    ).toBeNull();
  });

  it("cada problema tem uma frase simples", () => {
    for (const p of ["vazio", "nao_imagem", "heic", "grande"] as const) {
      expect(mensagemDoProblema(p).length).toBeGreaterThan(20);
    }
    expect(mensagemDoProblema("heic")).toContain("HEIC");
  });
});
