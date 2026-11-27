import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import type { CatalogProduct } from "@/lib/pedidos/catalogo";
import { AddControl } from "./add-control";
import { DetailsTrigger } from "./details-trigger";
import { DrinkPhoto } from "./drink-photo";

type ProductCardProps = {
  token: string;
  product: CatalogProduct;
  /** Pedidos fechados: o botão de adicionar dá lugar a esta mensagem. */
  closedMessage: string | null;
  /** As primeiras fotos carregam já; as outras sob demanda. */
  priority?: boolean;
};

/**
 * Cartão da bebida (C1), de SERVIDOR: foto 104 x 104, nome em até 2 linhas, descrição em até 2
 * linhas, preço e o controle de adicionar. Só o controle (AddControl) e o gatilho dos detalhes
 * são de navegador, então o cardápio já chega legível antes de qualquer JavaScript.
 *
 * Tocar no cartão (foto, nome ou texto) abre os detalhes: o botão do nome é esticado sobre o cartão
 * inteiro (::after) e o controle de adicionar fica por cima (z-10). É um alvo só no teclado e no
 * leitor de tela. Adicionado: a borda de destaque vem de `has-[[data-added]]`, sem JavaScript no cartão.
 * Esgotado: acinzentado, sem botão, com a palavra ESGOTADO.
 */
export function ProductCard({ token, product, closedMessage, priority = false }: ProductCardProps) {
  const { soldOut } = product;

  return (
    <article
      className={cn(
        "relative flex flex-col gap-3 rounded-card border-2 p-3 @min-[17.5rem]:flex-row",
        soldOut
          ? "border-line bg-surface-2"
          : "border-line bg-surface has-[[data-added]]:border-primary has-[[data-added]]:bg-primary-soft",
      )}
    >
      <DrinkPhoto
        src={product.thumbUrl}
        icon={product.icon}
        variant="card"
        priority={priority}
        className={cn("@max-[17.5rem]:size-photo-sm", soldOut && "opacity-60 grayscale")}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className={cn("min-w-0 text-item break-words", soldOut ? "text-muted" : "text-fg")}>
            <DetailsTrigger
              productId={product.id}
              className="block w-full text-left after:absolute after:inset-0 after:content-['']"
            >
              <span className="line-clamp-2">{product.name}</span>
            </DetailsTrigger>
          </h3>
          {product.alcoholic && (
            <Badge className="shrink-0">
              +18<span className="sr-only"> para maiores de 18 anos</span>
            </Badge>
          )}
        </div>
        {product.description && (
          <p className="line-clamp-2 text-desc text-muted">{product.description}</p>
        )}
        <p className={cn("text-item tabular-nums", soldOut ? "text-muted" : "text-fg")}>
          {formatBRL(product.priceCents)}
        </p>

        {soldOut ? (
          <div className="mt-auto">
            <p className="text-desc font-bold tracking-wide text-muted">ESGOTADO</p>
            <p className="text-desc text-muted">Volta em breve</p>
          </div>
        ) : (
          <div className="relative z-10 mt-auto flex flex-col items-end">
            <AddControl
              token={token}
              productId={product.id}
              name={product.name}
              closedMessage={closedMessage}
            />
          </div>
        )}
      </div>
    </article>
  );
}
