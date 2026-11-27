import { describe, expect, it } from "vitest";
import {
  lerHorario,
  montarCardapioDaGestao,
  textoSemFoto,
  type LinhaDeBebida,
  type LinhaDeCategoria,
} from "./cardapio";

const REST = "11111111-1111-4111-8111-111111111111";

const categoria = (id: string, name: string, sort_order: number): LinhaDeCategoria => ({
  id,
  name,
  icon: "beer",
  sort_order,
});
const bebida = (
  id: string,
  category_id: string,
  name: string,
  sort_order: number,
  extra: Partial<LinhaDeBebida> = {},
): LinhaDeBebida => ({
  id,
  category_id,
  name,
  description: null,
  price_cents: 1000,
  image_thumb_path: null,
  image_full_path: null,
  image_credit: null,
  image_source_url: null,
  is_available: true,
  is_alcoholic: false,
  is_featured: false,
  sort_order,
  ...extra,
});

describe("montarCardapioDaGestao", () => {
  const categorias = [
    categoria("c2", "Drinks", 20),
    categoria("c1", "Cervejas", 10),
    categoria("c3", "Vazia", 30),
  ];
  const foto = {
    image_thumb_path: `${REST}/b1/${"a".repeat(32)}-320.webp`,
    image_full_path: `${REST}/b1/${"a".repeat(32)}-960.webp`,
  };
  const bebidas = [
    bebida("b2", "c1", "Original", 20),
    bebida("b1", "c1", "Heineken", 10, foto),
    bebida("b3", "c2", "Caipirinha", 10, { is_available: false, is_alcoholic: true }),
  ];

  it("categorias e bebidas na ordem do cliente; categoria vazia continua na gestão", () => {
    const r = montarCardapioDaGestao(categorias, bebidas, "http://127.0.0.1:54321");
    expect(r.categorias.map((c) => c.nome)).toEqual(["Cervejas", "Drinks", "Vazia"]);
    expect(r.categorias[0].bebidas.map((b) => b.nome)).toEqual(["Heineken", "Original"]);
    expect(r.categorias[2].bebidas).toEqual([]);
    expect(r.categorias[1].bebidas[0]).toMatchObject({
      disponivel: false,
      contemAlcool: true,
      precoCentavos: 1000,
    });
  });

  it("endereço público da foto (bucket bebidas) e contagem de bebidas sem foto", () => {
    const r = montarCardapioDaGestao(categorias, bebidas, "http://127.0.0.1:54321");
    const heineken = r.categorias[0].bebidas[0];
    expect(heineken.semFoto).toBe(false);
    expect(heineken.fotoMiniaturaUrl).toBe(
      `http://127.0.0.1:54321/storage/v1/object/public/bebidas/${foto.image_thumb_path}`,
    );
    expect(heineken.fotoCheiaUrl).toBe(
      `http://127.0.0.1:54321/storage/v1/object/public/bebidas/${foto.image_full_path}`,
    );
    expect(r.categorias[0].bebidas[1]).toMatchObject({ semFoto: true, fotoMiniaturaUrl: null });
    expect(r.bebidasSemFoto).toBe(2);
  });

  it("textoSemFoto: nada, singular e plural", () => {
    expect(textoSemFoto(0)).toBeNull();
    expect(textoSemFoto(1)).toBe("1 bebida sem foto");
    expect(textoSemFoto(2)).toBe("2 bebidas sem foto");
  });
});

describe("lerHorario", () => {
  it("lê o horário válido, e o que fugir do formato vira 'sem restrição' (nunca quebra a tela)", () => {
    expect(lerHorario({ mon: [{ open: "18:00", close: "02:00" }] })).toEqual({
      mon: [{ open: "18:00", close: "02:00" }],
    });
    expect(lerHorario(null)).toBeNull();
    expect(lerHorario(undefined)).toBeNull();
    expect(lerHorario({ mon: "x" })).toBeNull();
    expect(lerHorario("texto")).toBeNull();
  });
});
