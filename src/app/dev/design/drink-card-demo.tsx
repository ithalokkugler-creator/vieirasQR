"use client";

import { useState } from "react";
import { DrinkCard } from "@/components/ui/drink-card";

const DRINKS = [
  {
    id: "heineken",
    name: "Heineken long neck",
    description: "330 ml, bem gelada",
    priceCents: 1400,
    alcoholic: true,
  },
  {
    id: "chope",
    name: "Chope Brahma",
    description: "Copo de 300 ml",
    priceCents: 1000,
    alcoholic: true,
  },
  {
    id: "coca",
    name: "Coca-Cola lata",
    description: "Lata de 350 ml",
    priceCents: 700,
    alcoholic: false,
  },
] as const;

/** Cartões interativos: toque em "Adicionar" e use − e + para ver os três estados. */
export function DrinkCardDemo() {
  const [quantities, setQuantities] = useState<Record<string, number>>({
    heineken: 0,
    chope: 2,
    coca: 0,
  });
  const change = (id: string, delta: number) =>
    setQuantities((q) => ({ ...q, [id]: Math.max(0, (q[id] ?? 0) + delta) }));

  return (
    <div className="mx-auto flex max-w-client flex-col gap-3">
      {DRINKS.map((drink) => (
        <DrinkCard
          key={drink.id}
          {...drink}
          quantity={quantities[drink.id]}
          onAdd={() => change(drink.id, 1)}
          onIncrement={() => change(drink.id, 1)}
          onDecrement={() => change(drink.id, -1)}
        />
      ))}
      <DrinkCard name="Original 600 ml" priceCents={1800} soldOut alcoholic />
    </div>
  );
}
