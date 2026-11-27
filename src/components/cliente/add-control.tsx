"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PlusIcon } from "@/components/ui/icons";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { addUnits, checkAdd, MAX_QUANTITY, quantityOf, removeUnit } from "@/lib/pedidos/montagem";
import { useDraft } from "./use-draft";
import { vibrarCurto } from "./vibrar";

type AddControlProps = {
  token: string;
  productId: string;
  name: string;
  /** Pedidos fechados: no lugar do botão entra esta mensagem (C6). */
  closedMessage?: string | null;
};

/**
 * "+ Adicionar" que vira o contador "− N +" no mesmo lugar (150 ms). Quando a bebida entra no
 * pedido, marca `data-added`: o cartão (que é de servidor) troca a borda por CSS, com `has-[]`.
 * Quando o contador volta a zero, o botão "+ Adicionar" retorna.
 */
export function AddControl({ token, productId, name, closedMessage }: AddControlProps) {
  const { snapshot, store } = useDraft(token);
  const quantity = quantityOf(snapshot.draft, productId);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (closedMessage) {
    return <p className="mt-auto text-desc text-muted">{closedMessage}</p>;
  }

  const add = () => {
    if (checkAdd(snapshot.draft, productId) === "max_distinct") {
      setNotice(MESSAGES.muitasBebidas);
      return;
    }
    store.update((draft) => addUnits(draft, productId));
    vibrarCurto();
  };

  return (
    <div
      data-added={quantity > 0 ? "" : undefined}
      className="mt-auto flex flex-col items-end gap-1 self-end"
    >
      {quantity === 0 ? (
        <Button onClick={add} aria-label={`Adicionar ${name}`} className="@max-[17.5rem]:px-3">
          <PlusIcon width="1.25rem" height="1.25rem" />
          Adicionar
        </Button>
      ) : (
        <QuantityStepper
          value={quantity}
          label={name}
          onDecrement={() => store.update((draft) => removeUnit(draft, productId))}
          onIncrement={() => {
            store.update((draft) => addUnits(draft, productId));
            vibrarCurto();
          }}
          incrementDisabled={quantity >= MAX_QUANTITY}
          className="animate-counter-in flex-wrap justify-end"
        />
      )}
      {notice && (
        <p role="status" className="text-right text-desc font-bold text-fg">
          {notice}
        </p>
      )}
    </div>
  );
}
