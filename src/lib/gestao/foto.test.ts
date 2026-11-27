import { describe, expect, it, vi } from "vitest";
import {
  apagarFotosAntigas,
  arquivoDeFotoValido,
  BUCKET_DE_FOTOS,
  calcularRecorte,
  caminhosDaFoto,
  caminhosPertencem,
  escolherQualidade,
  FOTO,
  novoNomeBase,
  ZOOM_MAXIMO,
} from "./foto";

const REST = "11111111-1111-4111-8111-111111111111";
const PROD = "a1b2c3d4-0000-4000-8000-000000000001";

describe("caminhos da foto", () => {
  it("monta <restaurante>/<bebida>/<base>-320.webp e -960.webp com o mesmo nome-base", () => {
    const base = "0123456789abcdef0123456789abcdef";
    expect(caminhosDaFoto(REST, PROD, base)).toEqual({
      miniatura: `${REST}/${PROD}/${base}-320.webp`,
      cheia: `${REST}/${PROD}/${base}-960.webp`,
    });
  });

  it("o nome-base é aleatório (32 hex) e novo a cada chamada", () => {
    const a = novoNomeBase();
    const b = novoNomeBase();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
    expect(caminhosDaFoto(REST, PROD).miniatura).not.toBe(caminhosDaFoto(REST, PROD).miniatura);
  });

  it("recusa ids e nomes fora do formato (nada de ../ nem de letras maiúsculas)", () => {
    expect(() => caminhosDaFoto("x", PROD)).toThrow();
    expect(() => caminhosDaFoto(REST, "../..")).toThrow();
    expect(() => caminhosDaFoto(REST, PROD, "curto")).toThrow();
    expect(() => caminhosDaFoto(REST, PROD, "A".repeat(32))).toThrow();
  });

  it("caminhosPertencem confere pasta, tamanhos e o mesmo nome-base", () => {
    const { miniatura, cheia } = caminhosDaFoto(REST, PROD);
    expect(caminhosPertencem(REST, PROD, miniatura, cheia)).toBe(true);
    expect(caminhosPertencem(REST, PROD, cheia, miniatura)).toBe(false); // trocadas
    expect(caminhosPertencem(REST, PROD, miniatura, caminhosDaFoto(REST, PROD).cheia)).toBe(false);
    expect(caminhosPertencem("22222222-2222-4222-8222-222222222222", PROD, miniatura, cheia)).toBe(
      false,
    );
    expect(caminhosPertencem(REST, "(.*)", miniatura, cheia)).toBe(false); // sem regex injetada
    expect(
      caminhosPertencem(REST, PROD, `${REST}/${PROD}/x/../${"a".repeat(32)}-320.webp`, cheia),
    ).toBe(false);
  });
});

describe("recorte quadrado", () => {
  it("sem zoom: o maior quadrado, centralizado", () => {
    expect(calcularRecorte({ largura: 1600, altura: 900 })).toEqual({ lado: 900, x: 350, y: 0 });
    expect(calcularRecorte({ largura: 900, altura: 1600 })).toEqual({ lado: 900, x: 0, y: 350 });
    expect(calcularRecorte({ largura: 500, altura: 500 })).toEqual({ lado: 500, x: 0, y: 0 });
  });

  it("zoom aproxima e deslocamento encosta nas bordas, sempre dentro da imagem", () => {
    const base = { largura: 1000, altura: 800 };
    expect(calcularRecorte({ ...base, zoom: 2 })).toEqual({ lado: 400, x: 300, y: 200 });
    expect(calcularRecorte({ ...base, zoom: 2, deslocamentoX: -1, deslocamentoY: -1 })).toEqual({
      lado: 400,
      x: 0,
      y: 0,
    });
    expect(calcularRecorte({ ...base, zoom: 2, deslocamentoX: 1, deslocamentoY: 1 })).toEqual({
      lado: 400,
      x: 600,
      y: 400,
    });
  });

  it("valores absurdos são limitados e o recorte nunca sai da imagem nem passa de 1 px a menos", () => {
    for (const entrada of [
      { largura: 1000, altura: 800, zoom: 100, deslocamentoX: 50, deslocamentoY: -50 },
      { largura: 1000, altura: 800, zoom: 0.1, deslocamentoX: NaN, deslocamentoY: Infinity },
      { largura: 3, altura: 2, zoom: ZOOM_MAXIMO },
      { largura: 1, altura: 1, zoom: 4 },
    ]) {
      const r = calcularRecorte(entrada);
      expect(r.lado).toBeGreaterThanOrEqual(1);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.lado).toBeLessThanOrEqual(entrada.largura);
      expect(r.y + r.lado).toBeLessThanOrEqual(entrada.altura);
    }
    expect(calcularRecorte({ largura: 1000, altura: 800, zoom: 100 }).lado).toBe(200); // zoom 4
  });

  it("imagem sem tamanho é recusada", () => {
    expect(() => calcularRecorte({ largura: 0, altura: 10 })).toThrow();
    expect(() => calcularRecorte({ largura: 10, altura: NaN })).toThrow();
  });
});

describe("qualidade do WebP", () => {
  // codificador falso: o tamanho cresce com a qualidade
  const codificador = (bytesNaQualidadeMaxima: number) =>
    vi.fn(async (q: number) => Math.round(bytesNaQualidadeMaxima * q * q));

  it("se já cabe na qualidade máxima, usa a máxima (uma só codificação)", async () => {
    const cod = codificador(10_000);
    const r = await escolherQualidade(cod, FOTO.miniatura.alvoBytes);
    expect(r).toMatchObject({ qualidade: 0.92, noAlvo: true });
    expect(cod).toHaveBeenCalledTimes(1);
  });

  it("acha a MAIOR qualidade que cabe no alvo, por busca binária", async () => {
    const cod = codificador(60_000); // q² * 60000 <= 25600  =>  q <= ~0.653
    const r = await escolherQualidade(cod, FOTO.miniatura.alvoBytes);
    expect(r.noAlvo).toBe(true);
    expect(r.bytes).toBeLessThanOrEqual(FOTO.miniatura.alvoBytes);
    expect(r.qualidade).toBeGreaterThan(0.6);
    expect(r.qualidade).toBeLessThan(0.66);
    expect(cod.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("se nem a qualidade mínima cabe, devolve a mínima sinalizando que ficou fora do alvo", async () => {
    const r = await escolherQualidade(codificador(1_000_000), FOTO.cheia.alvoBytes);
    expect(r).toMatchObject({ qualidade: 0.4, noAlvo: false });
  });
});

describe("arquivo e limites", () => {
  it("o teto é o do balde (512 KB) e só WebP", () => {
    expect(arquivoDeFotoValido({ type: "image/webp", size: 1000 })).toBe(true);
    expect(arquivoDeFotoValido({ type: "image/webp", size: FOTO.maximoBytes })).toBe(true);
    expect(arquivoDeFotoValido({ type: "image/webp", size: FOTO.maximoBytes + 1 })).toBe(false);
    expect(arquivoDeFotoValido({ type: "image/png", size: 1000 })).toBe(false);
    expect(arquivoDeFotoValido({ type: "image/webp", size: 0 })).toBe(false);
    expect(FOTO.fundo).toBe("#F1F0EA");
    expect(FOTO.miniatura.lado).toBe(320);
    expect(FOTO.cheia.lado).toBe(960);
  });
});

describe("apagar fotos antigas (no que der)", () => {
  it("apaga só os caminhos preenchidos, no balde das fotos", async () => {
    const remove = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ remove }));
    const falhas = await apagarFotosAntigas({ from }, ["a", null, "b", undefined, ""]);
    expect(falhas).toBe(0);
    expect(from).toHaveBeenCalledWith(BUCKET_DE_FOTOS);
    expect(remove).toHaveBeenCalledWith(["a", "b"]);
  });

  it("sem nada para apagar, nem chama o Storage", async () => {
    const from = vi.fn();
    expect(await apagarFotosAntigas({ from }, [null, null])).toBe(0);
    expect(from).not.toHaveBeenCalled();
  });

  it("falha do Storage (erro ou exceção) vira contagem e log, nunca exceção", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const erro = { from: () => ({ remove: async () => ({ error: { message: "x" } }) }) };
    expect(await apagarFotosAntigas(erro, ["a"])).toBe(1);
    const cai = {
      from: () => ({
        remove: async () => {
          throw new Error("rede");
        },
      }),
    };
    expect(await apagarFotosAntigas(cai, ["a"])).toBe(1);
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain("a/"); // sem caminho no log
    log.mockRestore();
  });
});
