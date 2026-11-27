import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import { Badge } from "./badge";
import { Button } from "./button";
import { GlassIcon, PlusIcon } from "./icons";
import { QuantityStepper } from "./quantity-stepper";

export type DrinkCardProps = {
  name: string;
  description?: string;
  priceCents: number;
  /** 0 = ainda não adicionada (mostra "+ Adicionar"); 1 ou mais = mostra o contador */
  quantity?: number;
  soldOut?: boolean;
  alcoholic?: boolean;
  /** Foto da bebida (104 x 104 px). Sem foto, aparece um copo no lugar. */
  photo?: ReactNode;
  onAdd?: () => void;
  onIncrement?: () => void;
  onDecrement?: () => void;
  className?: string;
};

/**
 * Cartão de bebida do cardápio do cliente (tela C1): normal, adicionado (com contador) e esgotado.
 * Sem hooks: o estado fica com quem usa (a lista do cardápio).
 */
export function DrinkCard({
  name,
  description,
  priceCents,
  quantity = 0,
  soldOut = false,
  alcoholic = false,
  photo,
  onAdd,
  onIncrement,
  onDecrement,
  className,
}: DrinkCardProps) {
  const added = !soldOut && quantity > 0;

  return (
    <article
      className={cn(
        "flex gap-3 rounded-card border-2 p-3",
        soldOut && "border-line bg-surface-2",
        added && "border-primary bg-primary-soft",
        !soldOut && !added && "border-line bg-surface",
        className,
      )}
    >
      <div className="grid size-photo shrink-0 place-items-center overflow-hidden rounded-control bg-surface-2 text-muted">
        {photo ?? <GlassIcon width="2.5rem" height="2.5rem" />}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 text-item text-fg">{name}</h3>
          {alcoholic && <Badge className="shrink-0">+18</Badge>}
        </div>
        {description && <p className="line-clamp-2 text-desc text-muted">{description}</p>}
        <p className={cn("text-item tabular-nums", soldOut ? "text-muted" : "text-fg")}>
          {formatBRL(priceCents)}
        </p>

        {soldOut ? (
          <div className="mt-auto">
            <p className="text-desc font-bold tracking-wide text-muted">ESGOTADO</p>
            <p className="text-desc text-muted">Volta em breve</p>
          </div>
        ) : added ? (
          <QuantityStepper
            value={quantity}
            label={name}
            onDecrement={onDecrement}
            onIncrement={onIncrement}
            className="mt-auto justify-end"
          />
        ) : (
          <Button className="mt-auto self-end" onClick={onAdd} aria-label={`Adicionar ${name}`}>
            <PlusIcon width="1.25rem" height="1.25rem" />
            Adicionar
          </Button>
        )}
      </div>
    </article>
  );
}
