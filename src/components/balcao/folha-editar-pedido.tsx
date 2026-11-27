"use client";

import { useState } from "react";
import { editarItensDoPedidoAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import { Folha } from "./folha";
import { useAcoes } from "./painel-contexto";

export type ItemEditavel = {
  id: string;
  name: string;
  quantity: number;
  unit_price_cents?: number;
};

const MOTIVOS_RAPIDOS = ["Bebida faltou", "Cliente desistiu", "Erro no lançamento"] as const;
const MOTIVO_MAX = 80;
const QUANTIDADE_MAX = 20;

/**
 * Folha para edição auditada dos itens de um pedido (comanda aberta ou entrega do dia): ajusta
 * quantidades de 0 a 20, exige motivo (até 80 caracteres) e avisa quando zerar tudo cancela o pedido.
 */
export function FolhaEditarPedido({
  publicId,
  dailyNumber,
  tableNumber,
  items,
  aoFechar,
}: {
  publicId: string;
  dailyNumber: number;
  tableNumber: number;
  items: ItemEditavel[];
  aoFechar: () => void;
}) {
  const { executar, ocupado } = useAcoes();
  const [quantidades, setQuantidades] = useState<Record<string, number>>(() =>
    Object.fromEntries(items.map((item) => [item.id, item.quantity])),
  );
  const [motivo, setMotivo] = useState("");

  function ajustar(id: string, proxima: number) {
    const clamped = Math.max(0, Math.min(QUANTIDADE_MAX, proxima));
    setQuantidades((atual) => ({ ...atual, [id]: clamped }));
  }

  const todosZerados =
    items.length > 0 && items.every((item) => (quantidades[item.id] ?? item.quantity) === 0);
  const houveMudanca = items.some(
    (item) => (quantidades[item.id] ?? item.quantity) !== item.quantity,
  );
  const temTodosPrecos = items.every((item) => typeof item.unit_price_cents === "number");
  const totalEstimado = temTodosPrecos
    ? items.reduce(
        (acc, item) => acc + (item.unit_price_cents ?? 0) * (quantidades[item.id] ?? item.quantity),
        0,
      )
    : null;
  const podeSalvar = houveMudanca && motivo.trim().length > 0 && !ocupado;

  async function salvar() {
    if (!houveMudanca || motivo.trim().length === 0) return;
    const r = await executar(() =>
      editarItensDoPedidoAction({
        publicId,
        itens: items.map((item) => ({
          order_item_id: item.id,
          quantity: quantidades[item.id] ?? item.quantity,
        })),
        motivo: motivo.trim(),
      }),
    );
    if (r.ok) aoFechar();
  }

  return (
    <Folha
      aberta
      aoFechar={aoFechar}
      titulo={`Editar Pedido Nº ${dailyNumber} · MESA ${tableNumber}`}
      testId="folha-editar-pedido"
      rodape={
        <div className="space-y-3">
          {totalEstimado !== null ? (
            <p className="flex items-baseline justify-between gap-3 text-item text-fg tabular-nums">
              <span>Novo total estimado</span>
              <span data-testid="editar-pedido-total">{formatBRL(totalEstimado)}</span>
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="secondary" disabled={ocupado} onClick={aoFechar}>
              Cancelar
            </Button>
            <Button
              disabled={!podeSalvar}
              data-testid="confirmar-editar-pedido"
              onClick={() => void salvar()}
            >
              Salvar alteração
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <ul className="divide-y-2 divide-line">
          {items.map((item) => {
            const qty = quantidades[item.id] ?? item.quantity;
            return (
              <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-body font-bold text-fg">{item.name}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {typeof item.unit_price_cents === "number" ? (
                      <span className="text-desc text-muted tabular-nums">
                        {formatBRL(item.unit_price_cents)} cada
                      </span>
                    ) : null}
                    {qty === 0 ? <Badge tone="late">Será removido</Badge> : null}
                  </div>
                </div>
                <QuantityStepper
                  value={qty}
                  label={item.name}
                  onDecrement={() => ajustar(item.id, qty - 1)}
                  onIncrement={() => ajustar(item.id, qty + 1)}
                  decrementDisabled={qty <= 0 || ocupado}
                  incrementDisabled={qty >= QUANTIDADE_MAX || ocupado}
                />
              </li>
            );
          })}
        </ul>

        {todosZerados ? (
          <p
            role="alert"
            data-testid="editar-pedido-alerta-cancelar"
            className="rounded-control border-2 border-danger bg-danger/10 px-4 py-3 text-body font-bold text-danger"
          >
            Todos os itens foram zerados: salvar vai cancelar este pedido.
          </p>
        ) : null}

        <div className="space-y-3 border-t-2 border-line pt-4">
          <p className="text-body font-bold text-fg">Motivo da alteração</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Motivos rápidos">
            {MOTIVOS_RAPIDOS.map((opcao) => {
              const ativo = motivo.trim() === opcao;
              return (
                <button
                  key={opcao}
                  type="button"
                  aria-pressed={ativo}
                  disabled={ocupado}
                  onClick={() => setMotivo(opcao)}
                  className={cn(
                    "min-h-btn rounded-control border-2 px-3 text-desc font-bold",
                    ativo
                      ? "border-primary bg-primary text-on-primary"
                      : "border-line-strong bg-surface text-fg hover:bg-surface-2",
                  )}
                >
                  {opcao}
                </button>
              );
            })}
          </div>
          <label className="block space-y-1.5">
            <span className="sr-only">Motivo da alteração</span>
            <input
              type="text"
              maxLength={MOTIVO_MAX}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Descreva o motivo (obrigatório)"
              data-testid="editar-pedido-motivo"
              className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-4 text-body text-fg"
            />
            <span className="block text-right text-desc text-muted tabular-nums">
              {motivo.length}/{MOTIVO_MAX}
            </span>
          </label>
        </div>
      </div>
    </Folha>
  );
}
