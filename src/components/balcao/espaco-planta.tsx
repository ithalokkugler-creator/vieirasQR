"use client";

import Link from "next/link";
import { useMemo } from "react";
import { MapIcon } from "@/components/ui/icons";
import { TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { linhasDeMesas, mesasAtivasPorPrioridade } from "@/lib/balcao/mesas";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import { usePainelDoBalcao } from "./painel-contexto";
import { ESTILO_DO_ESTADO, SeloDoEstado } from "./selo-estado-mesa";

/**
 * O espaço da planta 2D do salão. No modo `"placeholder"` (usado em Mesas) exibe apenas o espaço
 * reservado; no modo `"mapa-rapido"` (usado em Pedidos) mostra um resumo acionável das mesas não
 * livres ordenadas por prioridade, com atalho direto para a comanda de cada mesa.
 */
export function EspacoPlanta({
  className,
  modo = "placeholder",
}: {
  className?: string;
  modo?: "placeholder" | "mapa-rapido";
}) {
  if (modo === "mapa-rapido") {
    return <MapaRapidoMesas className={className} />;
  }

  return (
    <section
      aria-label="Salão"
      data-testid="planta-espaco"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-line-strong p-6 text-center text-body text-muted",
        className,
      )}
    >
      <MapIcon width="3rem" height="3rem" />
      {TEXTOS_BALCAO.planta}
    </section>
  );
}

function MapaRapidoMesas({ className }: { className?: string }) {
  const { snapshot } = usePainelDoBalcao();
  const linhas = useMemo(() => (snapshot ? linhasDeMesas(snapshot) : []), [snapshot]);
  const ativas = useMemo(() => mesasAtivasPorPrioridade(linhas), [linhas]);

  if (ativas.length === 0) {
    return (
      <section
        aria-label="Salão"
        data-testid="planta-espaco"
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-line-strong p-6 text-center text-body text-muted",
          className,
        )}
      >
        <MapIcon width="3rem" height="3rem" />
        <p className="font-bold text-fg">
          {linhas.length === 0
            ? "Nenhuma mesa ativa."
            : linhas.length === 1
              ? "1 mesa livre no momento."
              : `Todas as ${linhas.length} mesas estão livres.`}
        </p>
        <p className="text-desc text-muted">{TEXTOS_BALCAO.planta}</p>
      </section>
    );
  }

  return (
    <section
      aria-label="Salão"
      data-testid="planta-espaco"
      className={cn(
        "flex flex-col gap-3 rounded-card border-2 border-dashed border-line-strong p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-item text-fg">
          Mesas ativas ({ativas.length}/{linhas.length})
        </h2>
        <Link
          href="/balcao/mesas"
          className="text-desc font-bold text-muted underline-offset-4 hover:text-fg hover:underline"
        >
          Ver todas
        </Link>
      </div>

      <ul
        className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-2.5"
        data-testid="planta-mesas-ativas"
      >
        {ativas.map((m) => (
          <li key={m.id}>
            <Link
              href={`/balcao/mesas?mesa=${m.numero}`}
              data-testid={`planta-mesa-${m.numero}`}
              data-estado={m.estado}
              className="relative flex flex-col gap-1.5 overflow-hidden rounded-control border-2 border-line bg-surface py-2.5 pr-3 pl-4 text-left hover:bg-surface-2"
            >
              <span
                aria-hidden="true"
                className={cn("absolute inset-y-0 left-0 w-2", ESTILO_DO_ESTADO[m.estado].faixa)}
              />
              <span className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-item font-extrabold text-fg tabular-nums">
                  MESA {m.numero}
                </span>
                <SeloDoEstado estado={m.estado} />
              </span>
              <span className="flex flex-wrap items-baseline justify-between gap-2 text-desc font-bold text-muted tabular-nums">
                <span>
                  {m.fichasAbertas > 0
                    ? `${m.fichasAbertas} ${m.fichasAbertas === 1 ? "ficha aberta" : "fichas abertas"}`
                    : m.totalCents !== null
                      ? "Comanda aberta"
                      : "Sem comanda"}
                </span>
                {m.totalCents !== null ? (
                  <span className="text-fg">{formatBRL(m.totalCents)} (estimado)</span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-auto pt-1 text-center text-desc text-muted">{TEXTOS_BALCAO.planta}</p>
    </section>
  );
}
