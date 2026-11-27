"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SearchIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import {
  contarMesasPorFiltro,
  filtrarMesas,
  linhasDeMesas,
  type FiltroMesa,
  type LinhaDaMesa,
} from "@/lib/balcao/mesas";
import { Comanda } from "./comanda";
import { EspacoPlanta } from "./espaco-planta";
import { usePainelDoBalcao } from "./painel-contexto";
import { PainelLateral } from "./painel-lateral";
import { ESTILO_DO_ESTADO, SeloDoEstado } from "./selo-estado-mesa";
import { TempoDaComanda } from "./tique";

const FILTROS_MESAS: readonly { id: FiltroMesa; rotulo: string }[] = [
  { id: "todas", rotulo: "Todas" },
  { id: "atencao", rotulo: "Com atenção" },
  { id: "ocupadas", rotulo: "Ocupadas" },
  { id: "livres", rotulo: "Livres" },
];

/**
 * S2, Mesas (/balcao/mesas): o espaço da planta em cima e, para o uso de verdade, a grade das mesas
 * ativas (a mesa técnica nem aparece) com busca por número, filtros rápidos por estado, tempo da
 * comanda aberta e o total estimado. Clicar numa mesa abre a comanda na coluna da direita (no tablet,
 * por cima).
 */

export function TelaMesas() {
  const { snapshot } = usePainelDoBalcao();
  const [selecionadaId, setSelecionadaId] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<FiltroMesa>("todas");
  const [busca, setBusca] = useState("");
  const aplicouMesaQuery = useRef(false);

  const linhas = useMemo(() => (snapshot ? linhasDeMesas(snapshot) : []), [snapshot]);
  const contadores = useMemo(() => contarMesasPorFiltro(linhas), [linhas]);
  const visiveis = useMemo(() => filtrarMesas(linhas, filtro, busca), [linhas, filtro, busca]);

  useEffect(() => {
    if (aplicouMesaQuery.current || linhas.length === 0) return;
    const mesaParam = new URLSearchParams(window.location.search).get("mesa")?.trim() ?? "";
    if (!/^\d+$/.test(mesaParam)) {
      aplicouMesaQuery.current = true;
      return;
    }
    const numero = Number.parseInt(mesaParam, 10);
    const alvo = linhas.find((l) => l.numero === numero);
    aplicouMesaQuery.current = true;
    if (!alvo) return;
    let ativo = true;
    queueMicrotask(() => {
      if (ativo) setSelecionadaId(alvo.id);
    });
    return () => {
      ativo = false;
    };
  }, [linhas]);

  if (!snapshot) return null;
  const selecionada = linhas.find((l) => l.id === selecionadaId) ?? null;

  return (
    <div
      className="relative grid h-full min-h-0 grid-cols-[minmax(0,1fr)] min-[1280px]:grid-cols-[minmax(0,1fr)_minmax(24rem,30rem)] min-[1920px]:grid-cols-[minmax(0,1fr)_34rem]"
      data-testid="tela-mesas"
    >
      <section aria-label="Mesas" className="min-h-0 space-y-4 overflow-y-auto p-4">
        <EspacoPlanta className="min-h-36" />

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-category text-fg">Mesas ({linhas.length})</h1>
          <p className="text-desc text-muted">Toque numa mesa para abrir a comanda.</p>
        </div>

        {linhas.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar mesas">
              {FILTROS_MESAS.map((item) => {
                const ativo = filtro === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={ativo}
                    data-testid={`filtro-mesas-${item.id}`}
                    onClick={() => setFiltro(item.id)}
                    className={cn(
                      "inline-flex min-h-btn items-center gap-1.5 rounded-control border-2 px-3.5 text-desc font-bold transition-[background-color,color] duration-150",
                      ativo
                        ? "border-primary bg-primary text-on-primary"
                        : "border-line-strong bg-surface text-fg hover:bg-surface-2",
                    )}
                  >
                    <span>{item.rotulo}</span>
                    <span className="tabular-nums">({contadores[item.id]})</span>
                  </button>
                );
              })}
            </div>

            <label className="relative block w-full max-w-xs">
              <span className="sr-only">Buscar mesa</span>
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input
                type="search"
                inputMode="numeric"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar mesa"
                autoComplete="off"
                data-testid="mesas-busca"
                className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface pr-4 pl-11 text-body text-fg"
              />
            </label>
          </div>
        ) : null}

        {linhas.length === 0 ? (
          <p className="text-body text-muted" data-testid="sem-mesas">
            Nenhuma mesa ativa. O dono cadastra as mesas em Configurações.
          </p>
        ) : visiveis.length === 0 ? (
          <div className="space-y-3 py-6 text-center" data-testid="mesas-filtro-vazio">
            <p className="text-body text-muted">Nenhuma mesa corresponde ao filtro atual.</p>
            <Button
              variant="secondary"
              onClick={() => {
                setFiltro("todas");
                setBusca("");
              }}
            >
              Limpar filtros
            </Button>
          </div>
        ) : (
          <ul
            className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3"
            data-testid="grade-de-mesas"
          >
            {visiveis.map((linha) => (
              <li key={linha.id}>
                <CartaoDaMesa
                  linha={linha}
                  selecionada={linha.id === selecionadaId}
                  aoSelecionar={setSelecionadaId}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <PainelLateral
        aberto={selecionada !== null}
        aoFechar={() => setSelecionadaId(null)}
        rotulo="Comanda da mesa"
        testId="painel-comanda"
      >
        {selecionada ? (
          <Comanda key={selecionada.id} mesaId={selecionada.id} />
        ) : (
          <p className="p-6 text-body text-muted">
            Escolha uma mesa para ver a comanda, lançar um pedido ou fechar a conta.
          </p>
        )}
      </PainelLateral>
    </div>
  );
}

const CartaoDaMesa = memo(function CartaoDaMesa({
  linha,
  selecionada,
  aoSelecionar,
}: {
  linha: LinhaDaMesa;
  selecionada: boolean;
  aoSelecionar: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-testid="mesa"
      data-numero={linha.numero}
      data-estado={linha.estado}
      aria-pressed={selecionada}
      onClick={() => aoSelecionar(linha.id)}
      className={cn(
        "relative block w-full overflow-hidden rounded-card border-2 py-3 pr-3 pl-5 text-left",
        selecionada ? "border-fg bg-surface-2" : "border-line bg-surface hover:bg-surface-2",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-0 left-0 w-2.5", ESTILO_DO_ESTADO[linha.estado].faixa)}
      />
      <span className="block text-table-sm text-fg tabular-nums">MESA {linha.numero}</span>
      <span className="mt-1 block">
        <SeloDoEstado estado={linha.estado} />
      </span>
      <span className="mt-2 block text-desc font-bold text-muted">
        {linha.abertaEm ? <TempoDaComanda desde={linha.abertaEm} /> : "Sem comanda"}
      </span>
      <span className="block text-body font-bold text-fg tabular-nums">
        {linha.totalCents !== null
          ? linha.fichasAbertas > 0
            ? `${linha.fichasAbertas} ${linha.fichasAbertas === 1 ? "ficha" : "fichas"} · ${formatBRL(linha.totalCents)} (estimado)`
            : `${formatBRL(linha.totalCents)} (estimado)`
          : " "}
      </span>
      {linha.bloqueada && linha.estado !== "bloqueada" ? (
        <span className="mt-1 block text-desc font-bold text-danger">Pedidos bloqueados</span>
      ) : null}
    </button>
  );
});
