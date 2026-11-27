import { describe, expect, it } from "vitest";
import { buildCatalog, categoryHasAlcohol, DRINK_IMAGES_BUCKET, drinkImageUrl } from "./catalogo";
import type { MenuCategory, MenuProduct } from "./contratos";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number, extra: Partial<MenuProduct> = {}): MenuProduct => ({
  id: id(n),
  name: `Bebida ${n}`,
  description: null,
  price_cents: 1000 + n,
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
const category = (n: number, products: MenuProduct[]): MenuCategory => ({
  id: id(900 + n),
  name: `Categoria ${n}`,
  icon: "beer",
  sort_order: n,
  products,
});

describe("drinkImageUrl", () => {
  it("monta o endereço público do Storage direto, sem otimizador", () => {
    expect(drinkImageUrl("fotos/heineken-3f2a.webp", "http://127.0.0.1:54321")).toBe(
      `http://127.0.0.1:54321/storage/v1/object/public/${DRINK_IMAGES_BUCKET}/fotos/heineken-3f2a.webp`,
    );
  });

  it("sem caminho ou sem endereço do Supabase: sem foto", () => {
    expect(drinkImageUrl(null, "http://x")).toBeNull();
    expect(drinkImageUrl("", "http://x")).toBeNull();
    expect(drinkImageUrl("a.webp", undefined)).toBeNull();
  });

  it("codifica o nome do arquivo e não deixa subir de pasta", () => {
    expect(drinkImageUrl("../a b/ç.webp", "https://x.supabase.co/")).toBe(
      `https://x.supabase.co/storage/v1/object/public/${DRINK_IMAGES_BUCKET}/a%20b/%C3%A7.webp`,
    );
  });
});

describe("buildCatalog", () => {
  const menu = {
    categories: [
      category(1, [
        product(1, { is_alcoholic: true, image_thumb_path: "t1.webp", image_full_path: "f1.webp" }),
        product(2, { is_available: false }),
      ]),
      category(2, [product(3, { image_thumb_path: "t3.webp" })]),
    ],
  };

  it("indexa por id com preço atual, esgotado, +18, ícone e fotos", () => {
    const catalog = buildCatalog(menu, "http://127.0.0.1:54321");
    expect(Object.keys(catalog)).toHaveLength(3);
    expect(catalog[id(1)]).toMatchObject({
      name: "Bebida 1",
      priceCents: 1001,
      alcoholic: true,
      soldOut: false,
      icon: "beer",
    });
    expect(catalog[id(1)].thumbUrl).toContain("/t1.webp");
    expect(catalog[id(1)].fullUrl).toContain("/f1.webp");
    expect(catalog[id(2)].soldOut).toBe(true);
    expect(catalog[id(2)].thumbUrl).toBeNull();
  });

  it("sem versão cheia, a folha usa a miniatura", () => {
    expect(buildCatalog(menu, "http://x")[id(3)].fullUrl).toContain("/t3.webp");
  });

  it("categoryHasAlcohol", () => {
    expect(categoryHasAlcohol(menu.categories[0])).toBe(true);
    expect(categoryHasAlcohol(menu.categories[1])).toBe(false);
  });
});
