"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/cn";
import { larguraDaBarra } from "@/lib/estatisticas/formato";
import { formatBRL, formatCount } from "@/lib/format";
import { FotoPequena } from "./foto-pequena";

export type LinhaDeRanking = {
  id: string;
  nome: string;
  fotoUrl: string | null;
  quantidade: number;
  valorCentavos: number;
};

/**
 * "Mais vendidas": o top 10, com a foto pequena e uma barra, por quantidade ou por valor. As duas listas
 * já vêm prontas do banco (cada uma é o top 10 do seu critério); aqui só se escolhe qual mostrar.
 */
export function MaisVendidas({
  porQuantidade,
  porValor,
}: {
  porQuantidade: LinhaDeRanking[];
  porValor: LinhaDeRanking[];
}) {
  const [criterio, setCriterio] = useState<"quantidade" | "valor">("quantidade");
  const rotuloId = useId();
  const linhas = criterio === "quantidade" ? porQuantidade : porValor;
  const maximo = Math.max(
    0,
    ...linhas.map((l) => (criterio === "quantidade" ? l.quantidade : l.valorCentavos)),
  );

  return (
    <div className="space-y-3">
      <div role="group" aria-labelledby={rotuloId} className="flex gap-2">
        <span id={rotuloId} className="sr-only">
          Ordenar as mais vendidas
        </span>
        {(["quantidade", "valor"] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={criterio === c}
            onClick={() => setCriterio(c)}
            data-testid={`mais-vendidas-${c}`}
            className={cn(
              "min-h-btn rounded-control border-2 px-4 text-body font-bold",
              criterio === c
                ? "border-transparent bg-primary text-on-primary"
                : "border-line-strong bg-surface text-fg hover:bg-surface-2",
            )}
          >
            {c === "quantidade" ? "Por quantidade" : "Por valor"}
          </button>
        ))}
      </div>

      <ol className="space-y-3" data-testid="lista-mais-vendidas">
        {linhas.map((l, i) => {
          const valor = criterio === "quantidade" ? l.quantidade : l.valorCentavos;
          return (
            <li key={l.id} className="flex items-center gap-3">
              <span className="w-6 shrink-0 text-right text-desc font-bold text-muted tabular-nums">
                {i + 1}.
              </span>
              <FotoPequena url={l.fotoUrl} nome={l.nome} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-body font-bold text-fg">{l.nome}</span>
                  <span className="shrink-0 text-body font-bold text-fg tabular-nums">
                    {criterio === "quantidade"
                      ? formatCount(l.quantidade)
                      : formatBRL(l.valorCentavos)}
                  </span>
                </div>
                <div className="mt-1 h-2.5 rounded-full bg-surface-2" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${larguraDaBarra(valor, maximo)}%` }}
                  />
                </div>
                <p className="mt-0.5 text-desc text-muted tabular-nums">
                  {criterio === "quantidade"
                    ? formatBRL(l.valorCentavos)
                    : `${formatCount(l.quantidade)} ${l.quantidade === 1 ? "bebida" : "bebidas"}`}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
