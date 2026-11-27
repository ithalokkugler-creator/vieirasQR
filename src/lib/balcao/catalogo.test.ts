import { describe, expect, it } from "vitest";
import type { MenuResult } from "@/lib/pedidos/contratos";
import { catalogoDoBalcao, todasAsBebidas } from "./catalogo";

const produto = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  name: `Bebida ${n}`,
  description: null,
  price_cents: 1000 * n,
  image_thumb_path: null,
  image_full_path: null,
  image_credit: null,
  image_source_url: null,
  is_available: true,
  is_alcoholic: false,
  is_featured: false,
  sort_order: n,
  ...extra,
});

const menu = (categories: unknown): MenuResult =>
  ({
    ok: true,
    restaurant: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Vieiras",
      logo_path: null,
      accent_color: null,
      notice: null,
      service_fee_percent: 10,
    },
    categories,
  }) as MenuResult;

describe("cardápio do balcão", () => {
  it("mantém a ordem das categorias, traz preço, álcool e o endereço da foto", () => {
    const resultado = catalogoDoBalcao(
      menu([
        {
          id: "c1",
          name: "Cervejas",
          icon: "beer",
          sort_order: 1,
          products: [produto(1, { is_alcoholic: true, image_thumb_path: "a/b.webp" }), produto(2)],
        },
        { id: "c2", name: "Vazia", icon: null, sort_order: 2, products: [] },
        { id: "c3", name: "Sem álcool", icon: "soda", sort_order: 3, products: [produto(3)] },
      ]),
      "http://127.0.0.1:54321",
    );
    expect(resultado.map((c) => c.name)).toEqual(["Cervejas", "Sem álcool"]); // categoria vazia some
    const [primeira] = resultado[0].bebidas;
    expect(primeira).toMatchObject({ name: "Bebida 1", priceCents: 1000, alcoholic: true });
    expect(primeira.thumbUrl).toBe(
      "http://127.0.0.1:54321/storage/v1/object/public/bebidas/a/b.webp",
    );
    expect(resultado[0].bebidas[1].thumbUrl).toBeNull();
    expect(todasAsBebidas(resultado).map((b) => b.name)).toEqual([
      "Bebida 1",
      "Bebida 2",
      "Bebida 3",
    ]);
  });

  it("sem cardápio (falha de leitura ou restaurante inexistente), lista vazia", () => {
    expect(catalogoDoBalcao(null, undefined)).toEqual([]);
    expect(catalogoDoBalcao({ ok: false, code: "nao_encontrado" }, undefined)).toEqual([]);
  });
});
