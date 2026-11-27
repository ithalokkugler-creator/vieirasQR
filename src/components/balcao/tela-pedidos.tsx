"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  avancarPedidoAction,
  desfazerEntregaAction,
  marcarVistoAction,
} from "@/app/(painel)/(equipe)/balcao/actions";
import { Button } from "@/components/ui/button";
import type { PanelOrder } from "@/lib/balcao/contratos";
import {
  agruparFila,
  decidirTecla,
  ordemDeNavegacao,
  ordenarChamados,
  ordenarFaltas,
  proximaSelecao,
  proximoDepoisDeConcluir,
} from "@/lib/balcao/fila";
import { MENSAGENS_SUCESSO, TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { CartaoChamado } from "./cartao-chamado";
import { CartaoFaltaItem } from "./cartao-falta-item";
import { CartaoFila } from "./cartao-fila";
import { DetalhePedido, type ConclusaoDoPedido } from "./detalhe-pedido";
import { EspacoPlanta } from "./espaco-planta";
import { useFolhas } from "./folhas-do-balcao";
import { useAcoes, usePainelDoBalcao } from "./painel-contexto";
import { PainelLateral } from "./painel-lateral";
import { ResumoDoTurno } from "./resumo-turno";

/**
 * S1, Pedidos (/balcao): a fila à esquerda, o espaço da planta no meio e o pedido selecionado à
 * direita. Selecionar um pedido novo chama "marcar visto" (o som de pedido novo para). Teclado: setas
 * percorrem a fila, Enter avança o selecionado, Esc limpa seleção e E abre Esgotados (nunca em campo
 * de texto nem com folha aberta).
 */
export function TelaPedidos() {
  const { snapshot } = usePainelDoBalcao();
  const { executar, avisar } = useAcoes();
  const { abrir } = useFolhas();
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [resumoAberto, setResumoAberto] = useState(false);
  const cartoes = useRef(new Map<string, HTMLButtonElement>());
  const jaVistos = useRef(new Set<string>());

  const orders = snapshot?.orders;
  const calls = snapshot?.service_calls;
  const missingReports = snapshot?.missing_reports;
  const modoSimples = snapshot?.restaurant.simple_mode ?? false;
  const grupos = useMemo(() => agruparFila(orders ?? []), [orders]);
  const chamados = useMemo(() => ordenarChamados(calls ?? []), [calls]);
  const faltas = useMemo(() => ordenarFaltas(missingReports ?? []), [missingReports]);
  const ordem = useMemo(() => ordemDeNavegacao(grupos), [grupos]);
  const selecionado = useMemo(
    () => (orders ?? []).find((o) => o.public_id === selecionadoId) ?? null,
    [orders, selecionadoId],
  );

  const selecionar = useCallback(
    (pedido: PanelOrder) => {
      setSelecionadoId(pedido.public_id);
      // Abrir um pedido novo é "ver": o som de pedido novo para.
      if (pedido.status === "pending" && pedido.seen_at === null) {
        if (!jaVistos.current.has(pedido.public_id)) {
          jaVistos.current.add(pedido.public_id);
          void executar(() => marcarVistoAction({ publicId: pedido.public_id }), {
            silencioso: true,
          });
        }
      }
    },
    [executar],
  );

  const contextoSelecaoRef = useRef<{ id: string; ordem: string[] } | null>(null);
  const ordemAtualRef = useRef<string[]>(ordem);
  const ordersAtualRef = useRef<PanelOrder[] | undefined>(orders);
  useEffect(() => {
    ordemAtualRef.current = ordem;
    ordersAtualRef.current = orders;
    if (selecionadoId && ordem.includes(selecionadoId)) {
      contextoSelecaoRef.current = { id: selecionadoId, ordem };
    }
  }, [selecionadoId, ordem, orders]);

  const selecionarProximoApos = useCallback(
    (concluidoId: string) => {
      const ordemAtual = ordemAtualRef.current;
      const atuais = new Set(ordemAtual);
      const ordemAnterior =
        contextoSelecaoRef.current?.id === concluidoId
          ? contextoSelecaoRef.current.ordem
          : ordemAtual;
      const ordemSincronizada = [
        ...ordemAnterior.filter((id) => id === concluidoId || atuais.has(id)),
        ...ordemAtual.filter((id) => id !== concluidoId && !ordemAnterior.includes(id)),
      ];
      const proximoId = proximoDepoisDeConcluir(ordemSincronizada, concluidoId);
      if (proximoId === null) {
        setSelecionadoId(null);
        return;
      }
      const proximoPedido = ordersAtualRef.current?.find((o) => o.public_id === proximoId);
      if (proximoPedido) selecionar(proximoPedido);
      else setSelecionadoId(proximoId);
    },
    [selecionar],
  );

  const aoConcluirPedido = useCallback(
    (info: ConclusaoDoPedido) => {
      if (info.acao === "avancar" && info.entregue) {
        avisar(MENSAGENS_SUCESSO.avancou("delivered"), "ok", {
          rotulo: "Desfazer",
          executar: () => void executar(() => desfazerEntregaAction({ publicId: info.publicId })),
        });
        selecionarProximoApos(info.publicId);
        return;
      }
      if (info.acao === "recusar") {
        selecionarProximoApos(info.publicId);
      }
    },
    [avisar, executar, selecionarProximoApos],
  );

  const avancarPeloTeclado = useCallback(
    async (pedido: PanelOrder) => {
      const vaiEntregar = pedido.status === "preparing" || modoSimples;
      const resultado = await executar(
        () => avancarPedidoAction({ publicId: pedido.public_id, statusEsperado: pedido.status }),
        vaiEntregar ? { semAviso: true } : undefined,
      );
      if (!resultado.ok) {
        if (vaiEntregar) avisar(resultado.mensagem, "erro");
        return;
      }
      const entregue = resultado.dados.status === "delivered";
      if (vaiEntregar && (!entregue || !resultado.mudou) && resultado.mensagem) {
        avisar(resultado.mensagem, "ok");
      }
      if (entregue && resultado.mudou) {
        aoConcluirPedido({ publicId: pedido.public_id, acao: "avancar", entregue: true });
      }
    },
    [aoConcluirPedido, avisar, executar, modoSimples],
  );

  // Teclado: setas percorrem a fila, Enter avança o selecionado, Esc limpa seleção e E abre Esgotados.
  const estadoDoTeclado = useRef({
    ordem,
    selecionado,
    orders,
    selecionar,
    avancarPeloTeclado,
    abrir,
  });
  useEffect(() => {
    estadoDoTeclado.current = {
      ordem,
      selecionado,
      orders,
      selecionar,
      avancarPeloTeclado,
      abrir,
    };
  });
  useEffect(() => {
    function aoTeclar(evento: KeyboardEvent) {
      if (evento.defaultPrevented) return;
      const alvo = evento.target instanceof HTMLElement ? evento.target : null;
      const cartao = alvo?.closest("[data-cartao-da-fila]") as HTMLElement | null;
      const acao = decidirTecla({
        key: evento.key,
        ctrl: evento.ctrlKey,
        alt: evento.altKey,
        meta: evento.metaKey,
        repeticao: evento.repeat,
        dialogoAberto: document.querySelector("dialog[open]") !== null,
        alvo: {
          editavel:
            !!alvo &&
            (alvo.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)),
          interativo: !!alvo?.closest("button, a, summary, [role='button'], [role='switch']"),
          cartaoDaFila: cartao
            ? { selecionado: cartao.getAttribute("data-selecionado") === "true" }
            : null,
        },
      });
      if (!acao) return;

      const atual = estadoDoTeclado.current;
      if (acao === "limpar") {
        evento.preventDefault();
        setSelecionadoId(null);
        setResumoAberto(false);
        return;
      }
      if (acao === "esgotados") {
        evento.preventDefault();
        atual.abrir("esgotados");
        return;
      }
      if (acao === "avancar") {
        const pedido = atual.selecionado;
        if (!pedido) return;
        evento.preventDefault();
        void atual.avancarPeloTeclado(pedido);
        return;
      }

      const proximo = proximaSelecao(atual.ordem, atual.selecionado?.public_id ?? null, acao);
      if (proximo === null) return;
      evento.preventDefault();
      const pedido = atual.orders?.find((o) => o.public_id === proximo);
      if (pedido) atual.selecionar(pedido);
      const botao = cartoes.current.get(proximo);
      botao?.focus({ preventScroll: true });
      botao?.scrollIntoView({ block: "nearest" });
    }
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);

  if (!snapshot) return null;
  const { warn_after_s: aviso, late_after_s: atraso } = snapshot.restaurant;
  const painelAberto = selecionado !== null || resumoAberto;
  const vazia =
    grupos.novos.length === 0 &&
    grupos.emPreparo.length === 0 &&
    chamados.length === 0 &&
    faltas.length === 0;

  const renderCartao = (pedido: PanelOrder) => (
    <li key={pedido.public_id}>
      <CartaoFila
        pedido={pedido}
        selecionado={pedido.public_id === selecionadoId}
        warnAfterS={aviso}
        lateAfterS={atraso}
        aoSelecionar={selecionar}
        refCartao={(no) => {
          if (no) cartoes.current.set(pedido.public_id, no);
          else cartoes.current.delete(pedido.public_id);
        }}
      />
    </li>
  );

  return (
    <div
      className="relative grid h-full min-h-0 grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)] min-[1280px]:grid-cols-[minmax(21rem,26rem)_minmax(0,1fr)_minmax(23rem,28rem)] min-[1920px]:grid-cols-[28rem_minmax(0,1fr)_32rem]"
      data-testid="tela-pedidos"
    >
      <section
        aria-label="Fila de pedidos"
        data-testid="fila"
        className="min-h-0 space-y-5 overflow-y-auto border-r-2 border-line p-3"
      >
        {vazia ? (
          <p className="px-1 py-6 text-center text-category text-muted" data-testid="fila-vazia">
            {TEXTOS_BALCAO.filaVazia}
          </p>
        ) : null}

        {faltas.length > 0 ? (
          <div className="space-y-2" data-testid="grupo-faltas">
            <h2 className="px-1 text-item tracking-wide text-fg">
              ITENS FALTANDO ({faltas.length})
            </h2>
            {faltas.map((falta) => (
              <CartaoFaltaItem key={falta.id} falta={falta} />
            ))}
          </div>
        ) : null}

        {chamados.length > 0 ? (
          <div className="space-y-2" data-testid="grupo-chamados">
            <h2 className="px-1 text-item tracking-wide text-fg">CHAMADOS ({chamados.length})</h2>
            {chamados.map((chamado) => (
              <CartaoChamado key={chamado.id} chamado={chamado} />
            ))}
          </div>
        ) : null}

        {grupos.novos.length > 0 ? (
          <div className="space-y-2" data-testid="grupo-novos">
            <h2 className="px-1 text-item tracking-wide text-fg">NOVOS ({grupos.novos.length})</h2>
            <ul className="space-y-3">{grupos.novos.map(renderCartao)}</ul>
          </div>
        ) : null}

        {grupos.emPreparo.length > 0 ? (
          <div className="space-y-2" data-testid="grupo-em-preparo">
            <h2 className="px-1 text-item tracking-wide text-fg">
              EM PREPARO ({grupos.emPreparo.length})
            </h2>
            <ul className="space-y-3">{grupos.emPreparo.map(renderCartao)}</ul>
          </div>
        ) : null}
      </section>

      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <EspacoPlanta className="min-h-56 flex-1" modo="mapa-rapido" />
        <div className="min-[1280px]:hidden">
          <Button variant="secondary" onClick={() => setResumoAberto(true)}>
            Resumo do turno
          </Button>
        </div>
      </div>

      <PainelLateral
        aberto={painelAberto}
        aoFechar={() => {
          setSelecionadoId(null);
          setResumoAberto(false);
        }}
        rotulo={selecionado ? "Pedido selecionado" : "Resumo do turno"}
        testId="painel-direita"
      >
        {selecionado ? (
          <DetalhePedido
            key={selecionado.public_id}
            pedido={selecionado}
            aoConcluir={aoConcluirPedido}
          />
        ) : (
          <ResumoDoTurno />
        )}
      </PainelLateral>
    </div>
  );
}
