"use client";

import { ProductCard } from "@/components/cliente/product-card";
import type { CatalogProduct } from "@/lib/pedidos/catalogo";

/**
 * A prévia da bebida como o CLIENTE vê, em claro ou em escuro (G2). É o próprio cartão do cardápio do
 * cliente (`ProductCard`), dentro de um pedaço da página com tema fixo (`data-tema-previa`, em
 * src/styles/tokens.css): assim os dois temas aparecem lado a lado, qualquer que seja o tema do
 * painel. `inert`: é só para olhar; nada ali recebe foco, clique nem entra na ordem do Tab.
 */
export function PreviaDoCartao({
  produto,
  tema,
}: {
  produto: CatalogProduct;
  tema: "claro" | "escuro";
}) {
  return (
    <div
      data-tema-previa={tema}
      data-testid={`previa-${tema}`}
      className="rounded-card border-2 border-line bg-page p-3 text-fg"
    >
      <div className="@container" inert>
        {/* O token só dá nome ao pedido guardado no aparelho; aqui nada é adicionado (inert). */}
        <ProductCard token="previa-da-gestao" product={produto} closedMessage={null} />
      </div>
    </div>
  );
}
