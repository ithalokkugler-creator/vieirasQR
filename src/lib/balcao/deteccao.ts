import type { PanelOrder, PanelSnapshot } from "./contratos";
import { parseInstante } from "./relogio";

/**
 * O que o retrato do painel diz para o SOM e para as faixas (seções 6 e 2.4 da preparação), em
 * funções puras. O tempo é medido com o relógio do SERVIDOR (veja relogio.ts), nunca com o do
 * computador: quem chama passa `agoraServidorMs`.
 *
 * Limites vêm do restaurante (`warn_after_s` e `late_after_s` do retrato; padrão 180 s e 360 s,
 * configuráveis pelo dono). Idade = agora - created_at, para pedidos pendentes e em preparo.
 */

export type FaixaDeEspera = "normal" | "atencao" | "atrasado";

export type SinaisPainel = {
  /** public_id dos pedidos pending que ninguém abriu (seen_at nulo): tocam "pedido novo". */
  pedidosNovosNaoVistos: string[];
  /** id dos chamados de atendente ou de conta ainda abertos. */
  chamadosAbertos: string[];
  /** id dos avisos de falta ou item errado ainda abertos. */
  faltasAbertas: string[];
  /** public_id dos pedidos abertos com espera >= late_after_s: o toque de pedido novo volta. */
  pedidosAtrasados: string[];
  /** public_id dos pedidos abertos com espera >= warn_after_s e < late_after_s (só visual). */
  pedidosEmAtencao: string[];
  /** Atalho: há pedido novo não visto. */
  haPedidoNovoNaoVisto: boolean;
  /** Atalho: há chamado aberto. */
  haChamadoAberto: boolean;
  /** Atalho: há aviso de falta aberto. */
  haFaltaAberta: boolean;
  /** Atalho: há pedido atrasado. */
  haPedidoAtrasado: boolean;
};

/** Espera do pedido em segundos (nunca negativa). Data ilegível conta como 0. */
export function esperaEmSegundos(
  order: Pick<PanelOrder, "created_at">,
  agoraServidorMs: number,
): number {
  const criado = parseInstante(order.created_at);
  if (Number.isNaN(criado)) return 0;
  return Math.max(0, (agoraServidorMs - criado) / 1000);
}

export function faixaDeEspera(
  esperaS: number,
  warnAfterS: number,
  lateAfterS: number,
): FaixaDeEspera {
  if (esperaS >= lateAfterS) return "atrasado";
  if (esperaS >= warnAfterS) return "atencao";
  return "normal";
}

export function analisarFila(snapshot: PanelSnapshot, agoraServidorMs: number): SinaisPainel {
  const { warn_after_s, late_after_s } = snapshot.restaurant;
  const pedidosNovosNaoVistos: string[] = [];
  const pedidosAtrasados: string[] = [];
  const pedidosEmAtencao: string[] = [];

  for (const order of snapshot.orders) {
    if (order.status === "pending" && order.seen_at === null) {
      pedidosNovosNaoVistos.push(order.public_id);
    }
    const faixa = faixaDeEspera(
      esperaEmSegundos(order, agoraServidorMs),
      warn_after_s,
      late_after_s,
    );
    if (faixa === "atrasado") pedidosAtrasados.push(order.public_id);
    else if (faixa === "atencao") pedidosEmAtencao.push(order.public_id);
  }
  const chamadosAbertos = snapshot.service_calls.map((c) => c.id);
  const faltasAbertas = (snapshot.missing_reports ?? []).map((m) => m.id);

  return {
    pedidosNovosNaoVistos,
    chamadosAbertos,
    faltasAbertas,
    pedidosAtrasados,
    pedidosEmAtencao,
    haPedidoNovoNaoVisto: pedidosNovosNaoVistos.length > 0,
    haChamadoAberto: chamadosAbertos.length > 0,
    haFaltaAberta: faltasAbertas.length > 0,
    haPedidoAtrasado: pedidosAtrasados.length > 0,
  };
}

function mesmosIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * Os dois conjuntos de sinais dizem a mesma coisa? O hook só troca o estado (e redesenha a tela)
 * quando isto é falso; o recálculo a cada segundo, sozinho, não redesenha nada.
 */
export function sinaisIguais(a: SinaisPainel, b: SinaisPainel): boolean {
  return (
    mesmosIds(a.pedidosNovosNaoVistos, b.pedidosNovosNaoVistos) &&
    mesmosIds(a.chamadosAbertos, b.chamadosAbertos) &&
    mesmosIds(a.faltasAbertas, b.faltasAbertas) &&
    mesmosIds(a.pedidosAtrasados, b.pedidosAtrasados) &&
    mesmosIds(a.pedidosEmAtencao, b.pedidosEmAtencao)
  );
}

/**
 * Entrada do motor de som: os conjuntos que mandam tocar. O alerta de pedido (dois tons) vale para
 * "novo não visto", "atrasado" e "falta aberta"; o chamado tem tom próprio.
 */
export function entradaDoSom(sinais: SinaisPainel): {
  alertaPedido: Set<string>;
  chamados: Set<string>;
} {
  return {
    alertaPedido: new Set([
      ...sinais.pedidosNovosNaoVistos,
      ...sinais.pedidosAtrasados,
      ...sinais.faltasAbertas.map((id) => `falta:${id}`),
    ]),
    chamados: new Set(sinais.chamadosAbertos),
  };
}
