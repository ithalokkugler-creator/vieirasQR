"use client";

import { useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { formatBRL } from "@/lib/format";
import type { Catalog, CatalogProduct } from "@/lib/pedidos/catalogo";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { addUnits, checkAdd, MAX_QUANTITY, quantityOf } from "@/lib/pedidos/montagem";
import { detailsStore } from "./details-store";
import { DrinkPhoto } from "./drink-photo";
import { Sheet, useSheetClose } from "./sheet";
import { useDraft } from "./use-draft";
import { vibrarCurto } from "./vibrar";

type DetalhesFolhaProps = {
  token: string;
  catalog: Catalog;
  closedMessage: string | null;
};

/**
 * C2: detalhes da bebida. Foto grande em 4:3 (ou o ícone), nome, descrição completa, preço, contador e
 * "Adicionar ao pedido". Uma folha só para a página toda; os cartões a abrem pelo details-store.
 * É tela de apoio: o cartão já adiciona sozinho, e nada depende de abrir esta folha.
 */
export function DetalhesFolha({ token, catalog, closedMessage }: DetalhesFolhaProps) {
  const openId = useSyncExternalStore(
    detailsStore.subscribe,
    detailsStore.getSnapshot,
    detailsStore.getServerSnapshot,
  );

  // Durante a animação de saída o id já é nulo, mas a folha ainda está na tela: lembra o último.
  const [lastId, setLastId] = useState<string | null>(null);
  if (openId !== null && openId !== lastId) setLastId(openId);
  const product = catalog[openId ?? lastId ?? ""];

  return (
    <Sheet
      open={openId !== null && product !== undefined}
      onClose={detailsStore.close}
      label={product ? `Detalhes de ${product.name}` : "Detalhes da bebida"}
    >
      {product ? (
        <DetalhesConteudo
          key={product.id}
          token={token}
          product={product}
          closedMessage={closedMessage}
        />
      ) : null}
    </Sheet>
  );
}

function DetalhesConteudo({
  token,
  product,
  closedMessage,
}: {
  token: string;
  product: CatalogProduct;
  closedMessage: string | null;
}) {
  const requestClose = useSheetClose();
  const { snapshot, store } = useDraft(token);
  const inOrder = quantityOf(snapshot.draft, product.id);
  const room = MAX_QUANTITY - inOrder;
  const [units, setUnits] = useState(1);
  const amount = Math.min(units, Math.max(room, 1));
  const refusal = checkAdd(snapshot.draft, product.id, amount);

  const add = () => {
    if (refusal !== null) return;
    store.update((draft) => addUnits(draft, product.id, amount));
    vibrarCurto();
    requestClose();
  };

  return (
    <>
      <div className="flex shrink-0 justify-end border-b border-line px-4 py-1">
        <Button variant="secondary" data-sheet-initial-focus onClick={requestClose}>
          Fechar
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <DrinkPhoto src={product.fullUrl} icon={product.icon} variant="sheet" priority />
        <div className="space-y-2 px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <h2 className="min-w-0 text-category break-words text-fg">{product.name}</h2>
            {product.alcoholic && <Badge className="mt-1 shrink-0">+18</Badge>}
          </div>
          {product.description && <p className="text-body text-fg">{product.description}</p>}
          <p className="text-category text-fg tabular-nums">{formatBRL(product.priceCents)}</p>
          {inOrder > 0 && (
            <p className="text-desc text-muted">Você já tem {inOrder} no seu pedido.</p>
          )}
        </div>
      </div>

      <div className="shrink-0 space-y-3 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {product.soldOut ? (
          <div>
            <p className="text-item font-bold tracking-wide text-muted">ESGOTADO</p>
            <p className="text-desc text-muted">Volta em breve</p>
          </div>
        ) : closedMessage ? (
          <p className="text-body font-bold text-fg">{closedMessage}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <span className="text-body font-bold text-fg">Quantas?</span>
              <QuantityStepper
                value={amount}
                label={product.name}
                onDecrement={() => setUnits((n) => Math.max(1, n - 1))}
                onIncrement={() => setUnits((n) => Math.min(Math.max(room, 1), n + 1))}
                decrementDisabled={amount <= 1}
                incrementDisabled={amount >= room}
              />
            </div>
            {refusal === "max_distinct" && (
              <p role="status" className="text-desc font-bold text-fg">
                {MESSAGES.muitasBebidas}
              </p>
            )}
            {refusal === "max_quantity" && (
              <p role="status" className="text-desc font-bold text-fg">
                {MESSAGES.quantidadeInvalida}
              </p>
            )}
            <Button size="lg" fullWidth onClick={add} disabled={refusal !== null}>
              Adicionar ao pedido
            </Button>
          </>
        )}
      </div>
    </>
  );
}
