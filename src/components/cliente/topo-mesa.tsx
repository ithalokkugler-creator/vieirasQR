import type { ReactNode } from "react";

type TopoMesaProps = {
  restaurantName: string;
  tableNumber: number;
  /** Abaixo da instrução: o botão "Chamar atendente". */
  children?: ReactNode;
  /** Mostra a frase de instrução do cardápio (a conferência tem outro texto). */
  instruction?: boolean;
};

/** Topo do cardápio (C1): nome do restaurante, selo "MESA N", a instrução e o chamar atendente. Rola com a página. */
export function TopoMesa({
  restaurantName,
  tableNumber,
  children,
  instruction = true,
}: TopoMesaProps) {
  return (
    <header className="space-y-4 pt-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 text-category break-words text-fg">{restaurantName}</h1>
        <p className="shrink-0 rounded-control bg-fg px-3 py-1 text-item font-extrabold tracking-wide text-page">
          MESA {tableNumber}
        </p>
      </div>
      {instruction && (
        <p className="text-body text-fg">
          Escolha suas bebidas e toque em &quot;Adicionar&quot;. A gente leva até você.
        </p>
      )}
      {children}
    </header>
  );
}
