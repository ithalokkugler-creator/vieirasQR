import type { MenuCategory, MenuOk, MenuProduct } from "./contratos";

/**
 * O cardápio na forma que as ilhas do navegador usam (barra do pedido, folha de detalhes e conferência):
 * um mapa id -> bebida, com tudo já resolvido pelo servidor (endereço da foto, ícone da categoria).
 * O preço aqui é o do cardápio ATUAL; é ele que vale na tela, e nunca é enviado ao servidor.
 */

export type CatalogProduct = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  /** Miniatura (cartão da lista) e foto cheia (folha de detalhes). Nulos = sem foto: vale o ícone. */
  thumbUrl: string | null;
  fullUrl: string | null;
  /** Ícone da categoria, para o lugar da foto enquanto ela não existe. */
  icon: string | null;
  soldOut: boolean;
  alcoholic: boolean;
};

export type Catalog = Record<string, CatalogProduct>;

/** Bucket público do Supabase Storage com as fotos (a etapa 4 cria o bucket e envia os arquivos). */
export const DRINK_IMAGES_BUCKET = "bebidas";

/**
 * Endereço público de uma foto no Supabase Storage. Direto do Storage, sem passar pela otimização de
 * imagens (paga) da Vercel nem pela transformação (plano Pro) do Supabase: as duas versões (miniatura
 * e cheia) já são gravadas no tamanho certo no envio (preparação, seção 13.1).
 */
export function drinkImageUrl(path: string | null, supabaseUrl: string | undefined): string | null {
  if (!path || !supabaseUrl) return null;
  const base = supabaseUrl.replace(/\/+$/, "");
  const encoded = path
    .split("/")
    .filter((part) => part !== "" && part !== "." && part !== "..")
    .map(encodeURIComponent)
    .join("/");
  if (encoded === "") return null;
  return `${base}/storage/v1/object/public/${DRINK_IMAGES_BUCKET}/${encoded}`;
}

export function toCatalogProduct(
  product: MenuProduct,
  category: Pick<MenuCategory, "icon">,
  supabaseUrl: string | undefined,
): CatalogProduct {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    priceCents: product.price_cents,
    thumbUrl: drinkImageUrl(product.image_thumb_path, supabaseUrl),
    fullUrl: drinkImageUrl(product.image_full_path ?? product.image_thumb_path, supabaseUrl),
    icon: category.icon,
    soldOut: !product.is_available,
    alcoholic: product.is_alcoholic,
  };
}

export function buildCatalog(menu: Pick<MenuOk, "categories">, supabaseUrl: string | undefined) {
  const catalog: Catalog = {};
  for (const category of menu.categories) {
    for (const product of category.products) {
      catalog[product.id] = toCatalogProduct(product, category, supabaseUrl);
    }
  }
  return catalog;
}

/** A categoria tem alguma bebida alcoólica? (leva o aviso "para maiores de 18 anos") */
export function categoryHasAlcohol(category: Pick<MenuCategory, "products">): boolean {
  return category.products.some((p) => p.is_alcoholic);
}
