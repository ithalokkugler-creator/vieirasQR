"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonClasses } from "@/components/ui/button";
import { CheckIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { formatBRL } from "@/lib/format";
import {
  ACOMPANHAR,
  cancelledMessage,
  isFinalStatus,
  type OrderView,
} from "@/lib/pedidos/acompanhamento";
import { findPlacedOrder, markPlacedOrderFinal } from "@/lib/pedidos/pedidos-feitos";
import { ChamarAtendente } from "./chamar-atendente";
import { CLIENT_ROOT_ID } from "./ids";
import { useHydrated } from "./use-draft";

/**
 * C4: confirmação pós-pedido (ou aviso de cancelamento), sem polling e sem expor etapas internas.
 * O estado vem pronto do servidor no <Suspense>; após hidratar, lê do aparelho apenas o número da
 * ficha e o total esperado na conferência (para avisar caso um preço tenha sido ajustado).
 */
export function AcompanharPedido({ token, initial }: { token: string; initial: OrderView }) {
  const id = initial.public_id;
  const hydrated = useHydrated();
  const cancelled = initial.status === "cancelled";

  useEffect(() => {
    if (isFinalStatus(initial.status)) {
      markPlacedOrderFinal(id);
    }
  }, [id, initial.status]);

  const placed = hydrated ? findPlacedOrder(id) : undefined;
  const expectedCents = placed?.expected_cents;
  const tabNumber = placed?.tab_number ?? null;
  const priceChanged = expectedCents !== undefined && expectedCents !== initial.total_cents;

  return (
    <main
      id={CLIENT_ROOT_ID}
      data-tela="acompanhar"
      data-hidratado={hydrated}
      data-status={cancelled ? "cancelled" : "sent"}
      className="mx-auto flex min-h-dvh w-full max-w-client flex-col px-4"
    >
      <div className="flex-1 space-y-5 pt-8 pb-6">
        <header className="flex flex-col items-center gap-3 text-center">
          {!cancelled && (
            <span className="grid size-24 place-items-center rounded-full bg-primary text-on-primary">
              <CheckIcon width="3rem" height="3rem" className="animate-draw-check" />
            </span>
          )}
          <h1 className="text-table text-fg">
            {cancelled ? "Pedido cancelado" : ACOMPANHAR.titulo}
          </h1>
          {!cancelled && <p className="text-body text-fg">Já estamos enviando para a sua mesa.</p>}
          <p className="text-item text-fg" data-testid="numero-do-pedido">
            Mesa {initial.table_number}
            {tabNumber ? ` · Ficha ${tabNumber}` : ""} · Pedido nº {initial.daily_number}
          </p>
        </header>

        {cancelled && (
          <div
            role="alert"
            data-testid="faixa-cancelado"
            className="rounded-control bg-danger px-4 py-3 text-body font-bold text-on-danger"
          >
            {cancelledMessage(initial)}
          </div>
        )}

        {!cancelled && priceChanged && (
          <Notice>
            O preço foi ajustado para {formatBRL(initial.total_cents)} conforme o cardápio atual.
          </Notice>
        )}

        <section
          aria-label="Itens do pedido"
          className="rounded-card border-2 border-line bg-surface p-4"
        >
          <ul className="space-y-1">
            {initial.items.map((item, index) => (
              <li key={`${item.name}-${index}`} className="text-body text-fg">
                {item.quantity}× {item.name}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-line pt-3">
            <p className="text-item text-fg">Total estimado</p>
            <p className="text-item text-fg tabular-nums" data-testid="total">
              {formatBRL(initial.total_cents)}
            </p>
          </div>
        </section>
      </div>

      <div className="sticky bottom-0 z-30 -mx-4 space-y-1 border-t border-line bg-page px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Link
          href={`/m/${token}`}
          data-testid="fazer-outro-pedido"
          className={buttonClasses({ size: "xl", fullWidth: true })}
        >
          FAZER OUTRO PEDIDO
        </Link>
        {!cancelled && (
          <Link
            href={`/m/${token}?comanda=1`}
            data-testid="ver-minha-comanda"
            className="flex min-h-btn w-full items-center justify-center rounded-control px-3 text-body font-bold text-fg underline"
          >
            Ver minha comanda
          </Link>
        )}
        <ChamarAtendente token={token} variant="link" />
      </div>
    </main>
  );
}
