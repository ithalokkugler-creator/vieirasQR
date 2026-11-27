import type { Catalog } from "@/lib/pedidos/catalogo";
import { categoryHasAlcohol } from "@/lib/pedidos/catalogo";
import type { MenuOk, TableLookupOk } from "@/lib/pedidos/contratos";
import { Notice } from "@/components/ui/notice";
import { AtualizarAoVoltar } from "./atualizar-ao-voltar";
import { AvisoSemInternet } from "./aviso-sem-internet";
import { BarraPedido } from "./barra-pedido";
import { BuscaCardapio } from "./busca-cardapio";
import { ChamarAtendente } from "./chamar-atendente";
import { ComandaCliente } from "./comanda-cliente";
import { CLIENT_ROOT_ID, categorySectionId } from "./ids";
import { FaixaCategorias, type CategoryTab } from "./faixa-categorias";
import { ProductCard } from "./product-card";
import { Rodape } from "./rodape";
import { TopoMesa } from "./topo-mesa";

type CardapioViewProps = {
  token: string;
  table: TableLookupOk;
  menu: MenuOk;
  catalog: Catalog;
  closedMessage: string | null;
};

const FEATURED_ID = "destaques";
const SEARCH_MIN_DRINKS = 12;

function normalizeSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * C1: o cardápio inteiro, de SERVIDOR. Chega pronto no HTML (legível antes do JavaScript); só os
 * controles de adicionar, a faixa de categorias, a busca, a barra do pedido e a folha de detalhes são ilhas.
 */
export function CardapioView({ token, table, menu, catalog, closedMessage }: CardapioViewProps) {
  const categories = menu.categories.filter((c) => c.products.length > 0);
  const featured = categories.flatMap((c) =>
    c.products.filter((p) => p.is_featured).map((p) => ({ product: p, categoryName: c.name })),
  );
  const totalProducts = Object.keys(catalog).length;

  const tabs: CategoryTab[] = [
    ...(featured.length > 0 ? [{ id: FEATURED_ID, label: "Destaques" }] : []),
    ...categories.map((c) => ({ id: c.id, label: c.name })),
  ];

  // Só as 3 primeiras fotos carregam já; as outras, sob demanda.
  const eager = new Set(
    categories
      .flatMap((c) => c.products)
      .slice(0, 3)
      .map((p) => p.id),
  );

  return (
    <main id={CLIENT_ROOT_ID} className="mx-auto w-full max-w-client px-4">
      <TopoMesa restaurantName={table.restaurant_name} tableNumber={table.table_number}>
        <div className="@container">
          <div className="grid grid-cols-1 gap-2 @[15rem]:grid-cols-2">
            <ComandaCliente token={token} catalog={catalog} />
            <ChamarAtendente token={token} compact />
          </div>
        </div>
      </TopoMesa>

      <AtualizarAoVoltar />
      <AvisoSemInternet className="mt-4" />

      {closedMessage && (
        <Notice className="mt-4" data-testid="pedidos-fechados">
          {closedMessage}
        </Notice>
      )}
      {menu.restaurant.notice && <Notice className="mt-4">{menu.restaurant.notice}</Notice>}

      <FaixaCategorias tabs={tabs} />

      {totalProducts >= SEARCH_MIN_DRINKS && <BuscaCardapio />}

      <div className="space-y-8 pt-4 pb-8">
        {featured.length > 0 && (
          <section
            id={categorySectionId(FEATURED_ID)}
            data-featured-section=""
            aria-labelledby="titulo-destaques"
            className="scroll-mt-[4.75rem] space-y-3"
          >
            <h2 id="titulo-destaques" className="text-category text-fg">
              Destaques
            </h2>
            <ul className="space-y-3">
              {featured.map(({ product, categoryName }) => (
                <li
                  key={product.id}
                  className="@container"
                  data-product-item=""
                  data-search-text={normalizeSearchText(
                    [product.name, product.description ?? "", categoryName]
                      .filter(Boolean)
                      .join(" "),
                  )}
                  data-alcoholic={product.is_alcoholic ? "true" : "false"}
                >
                  <ProductCard
                    token={token}
                    product={catalog[product.id]}
                    closedMessage={closedMessage}
                    priority={eager.has(product.id)}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}

        {categories.map((category) => (
          <section
            key={category.id}
            id={categorySectionId(category.id)}
            data-category-section=""
            aria-labelledby={`titulo-${category.id}`}
            className="scroll-mt-[4.75rem] space-y-3"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0">
              <h2 id={`titulo-${category.id}`} className="text-category text-fg">
                {category.name}
              </h2>
              {categoryHasAlcohol(category) && (
                <p className="text-desc text-muted">para maiores de 18 anos</p>
              )}
            </div>
            <ul className="space-y-3">
              {category.products.map((product) => (
                <li
                  key={product.id}
                  className="@container"
                  data-product-item=""
                  data-search-text={normalizeSearchText(
                    [product.name, product.description ?? "", category.name]
                      .filter(Boolean)
                      .join(" "),
                  )}
                  data-alcoholic={product.is_alcoholic ? "true" : "false"}
                >
                  <ProductCard
                    token={token}
                    product={catalog[product.id]}
                    closedMessage={closedMessage}
                    priority={eager.has(product.id)}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <Rodape serviceFeePercent={menu.restaurant.service_fee_percent} />

      <BarraPedido token={token} catalog={catalog} closedMessage={closedMessage} />
    </main>
  );
}
