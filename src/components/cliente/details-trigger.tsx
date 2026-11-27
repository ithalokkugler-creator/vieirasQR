"use client";

import type { ReactNode } from "react";
import { detailsStore } from "./details-store";

type DetailsTriggerProps = {
  productId: string;
  /** Nome acessível. Sem ele, vale o texto de dentro. */
  label?: string;
  className?: string;
  children: ReactNode;
};

/** Botão que abre os detalhes (C2) da bebida. No cartão é o nome, esticado sobre o cartão inteiro (foto incluída). */
export function DetailsTrigger({ productId, label, className, children }: DetailsTriggerProps) {
  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      aria-label={label}
      onClick={() => detailsStore.open(productId)}
    >
      {children}
    </button>
  );
}
