import { drinkImageUrl } from "@/lib/pedidos/catalogo";
import type { MenuResult } from "@/lib/pedidos/contratos";

/**
 * O cardápio na forma que o painel do balcão usa ("Lançar pedido" e "Esgotados"): categorias na
 * ordem do cardápio, cada bebida com o que precisa para listar e somar. O que NÃO está aqui de
 * propósito: se a bebida está esgotada. Isso vem do retrato do painel (`sold_out`), que é ao vivo;
 * o cardápio em cache (`getMenu`) só se atualiza no próximo carregamento da página.
 */
export type BebidaDoBalcao = {
  id: string;
  name: string;
  priceCents: number;
  alcoholic: boolean;
  /** ícone da categoria, para o lugar da foto */
  icon: string | null;
  thumbUrl: string | null;
};

export type CategoriaDoBalcao = {
  id: string;
  name: string;
  icon: string | null;
  bebidas: BebidaDoBalcao[];
};

export function catalogoDoBalcao(
  menu: MenuResult | null,
  supabaseUrl: string | undefined,
): CategoriaDoBalcao[] {
  if (!menu || !menu.ok) return [];
  return menu.categories
    .filter((categoria) => categoria.products.length > 0)
    .map((categoria) => ({
      id: categoria.id,
      name: categoria.name,
      icon: categoria.icon,
      bebidas: categoria.products.map((produto) => ({
        id: produto.id,
        name: produto.name,
        priceCents: produto.price_cents,
        alcoholic: produto.is_alcoholic,
        icon: categoria.icon,
        thumbUrl: drinkImageUrl(produto.image_thumb_path, supabaseUrl),
      })),
    }));
}

export function todasAsBebidas(categorias: readonly CategoriaDoBalcao[]): BebidaDoBalcao[] {
  return categorias.flatMap((c) => c.bebidas);
}
