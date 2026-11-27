"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRightIcon } from "@/components/ui/icons";
import { formatBRL, formatDrinkCount } from "@/lib/format";
import type { Catalog } from "@/lib/pedidos/catalogo";
import { countDrinks, soldOutLineIds, totalCents } from "@/lib/pedidos/montagem";
import { AvisoReconciliacao } from "./aviso-reconciliacao";
import { DetalhesFolha } from "./detalhes-folha";
import { useDraft, useHydrated } from "./use-draft";

type BarraPedidoProps = {
  token: string;
  catalog: Catalog;
  /** Mensagem de pedidos fechados (C6), ou nulo se aceita pedidos. */
  closedMessage: string | null;
};

/**
 * As ilhas do cardápio que dependem do pedido guardado no aparelho, juntas para o cardápio
 * (o `catalog` com os preços atuais) viajar uma vez só:
 *   - reconcilia o pedido guardado com o cardápio atual (tira o que saiu, usa o preço de agora);
 *   - a barra do pedido, fixa na base, só com pelo menos 1 bebida;
 *   - a folha de detalhes (C2).
 */
export function BarraPedido({ token, catalog, closedMessage }: BarraPedidoProps) {
  const { snapshot, store } = useDraft(token);
  const draft = snapshot.draft;
  const hydrated = useHydrated();

  useEffect(() => {
    store.reconcile(catalog);
  }, [store, catalog]);

  const count = countDrinks(draft, catalog);
  const total = totalCents(draft, catalog);
  const soldOut = soldOutLineIds(draft, catalog).length;

  // O total "dá um pulinho" (180 ms) cada vez que muda (a chave nova remonta o número e reinicia a animação).
  const [seen, setSeen] = useState({ total, changed: false });
  if (seen.total !== total) setSeen({ total, changed: true });

  const visible = !closedMessage && draft.lines.length > 0;

  return (
    <>
      <DetalhesFolha token={token} catalog={catalog} closedMessage={closedMessage} />

      <div
        data-tela="cardapio"
        data-hidratado={hydrated}
        className="sticky bottom-0 z-30 -mx-4 space-y-2 border-t border-line bg-page px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] empty:hidden"
      >
        <AvisoReconciliacao token={token} />
        {visible && (
          <Link
            href={`/m/${token}/pedido`}
            className="flex min-h-bar animate-bar-up flex-wrap items-center justify-between gap-x-3 rounded-control border-2 border-transparent bg-primary px-4 py-2 text-on-primary"
          >
            <span className="flex min-w-0 flex-col text-left">
              <span className="text-item">Ver meu pedido</span>
              <span className="text-desc">
                {count > 0 ? formatDrinkCount(count) : "Tem bebida esgotada"}
                {count > 0 && soldOut > 0 ? " · tem bebida esgotada" : ""}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span
                key={total}
                aria-live="polite"
                className={
                  seen.changed
                    ? "animate-total-bump text-item tabular-nums"
                    : "text-item tabular-nums"
                }
              >
                {formatBRL(total)}
              </span>
              <ChevronRightIcon aria-hidden="true" />
            </span>
          </Link>
        )}
      </div>
    </>
  );
}
