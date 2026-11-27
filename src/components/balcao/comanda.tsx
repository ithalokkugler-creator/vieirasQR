"use client";

import { useId, useMemo, useState } from "react";
import {
  bloquearMesaAction,
  fecharFichaAction,
  fecharMesaAction,
  juntarFichasAction,
  renomearFichaAction,
} from "@/app/(painel)/(equipe)/balcao/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PanelHistoryEntry, PanelOrder, PanelSessionTab } from "@/lib/balcao/contratos";
import { etiquetaDaFicha, etiquetaDeOrigem } from "@/lib/balcao/fila";
import { descreverDesfecho } from "@/lib/balcao/historico";
import { confirmacaoFecharFicha, confirmacaoFecharMesa } from "@/lib/balcao/mensagens";
import { comandaDaMesa, linhasDeMesas } from "@/lib/balcao/mesas";
import { formatBRL } from "@/lib/format";
import { CartaoChamado } from "./cartao-chamado";
import { CartaoFaltaItem } from "./cartao-falta-item";
import { Folha } from "./folha";
import { FolhaEditarPedido, type ItemEditavel } from "./folha-editar-pedido";
import { LancarPedido } from "./lancar-pedido";
import { useAcoes, usePainelDoBalcao } from "./painel-contexto";
import { SeloDoEstado } from "./selo-estado-mesa";
import { DuracaoDesde, HaQuantoTempo } from "./tique";

type PedidoParaEditar = {
  publicId: string;
  dailyNumber: number;
  tableNumber: number;
  items: ItemEditavel[];
};

const APELIDO_FICHA_MAX = 24;

function extrairItensEditaveis(
  items: readonly {
    id?: string;
    name: string;
    quantity: number;
    unit_price_cents?: number;
  }[],
): ItemEditavel[] | null {
  if (items.length === 0) return null;
  const editaveis: ItemEditavel[] = [];
  for (const item of items) {
    if (typeof item.id !== "string") return null;
    editaveis.push({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      unit_price_cents: item.unit_price_cents,
    });
  }
  return editaveis;
}

/**
 * A comanda de uma mesa (coluna da direita do S2): alertas abertos (faltas e chamados), pedidos
 * agrupados por ficha (ou lançados no balcão sem ficha), fichas já fechadas recolhidas, total
 * estimado ("estimado, não é documento fiscal") e as ações de lançar pedido, juntar/renomear/fechar
 * fichas, fechar mesa inteira e bloquear pedidos.
 * Use `key={mesaId}`: trocar de mesa recomeça a comanda limpa.
 */
export function Comanda({ mesaId }: { mesaId: string }) {
  const { snapshot } = usePainelDoBalcao();
  const { executar, avisar, ocupado } = useAcoes();
  const [lancando, setLancando] = useState(false);
  const [juntando, setJuntando] = useState(false);
  const [fichaRenomeando, setFichaRenomeando] = useState<PanelSessionTab | null>(null);
  const [pedidoEditando, setPedidoEditando] = useState<PedidoParaEditar | null>(null);
  const [confirmarFechar, setConfirmarFechar] = useState<number | null>(null);
  const [confirmarFecharFicha, setConfirmarFecharFicha] = useState<{
    ficha: PanelSessionTab;
    pedidosAbertos: number;
  } | null>(null);

  const linha = useMemo(
    () => (snapshot ? linhasDeMesas(snapshot).find((l) => l.id === mesaId) : undefined),
    [snapshot, mesaId],
  );
  const comanda = useMemo(
    () => (snapshot ? comandaDaMesa(snapshot, mesaId) : null),
    [snapshot, mesaId],
  );
  if (!snapshot || !linha || !comanda) {
    return <p className="p-6 text-body text-muted">Esta mesa não está mais disponível.</p>;
  }

  const mesa = snapshot.tables.find((m) => m.id === mesaId);
  const temComanda = mesa?.session != null;
  const fichasAbertas = comanda.fichas.filter((f) => f.closed_at === null);
  const fichasFechadas = comanda.fichas.filter((f) => f.closed_at !== null);
  const fichasIds = new Set(comanda.fichas.map((f) => f.id));

  const abertosSemFicha = comanda.abertos.filter((p) => !p.tab_id || !fichasIds.has(p.tab_id));
  const encerradosSemFicha = comanda.encerrados.filter(
    (p) => !p.tab_id || !fichasIds.has(p.tab_id),
  );
  const temSemFicha = abertosSemFicha.length > 0 || encerradosSemFicha.length > 0;
  const semPedidos = comanda.abertos.length === 0 && comanda.encerrados.length === 0;
  const somaFichasFechadas = fichasFechadas.reduce((acc, f) => acc + f.total_cents, 0);

  async function fechar(forcar: boolean) {
    const r = await executar(() => fecharMesaAction({ tableId: mesaId, forcar }), {
      semAviso: true,
    });
    if (r.ok) {
      setConfirmarFechar(null);
      if (r.mensagem) avisar(r.mensagem);
    } else if (r.precisaConfirmar) {
      setConfirmarFechar(r.precisaConfirmar.pedidosAbertos);
    } else {
      setConfirmarFechar(null);
      avisar(r.mensagem, "erro");
    }
  }

  async function fecharFicha(ficha: PanelSessionTab, forcar: boolean) {
    const r = await executar(() => fecharFichaAction({ tabId: ficha.id, forcar }), {
      semAviso: true,
    });
    if (r.ok) {
      setConfirmarFecharFicha(null);
      if (r.mensagem) avisar(r.mensagem);
    } else if (r.precisaConfirmar?.tipo === "fechar_ficha") {
      setConfirmarFecharFicha({
        ficha,
        pedidosAbertos: r.precisaConfirmar.pedidosAbertos,
      });
    } else {
      setConfirmarFecharFicha(null);
      avisar(r.mensagem, "erro");
    }
  }

  return (
    <div className="space-y-5 p-4" data-testid="comanda" data-numero={linha.numero}>
      <header className="space-y-2">
        <h2 className="flex flex-wrap items-center gap-3 text-table text-fg tabular-nums">
          MESA {linha.numero}
          <SeloDoEstado estado={linha.estado} />
        </h2>
        <p className="text-body text-fg" data-testid="comanda-tempo">
          {linha.abertaEm ? (
            <>
              Comanda aberta há <DuracaoDesde desde={linha.abertaEm} />
            </>
          ) : (
            "Mesa sem comanda aberta."
          )}
        </p>
        {linha.bloqueada ? (
          <p className="text-body font-bold text-danger" data-testid="comanda-bloqueada">
            Pedidos pelo celular bloqueados nesta mesa.
          </p>
        ) : null}
      </header>

      {comanda.faltas.length > 0 ? (
        <div className="space-y-2">
          {comanda.faltas.map((falta) => (
            <CartaoFaltaItem key={falta.id} falta={falta} ocultarAbrirMesa />
          ))}
        </div>
      ) : null}

      {comanda.chamados.length > 0 ? (
        <div className="space-y-2">
          {comanda.chamados.map((chamado) => (
            <CartaoChamado key={chamado.id} chamado={chamado} />
          ))}
        </div>
      ) : null}

      <section aria-labelledby="comanda-pedidos" className="space-y-4">
        <h3 id="comanda-pedidos" className="text-item text-fg">
          Pedidos da comanda
        </h3>

        {semPedidos && comanda.fichas.length === 0 ? (
          <p className="text-body text-muted" data-testid="comanda-vazia">
            Nenhum pedido nesta comanda.
          </p>
        ) : null}

        {fichasAbertas.map((ficha) => {
          const abertosDaFicha = comanda.abertos.filter((p) => p.tab_id === ficha.id);
          const encerradosDaFicha = comanda.encerrados.filter((p) => p.tab_id === ficha.id);
          const tituloFicha =
            etiquetaDaFicha(ficha.tab_number, ficha.label) ?? `Ficha ${ficha.tab_number}`;

          return (
            <section
              key={ficha.id}
              data-testid={`ficha-${ficha.tab_number}`}
              className="space-y-3 rounded-card border-2 border-line-strong bg-surface p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-item text-fg tabular-nums">
                  {tituloFicha} · {formatBRL(ficha.total_cents)}
                </h4>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    disabled={ocupado}
                    data-testid={`renomear-ficha-${ficha.tab_number}`}
                    onClick={() => setFichaRenomeando(ficha)}
                    className="px-3 text-desc"
                  >
                    Renomear
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={ocupado}
                    data-testid={`fechar-ficha-${ficha.tab_number}`}
                    onClick={() => void fecharFicha(ficha, false)}
                    className="px-3 text-desc"
                  >
                    Fechar Ficha {ficha.tab_number}
                  </Button>
                </div>
              </div>

              {abertosDaFicha.length === 0 && encerradosDaFicha.length === 0 ? (
                <p className="text-desc text-muted">Nenhum pedido nesta ficha ainda.</p>
              ) : (
                <ListaDePedidos
                  abertos={abertosDaFicha}
                  encerrados={encerradosDaFicha}
                  tableNumber={linha.numero}
                  aoEditar={setPedidoEditando}
                />
              )}
            </section>
          );
        })}

        {temSemFicha ? (
          <section data-testid="pedidos-sem-ficha" className="space-y-2">
            {comanda.fichas.length > 0 ? (
              <h4 className="text-body font-bold text-fg">Lançados no balcão (sem ficha)</h4>
            ) : null}
            <ListaDePedidos
              abertos={abertosSemFicha}
              encerrados={encerradosSemFicha}
              tableNumber={linha.numero}
              aoEditar={setPedidoEditando}
            />
          </section>
        ) : null}

        {fichasFechadas.length > 0 ? (
          <details
            data-testid="fichas-fechadas"
            className="rounded-card border-2 border-line bg-surface-2 px-3 py-2"
          >
            <summary className="cursor-pointer py-1 text-body font-bold text-fg tabular-nums">
              {fichasFechadas.length === 1
                ? `1 ficha já fechada/paga · ${formatBRL(somaFichasFechadas)}`
                : `${fichasFechadas.length} fichas já fechadas/pagas · ${formatBRL(somaFichasFechadas)}`}
            </summary>
            <div className="mt-3 space-y-4 border-t-2 border-line pt-3">
              {fichasFechadas.map((ficha) => {
                const abertosDaFicha = comanda.abertos.filter((p) => p.tab_id === ficha.id);
                const encerradosDaFicha = comanda.encerrados.filter((p) => p.tab_id === ficha.id);
                const tituloFicha =
                  etiquetaDaFicha(ficha.tab_number, ficha.label) ?? `Ficha ${ficha.tab_number}`;
                return (
                  <div key={ficha.id} className="space-y-2">
                    <p className="text-body font-bold text-fg tabular-nums">
                      {tituloFicha} · {formatBRL(ficha.total_cents)}
                    </p>
                    {abertosDaFicha.length > 0 || encerradosDaFicha.length > 0 ? (
                      <ListaDePedidos
                        abertos={abertosDaFicha}
                        encerrados={encerradosDaFicha}
                        tableNumber={linha.numero}
                        aoEditar={setPedidoEditando}
                      />
                    ) : (
                      <p className="text-desc text-muted">Sem pedidos.</p>
                    )}
                  </div>
                );
              })}
            </div>
          </details>
        ) : null}
      </section>

      {temComanda && mesa?.session ? (
        <section
          className="rounded-card border-2 border-line-strong bg-surface-2 px-4 py-3"
          data-testid="comanda-total"
        >
          <p className="flex items-baseline justify-between gap-3">
            <span className="text-item text-fg">Total estimado</span>
            <span className="text-table text-fg tabular-nums">
              {formatBRL(mesa.session.total_cents)}
            </span>
          </p>
          <p className="text-desc text-muted">estimado, não é documento fiscal</p>
        </section>
      ) : null}

      <div className="space-y-3 border-t-2 border-line pt-4">
        <Button
          size="lg"
          fullWidth
          disabled={ocupado}
          data-testid="lancar-pedido"
          onClick={() => setLancando(true)}
        >
          Lançar pedido
        </Button>
        {fichasAbertas.length >= 2 ? (
          <Button
            size="lg"
            variant="secondary"
            fullWidth
            disabled={ocupado}
            data-testid="abrir-juntar-fichas"
            onClick={() => setJuntando(true)}
          >
            Juntar fichas
          </Button>
        ) : null}
        <Button
          size="lg"
          variant="secondary"
          fullWidth
          disabled={ocupado || !temComanda}
          data-testid="fechar-mesa"
          onClick={() => void fechar(false)}
        >
          Fechar mesa inteira
        </Button>
        <Button
          size="lg"
          variant="secondary"
          fullWidth
          disabled={ocupado}
          data-testid="bloquear-mesa"
          onClick={() =>
            void executar(() =>
              bloquearMesaAction({ tableId: mesaId, bloqueada: !linha.bloqueada }),
            )
          }
        >
          {linha.bloqueada ? "Desbloquear pedidos desta mesa" : "Bloquear pedidos desta mesa"}
        </Button>
      </div>

      {lancando ? (
        <LancarPedido
          mesaId={mesaId}
          mesaNumero={linha.numero}
          fichasAbertas={fichasAbertas}
          aoFechar={() => setLancando(false)}
        />
      ) : null}

      {fichaRenomeando ? (
        <FolhaRenomearFicha
          key={fichaRenomeando.id}
          ficha={fichaRenomeando}
          aoFechar={() => setFichaRenomeando(null)}
        />
      ) : null}

      {juntando && fichasAbertas.length >= 2 ? (
        <FolhaJuntarFichas fichas={fichasAbertas} aoFechar={() => setJuntando(false)} />
      ) : null}

      {pedidoEditando ? (
        <FolhaEditarPedido
          key={pedidoEditando.publicId}
          publicId={pedidoEditando.publicId}
          dailyNumber={pedidoEditando.dailyNumber}
          tableNumber={pedidoEditando.tableNumber}
          items={pedidoEditando.items}
          aoFechar={() => setPedidoEditando(null)}
        />
      ) : null}

      <Folha
        aberta={confirmarFechar !== null}
        aoFechar={() => setConfirmarFechar(null)}
        titulo={`Fechar a Mesa ${linha.numero}?`}
        testId="folha-fechar-mesa"
        rodape={
          <div className="flex flex-wrap gap-3">
            <Button
              variant="danger"
              disabled={ocupado}
              data-testid="confirmar-fechar-mesa"
              onClick={() => void fechar(true)}
            >
              Fechar mesmo assim
            </Button>
            <Button variant="secondary" onClick={() => setConfirmarFechar(null)}>
              Voltar
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg" data-testid="texto-fechar-mesa">
          {confirmacaoFecharMesa(confirmarFechar ?? 0)}
        </p>
        <p className="mt-2 text-desc text-muted">
          Os pedidos em aberto continuam na fila; só a comanda da mesa é encerrada.
        </p>
      </Folha>

      <Folha
        aberta={confirmarFecharFicha !== null}
        aoFechar={() => setConfirmarFecharFicha(null)}
        titulo={
          confirmarFecharFicha
            ? `Fechar a Ficha ${confirmarFecharFicha.ficha.tab_number}?`
            : "Fechar ficha?"
        }
        testId="folha-fechar-ficha"
        rodape={
          <div className="flex flex-wrap gap-3">
            <Button
              variant="danger"
              disabled={ocupado}
              data-testid="confirmar-fechar-ficha"
              onClick={() =>
                confirmarFecharFicha && void fecharFicha(confirmarFecharFicha.ficha, true)
              }
            >
              Fechar mesmo assim
            </Button>
            <Button variant="secondary" onClick={() => setConfirmarFecharFicha(null)}>
              Voltar
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg" data-testid="texto-fechar-ficha">
          {confirmacaoFecharFicha(confirmarFecharFicha?.pedidosAbertos ?? 0)}
        </p>
        <p className="mt-2 text-desc text-muted">
          Os pedidos em aberto continuam na fila; só esta ficha é encerrada.
        </p>
      </Folha>
    </div>
  );
}

function ListaDePedidos({
  abertos,
  encerrados,
  tableNumber,
  aoEditar,
}: {
  abertos: PanelOrder[];
  encerrados: PanelHistoryEntry[];
  tableNumber: number;
  aoEditar: (pedido: PedidoParaEditar) => void;
}) {
  return (
    <ul className="space-y-2">
      {abertos.map((pedido) => {
        const itensEditaveis = extrairItensEditaveis(pedido.items);
        return (
          <li
            key={pedido.public_id}
            data-testid="comanda-pedido"
            data-status={pedido.status}
            className="space-y-1 rounded-card border-2 border-line bg-surface px-3 py-2"
          >
            <p className="flex flex-wrap items-center gap-2 text-body font-bold text-fg">
              Pedido Nº {pedido.daily_number}
              <Badge tone={pedido.status === "pending" ? "new" : "preparing"}>
                {pedido.status === "pending" ? "NOVO" : "EM PREPARO"}
              </Badge>
              {etiquetaDeOrigem(pedido.source) ? (
                <Badge>{etiquetaDeOrigem(pedido.source)}</Badge>
              ) : null}
            </p>
            <p className="text-desc font-bold text-muted">
              <HaQuantoTempo desde={pedido.created_at} />
            </p>
            <ul className="text-body text-fg">
              {pedido.items.map((item, index) => (
                <li key={item.id ?? `${item.name}-${index}`}>
                  <span className="font-bold tabular-nums">{item.quantity}×</span> {item.name}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {itensEditaveis ? (
                <button
                  type="button"
                  data-testid={`editar-pedido-${pedido.public_id}`}
                  onClick={() =>
                    aoEditar({
                      publicId: pedido.public_id,
                      dailyNumber: pedido.daily_number,
                      tableNumber,
                      items: itensEditaveis,
                    })
                  }
                  className="text-desc font-bold text-fg underline underline-offset-4 hover:text-primary"
                >
                  Editar pedido
                </button>
              ) : (
                <span />
              )}
              <p className="text-body font-bold text-fg tabular-nums">
                {formatBRL(pedido.total_cents)}
              </p>
            </div>
          </li>
        );
      })}

      {encerrados.map((pedido) => {
        const desfecho = descreverDesfecho(pedido);
        const itensEditaveis =
          pedido.status !== "cancelled" ? extrairItensEditaveis(pedido.items) : null;
        return (
          <li
            key={pedido.public_id}
            data-testid="comanda-pedido"
            data-status={pedido.status}
            className="space-y-1 rounded-card border-2 border-line px-3 py-2"
          >
            <p className="flex flex-wrap items-center gap-2 text-body font-bold text-fg">
              Pedido Nº {pedido.daily_number}
              <Badge tone={desfecho.tom === "entregue" ? "delivered" : "neutral"}>
                {desfecho.palavra}
              </Badge>
            </p>
            <ul className="text-body text-fg">
              {pedido.items.map((item, index) => (
                <li key={item.id ?? `${item.name}-${index}`}>
                  <span className="font-bold tabular-nums">{item.quantity}×</span> {item.name}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {itensEditaveis ? (
                <button
                  type="button"
                  data-testid={`editar-pedido-${pedido.public_id}`}
                  onClick={() =>
                    aoEditar({
                      publicId: pedido.public_id,
                      dailyNumber: pedido.daily_number,
                      tableNumber,
                      items: itensEditaveis,
                    })
                  }
                  className="text-desc font-bold text-fg underline underline-offset-4 hover:text-primary"
                >
                  Editar pedido
                </button>
              ) : (
                <span />
              )}
              <p className="text-body font-bold text-fg tabular-nums">
                {pedido.status === "cancelled" ? "não conta" : formatBRL(pedido.total_cents)}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function FolhaRenomearFicha({ ficha, aoFechar }: { ficha: PanelSessionTab; aoFechar: () => void }) {
  const { executar, ocupado } = useAcoes();
  const [apelido, setApelido] = useState(ficha.label ?? "");
  const formId = useId();

  async function salvar() {
    const limpo = apelido.trim();
    const r = await executar(() =>
      renomearFichaAction({ tabId: ficha.id, apelido: limpo === "" ? null : limpo }),
    );
    if (r.ok) aoFechar();
  }

  return (
    <Folha
      aberta
      aoFechar={aoFechar}
      titulo={`Renomear Ficha ${ficha.tab_number}`}
      testId="folha-renomear-ficha"
      rodape={
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" disabled={ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={ocupado}
            data-testid="confirmar-renomear-ficha"
          >
            Salvar
          </Button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <label className="block space-y-1.5">
          <span className="block text-body font-bold text-fg">
            Apelido da ficha <span className="font-normal text-muted">(opcional)</span>
          </span>
          <input
            type="text"
            autoFocus
            maxLength={APELIDO_FICHA_MAX}
            value={apelido}
            onChange={(e) => setApelido(e.target.value)}
            placeholder="Ex.: João, Canto..."
            data-testid="renomear-ficha-input"
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-4 text-body text-fg"
          />
          <span className="block text-right text-desc text-muted tabular-nums">
            {apelido.length}/{APELIDO_FICHA_MAX}
          </span>
        </label>
        <p className="text-desc text-muted">Deixe em branco para remover o apelido.</p>
      </form>
    </Folha>
  );
}

function FolhaJuntarFichas({
  fichas,
  aoFechar,
}: {
  fichas: PanelSessionTab[];
  aoFechar: () => void;
}) {
  const { executar, ocupado } = useAcoes();
  const [origemId, setOrigemId] = useState(fichas[0]?.id ?? "");
  const [destinoId, setDestinoId] = useState(fichas[1]?.id ?? "");

  const origemEfetiva = fichas.some((f) => f.id === origemId) ? origemId : (fichas[0]?.id ?? "");
  const destinoEfetiva = fichas.some((f) => f.id === destinoId)
    ? destinoId
    : (fichas[1]?.id ?? fichas[0]?.id ?? "");
  const iguais = origemEfetiva === destinoEfetiva;

  async function juntar() {
    if (!origemEfetiva || !destinoEfetiva || iguais) return;
    const r = await executar(() =>
      juntarFichasAction({ origemId: origemEfetiva, destinoId: destinoEfetiva }),
    );
    if (r.ok) aoFechar();
  }

  return (
    <Folha
      aberta
      aoFechar={aoFechar}
      titulo="Juntar fichas"
      testId="folha-juntar-fichas"
      rodape={
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" disabled={ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button
            disabled={ocupado || iguais || !origemEfetiva || !destinoEfetiva}
            data-testid="confirmar-juntar-fichas"
            onClick={() => void juntar()}
          >
            Juntar fichas
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-body text-fg">
          Todos os pedidos da ficha de origem passam para a ficha de destino, e a ficha de origem é
          fechada.
        </p>

        <label className="block space-y-1.5">
          <span className="block text-body font-bold text-fg">Ficha de origem</span>
          <select
            value={origemEfetiva}
            onChange={(e) => setOrigemId(e.target.value)}
            data-testid="juntar-origem"
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg"
          >
            {fichas.map((f) => (
              <option key={f.id} value={f.id}>
                {etiquetaDaFicha(f.tab_number, f.label) ?? `Ficha ${f.tab_number}`} (
                {formatBRL(f.total_cents)})
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="block text-body font-bold text-fg">Ficha de destino</span>
          <select
            value={destinoEfetiva}
            onChange={(e) => setDestinoId(e.target.value)}
            data-testid="juntar-destino"
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg"
          >
            {fichas.map((f) => (
              <option key={f.id} value={f.id}>
                {etiquetaDaFicha(f.tab_number, f.label) ?? `Ficha ${f.tab_number}`} (
                {formatBRL(f.total_cents)})
              </option>
            ))}
          </select>
        </label>

        {iguais ? (
          <p role="alert" className="text-body font-bold text-danger">
            Escolha duas fichas diferentes para juntar.
          </p>
        ) : null}
      </div>
    </Folha>
  );
}
