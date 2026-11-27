"use client";

import { useSyncExternalStore } from "react";
import {
  createDraftStore,
  getDraftStore,
  type DraftSnapshot,
  type DraftStore,
} from "@/lib/pedidos/rascunho";

/**
 * O pedido em montagem desta mesa, para qualquer ilha do cardápio. No servidor (e na primeira
 * renderização do navegador, a da hidratação) o pedido é vazio; logo depois vem o guardado no aparelho.
 */
export function useDraft(token: string): { snapshot: DraftSnapshot; store: DraftStore } {
  // No servidor não se guarda store nenhum (um por visitante encheria a memória à toa).
  const store =
    typeof window === "undefined"
      ? createDraftStore({ token, getStorage: () => undefined })
      : getDraftStore(token);
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  return { snapshot, store };
}

const noopSubscribe = () => () => {};

/** Falso no servidor e na hidratação, verdadeiro depois: para decidir só com dados do navegador. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}
