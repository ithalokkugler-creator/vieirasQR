import { describe, expect, it } from "vitest";
import type { BebidaDaGestao } from "./cardapio";
import {
  campoDaRecusa,
  camposIniciais,
  camposMudaram,
  CREDITO_FOTO_PROPRIA,
  entradaDaBebida,
  validarBebida,
  type CamposDaBebida,
} from "./formulario";

const CAT = "11111111-1111-4111-8111-111111111111";
const BEBIDA: BebidaDaGestao = {
  id: "22222222-2222-4222-8222-222222222222",
  categoriaId: CAT,
  nome: "Heineken long neck",
  descricao: "330 ml, bem gelada",
  precoCentavos: 1400,
  fotoMiniaturaUrl: null,
  fotoCheiaUrl: null,
  semFoto: true,
  creditoDaFoto: null,
  origemDaFoto: null,
  disponivel: true,
  contemAlcool: true,
  destaque: false,
};

const completo = (extra: Partial<CamposDaBebida> = {}): CamposDaBebida => ({
  ...camposIniciais(null, CAT),
  nome: "Guaraná",
  preco: "R$ 6,00",
  ...extra,
});

describe("camposIniciais", () => {
  it("bebida nova: vazia, disponível, na categoria escolhida", () => {
    expect(camposIniciais(null, CAT)).toMatchObject({
      nome: "",
      preco: "",
      categoriaId: CAT,
      disponivel: true,
      contemAlcool: false,
      destaque: false,
      origem: "nenhuma",
    });
  });

  it("bebida existente: preço mascarado e origem lida do crédito e do link", () => {
    expect(camposIniciais(BEBIDA, CAT)).toMatchObject({
      nome: "Heineken long neck",
      descricao: "330 ml, bem gelada",
      preco: "R$ 14,00",
      origem: "nenhuma",
    });
    expect(camposIniciais({ ...BEBIDA, creditoDaFoto: CREDITO_FOTO_PROPRIA }, CAT).origem).toBe(
      "propria",
    );
    expect(
      camposIniciais(
        { ...BEBIDA, creditoDaFoto: "Fulano", origemDaFoto: "https://exemplo.com/f" },
        CAT,
      ),
    ).toMatchObject({
      origem: "outra",
      origemLink: "https://exemplo.com/f",
      origemCredito: "Fulano",
    });
  });
});

describe("validarBebida", () => {
  it("bebida completa não tem erro", () => {
    expect(validarBebida(completo(), [CAT])).toEqual({});
  });

  it("frases simples, ao lado do campo", () => {
    const erros = validarBebida(completo({ nome: "  ", preco: "", categoriaId: "x" }), [CAT]);
    expect(erros).toEqual({
      nome: "Escreva o nome da bebida.",
      preco: "Coloque o preço da bebida.",
      categoria: "Escolha a categoria da bebida.",
    });
  });

  it("limites: nome 40, descrição 80, preço de R$ 0,01 a R$ 5.000,00", () => {
    expect(validarBebida(completo({ nome: "a".repeat(40) }), [CAT]).nome).toBeUndefined();
    expect(validarBebida(completo({ nome: "a".repeat(41) }), [CAT]).nome).toContain("40");
    expect(validarBebida(completo({ descricao: "a".repeat(80) }), [CAT]).descricao).toBeUndefined();
    expect(validarBebida(completo({ descricao: "a".repeat(81) }), [CAT]).descricao).toContain("80");
    expect(validarBebida(completo({ preco: "R$ 5.000,01" }), [CAT]).preco).toContain("5.000,00");
    expect(validarBebida(completo({ preco: "R$ 5.000,00" }), [CAT]).preco).toBeUndefined();
  });

  it("origem 'outra' pede um link http(s) de verdade; 'própria' e 'nenhuma' não pedem nada", () => {
    expect(
      validarBebida(completo({ origem: "outra", origemLink: "" }), [CAT]).origemLink,
    ).toContain("http");
    expect(
      validarBebida(completo({ origem: "outra", origemLink: "pexels.com/foto" }), [CAT]).origemLink,
    ).toBeDefined();
    expect(
      validarBebida(completo({ origem: "outra", origemLink: "https://www.pexels.com/foto/1" }), [
        CAT,
      ]),
    ).toEqual({});
    expect(validarBebida(completo({ origem: "propria", origemLink: "lixo" }), [CAT])).toEqual({});
  });
});

describe("entradaDaBebida", () => {
  it("apara os textos, converte o preço e esvazia o que está em branco", () => {
    expect(
      entradaDaBebida(completo({ nome: "  Guaraná ", descricao: "   ", preco: "R$ 6,50" })),
    ).toEqual({
      categoriaId: CAT,
      nome: "Guaraná",
      descricao: null,
      precoCentavos: 650,
      contemAlcool: false,
      destaque: false,
      disponivel: true,
      creditoDaFoto: null,
      origemDaFoto: null,
    });
  });

  it("foto própria grava só o crédito; outra origem grava o link e o crédito", () => {
    expect(entradaDaBebida(completo({ origem: "propria" }))).toMatchObject({
      creditoDaFoto: CREDITO_FOTO_PROPRIA,
      origemDaFoto: null,
    });
    expect(
      entradaDaBebida(
        completo({
          origem: "outra",
          origemLink: " https://exemplo.com/f ",
          origemCredito: " Fulano ",
        }),
      ),
    ).toMatchObject({ creditoDaFoto: "Fulano", origemDaFoto: "https://exemplo.com/f" });
    expect(
      entradaDaBebida(completo({ origem: "outra", origemLink: "https://exemplo.com/f" })),
    ).toMatchObject({ creditoDaFoto: null });
  });
});

describe("camposMudaram", () => {
  it("só mudanças reais contam (espaço nas pontas e lixo de origem não)", () => {
    const inicial = camposIniciais(BEBIDA, CAT);
    expect(camposMudaram({ ...inicial }, inicial)).toBe(false);
    expect(camposMudaram({ ...inicial, nome: "  Heineken long neck " }, inicial)).toBe(false);
    expect(camposMudaram({ ...inicial, origemLink: "sobra" }, inicial)).toBe(false);
    expect(camposMudaram({ ...inicial, nome: "Outra" }, inicial)).toBe(true);
    expect(camposMudaram({ ...inicial, destaque: true }, inicial)).toBe(true);
    expect(camposMudaram({ ...inicial, preco: "R$ 15,00" }, inicial)).toBe(true);
  });
});

describe("campoDaRecusa", () => {
  it("liga cada recusa ao campo certo", () => {
    expect(campoDaRecusa("nome_repetido")).toBe("nome");
    expect(campoDaRecusa("preco_invalido")).toBe("preco");
    expect(campoDaRecusa("descricao_longa")).toBe("descricao");
    expect(campoDaRecusa("categoria_invalida")).toBe("categoria");
    expect(campoDaRecusa("origem_invalida")).toBe("origemLink");
    expect(campoDaRecusa("credito_longo")).toBe("origemCredito");
    expect(campoDaRecusa("erro_interno")).toBeNull();
  });
});
