"use client";

import { useMemo, useState } from "react";
import { desfazerEntregaAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchIcon } from "@/components/ui/icons";
import type { PanelHistoryEntry } from "@/lib/balcao/contratos";
import { etiquetaDaFicha, etiquetaDeOrigem, horaNoFuso, tempoMedioTexto } from "@/lib/balcao/fila";
import {
  descreverDesfecho,
  duracaoAteEntregaS,
  filtrarHistorico,
  instanteDoDesfecho,
  numeroDaBusca,
  ordenarHistorico,
  type FiltroHistorico,
} from "@/lib/balcao/historico";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import { FolhaEditarPedido, type ItemEditavel } from "./folha-editar-pedido";
import { useAcoes, usePainelDoBalcao } from "./painel-contexto";

const FILTROS_HISTORICO: readonly { id: FiltroHistorico; rotulo: string }[] = [
  { id: "todos", rotulo: "Todos" },
  { id: "entregues", rotulo: "Entregues" },
  { id: "recusados", rotulo: "Recusados" },
];

/**
 * S3, Histórico (/balcao/historico): os pedidos entregues e recusados do dia de operação, do mais
 * recente para o mais antigo, com filtros por status, busca por mesa, duração até a entrega,
 * motivo da recusa, edição auditada de pedidos entregues e "Desfazer" enquanto o banco diz que dá
 * (até 5 minutos depois da entrega).
 */
export function TelaHistorico() {
  const { snapshot } = usePainelDoBalcao();
  const [busca, setBusca] = useState("");
  const [status, setStatus] = useState<FiltroHistorico>("todos");

  const historico = snapshot?.history;
  const ordenado = useMemo(() => ordenarHistorico(historico ?? []), [historico]);
  const filtrado = useMemo(
    () => filtrarHistorico(ordenado, { busca, status }),
    [ordenado, busca, status],
  );
  if (!snapshot) return null;
  const timezone = snapshot.restaurant.timezone;
  const mesaBuscada = numeroDaBusca(busca);

  const mensagemVazia =
    ordenado.length === 0
      ? "Nenhum pedido encerrado ainda hoje."
      : mesaBuscada !== ""
        ? status === "entregues"
          ? `Nenhum pedido entregue da Mesa ${mesaBuscada}.`
          : status === "recusados"
            ? `Nenhum pedido recusado da Mesa ${mesaBuscada}.`
            : `Nenhum pedido da Mesa ${mesaBuscada}.`
        : status === "entregues"
          ? "Nenhum pedido entregue ainda hoje."
          : status === "recusados"
            ? "Nenhum pedido recusado hoje."
            : "Nenhum pedido encerrado ainda hoje.";

  return (
    <div
      className="mx-auto flex h-full min-h-0 max-w-4xl flex-col gap-4 p-4"
      data-testid="tela-historico"
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-category text-fg">Histórico do dia</h1>
          <p className="text-body text-muted" data-testid="historico-resumo">
            {snapshot.stats.delivered} {snapshot.stats.delivered === 1 ? "entregue" : "entregues"} ·{" "}
            {snapshot.stats.cancelled} {snapshot.stats.cancelled === 1 ? "recusado" : "recusados"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por status">
            {FILTROS_HISTORICO.map((item) => {
              const ativo = status === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={ativo}
                  data-testid={`filtro-historico-${item.id}`}
                  onClick={() => setStatus(item.id)}
                  className={cn(
                    "inline-flex min-h-btn items-center rounded-control border-2 px-3.5 text-desc font-bold transition-[background-color,color] duration-150",
                    ativo
                      ? "border-primary bg-primary text-on-primary"
                      : "border-line-strong bg-surface text-fg hover:bg-surface-2",
                  )}
                >
                  {item.rotulo}
                </button>
              );
            })}
          </div>
          <label className="relative block w-full max-w-xs sm:w-56">
            <span className="sr-only">Buscar por mesa</span>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              type="search"
              inputMode="numeric"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por mesa"
              autoComplete="off"
              data-testid="historico-busca"
              className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface pr-4 pl-11 text-body text-fg"
            />
          </label>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {filtrado.length === 0 ? (
          <p className="py-8 text-center text-category text-muted" data-testid="historico-vazio">
            {mensagemVazia}
          </p>
        ) : (
          <ul className="space-y-3" data-testid="historico-lista">
            {filtrado.map((entrada) => (
              <LinhaDoHistorico key={entrada.public_id} entrada={entrada} timezone={timezone} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function LinhaDoHistorico({ entrada, timezone }: { entrada: PanelHistoryEntry; timezone: string }) {
  const { executar, ocupado } = useAcoes();
  const [editando, setEditando] = useState(false);
  const desfecho = descreverDesfecho(entrada);
  const origem = etiquetaDeOrigem(entrada.source);
  const ficha = etiquetaDaFicha(entrada.tab_number, entrada.tab_label);
  const duracaoS = duracaoAteEntregaS(entrada);

  const itensEditaveis: ItemEditavel[] = entrada.items.flatMap((i) =>
    typeof i.id === "string"
      ? [{ id: i.id, name: i.name, quantity: i.quantity, unit_price_cents: i.unit_price_cents }]
      : [],
  );
  const podeEditar =
    entrada.status === "delivered" &&
    itensEditaveis.length > 0 &&
    itensEditaveis.length === entrada.items.length;

  return (
    <li
      data-testid="historico-linha"
      data-public-id={entrada.public_id}
      data-status={entrada.status}
      className="flex flex-wrap items-center justify-between gap-4 rounded-card border-2 border-line bg-surface px-4 py-3"
    >
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-table-sm text-fg tabular-nums">MESA {entrada.table_number}</span>
          <Badge tone={desfecho.tom === "entregue" ? "delivered" : "late"}>
            {desfecho.palavra}
          </Badge>
          {ficha ? <Badge>{ficha}</Badge> : null}
          {origem ? <Badge>{origem}</Badge> : null}
          <span className="text-desc font-bold text-muted tabular-nums">
            Pedido Nº {entrada.daily_number} · {horaNoFuso(instanteDoDesfecho(entrada), timezone)}
            {duracaoS !== null ? ` · em ${tempoMedioTexto(duracaoS)}` : null}
          </span>
        </p>
        {desfecho.detalhe ? (
          <p className="text-body font-bold text-fg" data-testid="historico-motivo">
            Motivo: {desfecho.detalhe}
          </p>
        ) : null}
        <p className="text-body text-fg">
          {entrada.items.map((i) => `${i.quantity}× ${i.name}`).join(" · ")}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {entrada.status === "delivered" ? (
          <p className="text-item text-fg tabular-nums">{formatBRL(entrada.total_cents)}</p>
        ) : null}
        {podeEditar ? (
          <Button
            variant="secondary"
            disabled={ocupado}
            data-testid={`editar-historico-${entrada.public_id}`}
            onClick={() => setEditando(true)}
          >
            Editar
          </Button>
        ) : null}
        {entrada.can_undo ? (
          <Button
            variant="secondary"
            disabled={ocupado}
            data-testid="desfazer"
            onClick={() =>
              void executar(() => desfazerEntregaAction({ publicId: entrada.public_id }))
            }
          >
            Desfazer
          </Button>
        ) : null}
      </div>

      {editando ? (
        <FolhaEditarPedido
          key={entrada.public_id}
          publicId={entrada.public_id}
          dailyNumber={entrada.daily_number}
          tableNumber={entrada.table_number}
          items={itensEditaveis}
          aoFechar={() => setEditando(false)}
        />
      ) : null}
    </li>
  );
}
