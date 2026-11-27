"use client";

import { buttonClasses } from "@/components/ui/button";

/** O botão "Imprimir ou salvar em PDF" das páginas de impressão: o navegador faz o resto. */
export function BotaoImprimir({ children = "Imprimir ou salvar em PDF" }: { children?: string }) {
  return (
    <button
      type="button"
      data-testid="imprimir"
      onClick={() => window.print()}
      className={buttonClasses({})}
    >
      {children}
    </button>
  );
}
