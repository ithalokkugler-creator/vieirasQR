"use client";

import Link from "next/link";
import { resolverFaltaItemAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Button, buttonClasses } from "@/components/ui/button";
import type { PanelMissingReport } from "@/lib/balcao/contratos";
import { etiquetaDaFicha, rotuloDaFalta } from "@/lib/balcao/fila";
import { useAcoes } from "./painel-contexto";
import { HaQuantoTempo } from "./tique";

/**
 * Aviso urgente de item faltando ou errado reportado pelo cliente: fica no topo da fila (S1) e
 * da comanda da mesa (S2) em vermelho, com atalho para abrir a mesa e botão "Resolvido".
 */
export function CartaoFaltaItem({
  falta,
  ocultarAbrirMesa = false,
}: {
  falta: PanelMissingReport;
  ocultarAbrirMesa?: boolean;
}) {
  const { executar, ocupado } = useAcoes();
  const ficha = etiquetaDaFicha(falta.tab_number, falta.tab_label);

  return (
    <div
      data-testid="falta-item"
      data-reason={falta.reason}
      className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-danger px-4 py-3 text-on-danger"
    >
      <div className="min-w-0 space-y-1">
        <p className="text-item font-extrabold tracking-wide">
          MESA {falta.table_number}
          {ficha ? ` · ${ficha}` : ""} · {rotuloDaFalta(falta.reason)}
        </p>
        <p className="text-body font-bold">
          <span className="tabular-nums">{falta.missing_quantity}×</span> {falta.product_name}{" "}
          <span className="text-desc font-normal tabular-nums">
            (de {falta.ordered_quantity} · Pedido Nº {falta.daily_number})
          </span>
        </p>
        {falta.note ? <p className="text-desc break-words">&ldquo;{falta.note}&rdquo;</p> : null}
        <HaQuantoTempo
          desde={falta.created_at}
          className="block text-desc font-bold tabular-nums"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!ocultarAbrirMesa ? (
          <Link
            href={`/balcao/mesas?mesa=${falta.table_number}`}
            className={buttonClasses({ variant: "secondary" })}
            data-testid="abrir-mesa-falta"
          >
            Abrir mesa
          </Link>
        ) : null}
        <Button
          variant="secondary"
          disabled={ocupado}
          data-testid="resolver-falta"
          onClick={() => void executar(() => resolverFaltaItemAction({ reportId: falta.id }))}
        >
          Resolvido
        </Button>
      </div>
    </div>
  );
}
