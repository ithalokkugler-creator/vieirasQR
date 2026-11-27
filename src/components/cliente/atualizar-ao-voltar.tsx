"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Depois de quanto tempo escondida a página, ao voltar, busca o cardápio e o estado da mesa de novo. */
export const STALE_AFTER_MS = 5 * 60 * 1000;

/**
 * C6, "Página aberta há muito tempo": o celular volta do bolso depois de minutos (ou horas) com o
 * cardápio da hora em que a página abriu. Ao voltar a ficar visível depois de um tempo, pede ao
 * servidor a página de novo: o cardápio, os preços, o esgotado e o "pedidos fechados" aparecem como
 * estão agora, e o pedido guardado é reconciliado (o que saiu do cardápio é tirado, com aviso).
 */
export function AtualizarAoVoltar() {
  const router = useRouter();

  useEffect(() => {
    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    const onChange = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const wasHiddenFor = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (wasHiddenFor >= STALE_AFTER_MS) router.refresh();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [router]);

  return null;
}
