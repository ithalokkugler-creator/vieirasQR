"use client";

import { memo, type Ref } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import type { PanelOrder } from "@/lib/balcao/contratos";
import {
  etiquetaDaFicha,
  etiquetaDeOrigem,
  resumoDeBebidas,
  rotuloDeEspera,
} from "@/lib/balcao/fila";
import { useEspera } from "./tique";

/**
 * Cartão de pedido da fila (S1). O número da mesa é o maior elemento (28 px, peso 800). A faixa
 * lateral muda de cor com o tempo de espera e o texto muda junto ("há 4 min · atenção", "há 7 min ·
 * ATRASADO" pulsando): a cor nunca vem sozinha. Cada cartão assina o relógio sozinho e só se redesenha
 * quando o minuto ou a faixa mudam.
 */
type Props = {
  pedido: PanelOrder;
  selecionado: boolean;
  warnAfterS: number;
  lateAfterS: number;
  aoSelecionar: (pedido: PanelOrder) => void;
  refCartao?: Ref<HTMLButtonElement>;
};

function CartaoFilaBase({
  pedido,
  selecionado,
  warnAfterS,
  lateAfterS,
  aoSelecionar,
  refCartao,
}: Props) {
  const { minutos, faixa } = useEspera(pedido.created_at, warnAfterS, lateAfterS);
  const novoNaoVisto = pedido.status === "pending" && pedido.seen_at === null;
  const origem = etiquetaDeOrigem(pedido.source);
  const ficha = etiquetaDaFicha(pedido.tab_number, pedido.tab_label);
  const { linhas, restantes } = resumoDeBebidas(pedido.items);

  const faixaLateral =
    faixa === "atrasado"
      ? "bg-state-late animate-stripe-pulse"
      : faixa === "atencao"
        ? "bg-state-attention"
        : pedido.status === "pending"
          ? "bg-state-new"
          : "bg-state-prep";

  return (
    <div className="animate-card-in">
      <button
        ref={refCartao}
        type="button"
        data-testid="pedido"
        data-public-id={pedido.public_id}
        data-status={pedido.status}
        data-faixa={faixa}
        data-selecionado={selecionado}
        data-cartao-da-fila=""
        aria-pressed={selecionado}
        onClick={() => aoSelecionar(pedido)}
        className={cn(
          "relative block w-full overflow-hidden rounded-card border-2 py-3 pr-4 pl-6 text-left",
          selecionado ? "border-fg bg-surface-2" : "border-line bg-surface hover:bg-surface-2",
          // anel fixo (também com movimento reduzido); pulsa enquanto ninguém abriu o pedido
          novoNaoVisto && "animate-ring-pulse shadow-[0_0_0_3px_var(--state-new)]",
        )}
      >
        <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-2.5", faixaLateral)} />

        <span className="flex items-center justify-between gap-3">
          <span className="text-table-sm text-fg tabular-nums">MESA {pedido.table_number}</span>
          <span className="flex flex-wrap items-center justify-end gap-1.5">
            {ficha ? <Badge>{ficha}</Badge> : null}
            {origem ? <Badge>{origem}</Badge> : null}
            <Badge tone={pedido.status === "pending" ? "new" : "preparing"}>
              {pedido.status === "pending" ? "NOVO" : "EM PREPARO"}
            </Badge>
          </span>
        </span>

        <span className="mt-1 block">
          {faixa === "normal" ? (
            <span className="text-desc font-bold text-muted tabular-nums">
              {rotuloDeEspera(minutos, faixa)}
            </span>
          ) : (
            <Badge tone={faixa === "atrasado" ? "late" : "attention"} className="tabular-nums">
              {rotuloDeEspera(minutos, faixa)}
            </Badge>
          )}
        </span>

        <span className="mt-2 block space-y-0.5 text-body text-fg">
          {linhas.map((item) => (
            <span key={item.name} className="block">
              <span className="font-bold tabular-nums">{item.quantity}×</span> {item.name}
            </span>
          ))}
          {restantes > 0 ? (
            <span className="block text-desc font-bold text-muted">
              + {restantes} {restantes === 1 ? "bebida" : "bebidas"}
            </span>
          ) : null}
        </span>

        {pedido.note ? (
          <span
            data-testid="cartao-observacao"
            className="mt-2 block truncate rounded-control bg-warning px-2 py-1 text-desc font-bold text-on-warning"
          >
            Obs.: {pedido.note}
          </span>
        ) : null}
      </button>
    </div>
  );
}

export const CartaoFila = memo(CartaoFilaBase);
