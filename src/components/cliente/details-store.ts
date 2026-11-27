/**
 * Qual bebida está aberta na folha de detalhes (C2). Um estado mínimo, fora do React, para os
 * gatilhos espalhados pelos cartões (que são de servidor) falarem com a folha, que é uma só.
 */
let openId: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

export const detailsStore = {
  getSnapshot: () => openId,
  getServerSnapshot: () => null,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  open(productId: string) {
    if (openId === productId) return;
    openId = productId;
    emit();
  },
  close() {
    if (openId === null) return;
    openId = null;
    emit();
  },
};
