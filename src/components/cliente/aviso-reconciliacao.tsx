"use client";

import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { useDraft } from "./use-draft";

/**
 * "Uma bebida saiu do cardápio e foi tirada do seu pedido." Aparece quando a reconciliação com o
 * cardápio atual (ao abrir a página) tirou algo do pedido guardado no aparelho.
 */
export function AvisoReconciliacao({ token }: { token: string }) {
  const { snapshot, store } = useDraft(token);
  if (snapshot.removedCount === 0) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-control border-2 border-transparent bg-warning px-4 py-3 text-on-warning"
    >
      <p className="text-body font-bold">
        {snapshot.removedCount === 1 ? MESSAGES.bebidaSaiu : MESSAGES.bebidasSairam}
      </p>
      <Button variant="secondary" onClick={() => store.dismissRemovedNotice()}>
        OK
      </Button>
    </div>
  );
}
