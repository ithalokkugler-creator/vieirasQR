"use client";

import { useMemo, useRef, useState } from "react";
import { criarFichaManualAction, lancarPedidoAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Button } from "@/components/ui/button";
import { CategoryIcon, SearchIcon } from "@/components/ui/icons";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { cn } from "@/lib/cn";
import { casaComBusca } from "@/lib/balcao/busca";
import type { PanelSessionTab } from "@/lib/balcao/contratos";
import { etiquetaDaFicha } from "@/lib/balcao/fila";
import { formatBRL, formatDrinkCount } from "@/lib/format";
import {
  addUnits,
  checkAdd,
  contentSignature,
  countDrinks,
  EMPTY_DRAFT,
  NOTE_MAX_LENGTH,
  quantityOf,
  removeLine,
  removeUnit,
  soldOutLineIds,
  totalCents,
  withNote,
  type Draft,
  type PricedProduct,
} from "@/lib/pedidos/montagem";
import { aoTeclarNaBusca, Folha } from "./folha";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";

/**
 * "Lançar pedido" (S2): o cardápio em formato compacto, para o funcionário registrar o que foi pedido
 * de boca. Busca, categorias, contador por bebida e observação. O pedido entra na fila como qualquer
 * outro, marcado "lançado pelo balcão".
 *
 * Esta é a ÚNICA parte montada só quando a folha abre (o chamador usa `{lancando ? <LancarPedido/> : null}`),
 * então cada abertura começa com o pedido vazio. Uma chave de envio por pedido em montagem: repetir
 * o envio do MESMO pedido (a rede caiu na volta) não duplica; mudar o pedido depois de uma tentativa
 * gera uma chave nova (as regras do cliente, src/lib/pedidos/montagem.ts, valem aqui também).
 */
export function LancarPedido({
  mesaId,
  mesaNumero,
  fichasAbertas,
  aoFechar,
}: {
  mesaId: string;
  mesaNumero: number;
  fichasAbertas?: PanelSessionTab[];
  aoFechar: () => void;
}) {
  const { categorias } = useInfoDoBalcao();
  const { snapshot } = usePainelDoBalcao();
  const { executar, avisar, ocupado } = useAcoes();
  const [pedido, setPedido] = useState<Draft>(EMPTY_DRAFT);
  const [busca, setBusca] = useState("");
  const [categoriaId, setCategoriaId] = useState<string | null>(null);
  const [fichaSelecionadaId, setFichaSelecionadaId] = useState<string | null>(null);
  const [fichasLocais, setFichasLocais] = useState<PanelSessionTab[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const chave = useRef<{ id: string; assinatura: string } | null>(null);

  const fichasDisponiveis = useMemo(() => {
    const base = fichasAbertas ?? [];
    const ids = new Set(base.map((f) => f.id));
    return [...base, ...fichasLocais.filter((f) => !ids.has(f.id))];
  }, [fichasAbertas, fichasLocais]);

  const esgotadas = useMemo(
    () => new Set(snapshot?.sold_out.map((b) => b.id) ?? []),
    [snapshot?.sold_out],
  );
  const catalogo = useMemo(() => {
    const mapa: Record<string, PricedProduct & { name: string }> = {};
    for (const categoria of categorias) {
      for (const bebida of categoria.bebidas) {
        mapa[bebida.id] = {
          name: bebida.name,
          priceCents: bebida.priceCents,
          alcoholic: bebida.alcoholic,
          soldOut: esgotadas.has(bebida.id),
        };
      }
    }
    return mapa;
  }, [categorias, esgotadas]);

  const visiveis = useMemo(
    () =>
      categorias
        .filter((c) => categoriaId === null || c.id === categoriaId)
        .map((c) => ({ ...c, bebidas: c.bebidas.filter((b) => casaComBusca(b.name, busca)) }))
        .filter((c) => c.bebidas.length > 0),
    [categorias, categoriaId, busca],
  );

  const quantidade = countDrinks(pedido, catalogo);
  const total = totalCents(pedido, catalogo);
  const esgotadasNoPedido = soldOutLineIds(pedido, catalogo);
  const podeLancar = pedido.lines.length > 0 && esgotadasNoPedido.length === 0 && !ocupado;

  async function criarFicha() {
    setErro(null);
    const r = await executar(() => criarFichaManualAction({ tableId: mesaId }), {
      semAviso: true,
    });
    if (r.ok) {
      if (r.mensagem) avisar(r.mensagem);
      setFichaSelecionadaId(r.dados.id);
      setFichasLocais((prev) => [
        ...prev,
        {
          id: r.dados.id,
          tab_number: r.dados.ficha,
          label: r.dados.apelido,
          opened_at: new Date().toISOString(),
          closed_at: null,
          orders_count: 0,
          open_orders: 0,
          total_cents: 0,
        },
      ]);
    } else {
      setErro(r.mensagem);
    }
  }

  async function lancar() {
    setErro(null);
    const assinatura = `${contentSignature(pedido)}|${fichaSelecionadaId ?? ""}`;
    if (!chave.current || chave.current.assinatura !== assinatura) {
      chave.current = { id: crypto.randomUUID(), assinatura };
    }
    const chaveDeEnvio = chave.current.id;
    const r = await executar(
      () =>
        lancarPedidoAction({
          tableId: mesaId,
          itens: pedido.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity })),
          nota: pedido.note.trim() === "" ? null : pedido.note.trim(),
          chaveDeEnvio,
          tabId: fichaSelecionadaId,
        }),
      { semAviso: true },
    );
    if (r.ok) {
      if (r.mensagem) avisar(r.mensagem);
      aoFechar();
    } else {
      setErro(r.mensagem);
    }
  }

  return (
    <Folha
      aberta
      aoFechar={aoFechar}
      titulo={`Lançar pedido · MESA ${mesaNumero}`}
      posicao="grande"
      testId="folha-lancar"
      rodape={
        <div className="space-y-3">
          <input
            type="text"
            maxLength={NOTE_MAX_LENGTH}
            value={pedido.note}
            onChange={(e) => setPedido((p) => withNote(p, e.target.value))}
            data-testid="lancar-observacao"
            aria-label="Observação (opcional)"
            placeholder="Observação (opcional), ex.: com gelo e limão"
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-4 text-body text-fg"
          />
          {erro ? (
            <p role="alert" data-testid="lancar-erro" className="text-body font-bold text-danger">
              {erro}
            </p>
          ) : null}
          {esgotadasNoPedido.length > 0 ? (
            <p role="alert" className="text-body font-bold text-danger">
              Tire do pedido as bebidas esgotadas para continuar.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-item text-fg tabular-nums" data-testid="lancar-resumo">
              {quantidade === 0
                ? "Nenhuma bebida escolhida"
                : `${formatDrinkCount(quantidade)} · ${formatBRL(total)}`}
            </p>
            <div className="flex gap-3">
              <Button variant="secondary" onClick={aoFechar}>
                Cancelar
              </Button>
              <Button
                size="lg"
                disabled={!podeLancar}
                data-testid="lancar-enviar"
                onClick={() => void lancar()}
              >
                Lançar pedido
              </Button>
            </div>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <section
          aria-label="Para qual ficha?"
          data-testid="seletor-ficha-lancar"
          className="space-y-2 rounded-card border-2 border-line bg-surface-2 px-3 py-3"
        >
          <p className="text-body font-bold text-fg">Para qual ficha?</p>
          <div className="flex flex-wrap items-center gap-2">
            <ChipDeOpcao
              ativo={fichaSelecionadaId === null}
              aoClicar={() => setFichaSelecionadaId(null)}
              rotulo="Mesa geral (sem ficha)"
              testId="chip-ficha-geral"
            />
            {fichasDisponiveis.map((ficha) => (
              <ChipDeOpcao
                key={ficha.id}
                ativo={fichaSelecionadaId === ficha.id}
                aoClicar={() => setFichaSelecionadaId(ficha.id)}
                rotulo={
                  etiquetaDaFicha(ficha.tab_number, ficha.label) ?? `Ficha ${ficha.tab_number}`
                }
                testId={`chip-ficha-${ficha.tab_number}`}
              />
            ))}
            <Button
              variant="secondary"
              disabled={ocupado}
              data-testid="nova-ficha-lancar"
              onClick={() => void criarFicha()}
            >
              + Nova ficha
            </Button>
          </div>
        </section>

        <label className="relative block">
          <span className="sr-only">Buscar bebida</span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            onKeyDown={aoTeclarNaBusca(busca, () => setBusca(""))}
            placeholder="Buscar bebida"
            autoComplete="off"
            data-testid="lancar-busca"
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface pr-4 pl-11 text-body text-fg"
          />
        </label>

        <div role="group" aria-label="Categorias" className="flex flex-wrap gap-2">
          <ChipDeOpcao
            ativo={categoriaId === null}
            aoClicar={() => setCategoriaId(null)}
            rotulo="Todas"
          />
          {categorias.map((categoria) => (
            <ChipDeOpcao
              key={categoria.id}
              ativo={categoriaId === categoria.id}
              aoClicar={() => setCategoriaId(categoria.id)}
              rotulo={categoria.name}
            />
          ))}
        </div>

        {categorias.length === 0 ? (
          <p className="text-body text-muted" data-testid="lancar-sem-cardapio">
            Não conseguimos carregar o cardápio. Recarregue a página e tente de novo.
          </p>
        ) : null}

        {visiveis.map((categoria) => (
          <section key={categoria.id} aria-label={categoria.name} className="space-y-1">
            <h3 className="flex items-center gap-2 text-item text-fg">
              <CategoryIcon category={categoria.icon} />
              {categoria.name}
            </h3>
            <ul className="divide-y-2 divide-line">
              {categoria.bebidas.map((bebida) => {
                const qtd = quantityOf(pedido, bebida.id);
                const esgotada = esgotadas.has(bebida.id);
                return (
                  <li
                    key={bebida.id}
                    data-testid="lancar-bebida"
                    data-bebida={bebida.name}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block text-body font-bold text-fg">{bebida.name}</span>
                      <span className="block text-desc text-muted tabular-nums">
                        {formatBRL(bebida.priceCents)}
                        {bebida.alcoholic ? " · +18" : ""}
                      </span>
                    </span>
                    {esgotada ? (
                      <span className="flex items-center gap-2">
                        <span className="rounded-control border-2 border-danger px-2 py-1 text-desc font-bold text-danger">
                          ESGOTADO
                        </span>
                        {qtd > 0 ? (
                          <Button
                            variant="secondary"
                            onClick={() => setPedido((p) => removeLine(p, bebida.id).draft)}
                          >
                            Remover
                          </Button>
                        ) : null}
                      </span>
                    ) : qtd === 0 ? (
                      <Button
                        variant="secondary"
                        data-testid="lancar-adicionar"
                        aria-label={`Adicionar ${bebida.name}`}
                        onClick={() => setPedido((p) => addUnits(p, bebida.id))}
                      >
                        + Adicionar
                      </Button>
                    ) : (
                      <QuantityStepper
                        value={qtd}
                        label={bebida.name}
                        onIncrement={() => setPedido((p) => addUnits(p, bebida.id))}
                        onDecrement={() => setPedido((p) => removeUnit(p, bebida.id))}
                        incrementDisabled={checkAdd(pedido, bebida.id) !== null}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {categorias.length > 0 && visiveis.length === 0 ? (
          <p className="text-body text-muted">Nenhuma bebida com esse nome.</p>
        ) : null}
      </div>
    </Folha>
  );
}

function ChipDeOpcao({
  ativo,
  aoClicar,
  rotulo,
  testId,
}: {
  ativo: boolean;
  aoClicar: () => void;
  rotulo: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={ativo}
      data-testid={testId}
      onClick={aoClicar}
      className={cn(
        "min-h-btn rounded-control border-2 px-4 text-body font-bold",
        ativo
          ? "border-primary bg-primary text-on-primary"
          : "border-line-strong bg-surface text-fg hover:bg-surface-2",
      )}
    >
      {rotulo}
    </button>
  );
}
