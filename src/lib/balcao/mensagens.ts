import { soldOutMessage } from "@/lib/pedidos/mensagens";
import type {
  AdvanceOrderResult,
  CloseTableSessionResult,
  CloseTableTabResult,
  CreateManualTabResult,
  CreateTestOrderResult,
  MarkOrderSeenResult,
  MergeTableTabsResult,
  OrderStatus,
  RenameTableTabResult,
  ResolveMissingItemReportResult,
  ResolveServiceCallResult,
  SetOrderingPausedResult,
  SetTableOrderingBlockedResult,
  StaffCancelOrderResult,
  StaffPlaceOrderResult,
  StaffUpdateOrderItemsResult,
  UndoDeliveryResult,
} from "./contratos";

/**
 * Textos do painel do balcão: um lugar só, sem dependência de Next nem de banco, para testar.
 * Tom da seção 10 da preparação: frase curta, verbo no começo, "atendente", sem termo técnico.
 * Aqui estão (1) a mensagem de cada código de recusa das 12 funções do balcão e (2) a mensagem de
 * sucesso de cada ação. Os textos fixos da tela (faixa de conexão, som) ficam em TEXTOS_BALCAO,
 * transcritos da seção 10.
 */

/** Textos fixos da seção 10 ("Balcão") e das faixas de estado. */
export const TEXTOS_BALCAO = {
  iniciarTurno: "Iniciar turno",
  /** Opção discreta da S0: abre as telas sem iniciar o turno (nenhum batimento, som nem tela acesa). */
  soEditarCardapio: "Só editar o cardápio (sem receber pedidos)",
  soEditarCardapioAjuda:
    "Este computador não vai tocar som nem liberar o cardápio para os clientes.",
  /** Faixa do modo edição (a casca do balcão). */
  faixaModoEdicao: "Modo edição: este computador não está recebendo pedidos",
  /** Pedidos, Mesas e Histórico no modo edição. */
  soParaTurno: "Pedidos, mesas e histórico aparecem quando o turno está iniciado.",
  confereSom: "Ouviu o som?",
  confereSomSim: "Sim, ouvi",
  confereSomNao: "Não ouvi",
  filaVazia: "Nenhum pedido esperando.",
  comecarPreparo: "Começar preparo",
  marcarEntregue: "Marcar como entregue",
  recusarPedido: "Recusar pedido",
  motivoBebidaAcabou: "Bebida acabou",
  motivoMesaVazia: "Mesa vazia ou engano",
  motivoOutro: "Outro",
  semConexao: "SEM CONEXÃO. Os pedidos novos não estão chegando. Confira a internet.",
  reconectado: "Reconectado. Pedidos atualizados.",
  conectado: "Conectado",
  reconectando: "Reconectando...",
  somBloqueado: "O som está desligado neste navegador. Clique aqui para ligar.",
  somLigado: "Som ligado",
  somSilenciado: "Som em silêncio",
  semWakeLock:
    "Este navegador não consegue manter a tela acesa. Desative o descanso de tela do computador.",
  planta: "Aqui terá a planta 2D do salão",
} as const;

export const MENSAGENS_BALCAO = {
  /** Qualquer falha que não é recusa de negócio: rede, banco, resposta fora do contrato. */
  falhaInterna: "Não conseguimos concluir agora. Confira a conexão e tente de novo.",
  /** Dados da ação que não passam na validação (tela e servidor fora de sintonia). */
  entradaInvalida: "Não conseguimos concluir. Atualize a tela e tente de novo.",
  semPermissao: "Sua sessão não tem acesso ao balcão. Entre de novo.",
  naoEncontrado: "Não encontramos isto. A tela vai se atualizar.",
  parametrosAusentes: "Não conseguimos concluir. Atualize a tela e tente de novo.",
  pedidoJaEntregue: "Este pedido já foi entregue.",
  pedidoJaCancelado: "Este pedido já foi cancelado.",
  pedidoNaoCancelavelEntregue: "Este pedido já foi entregue e não dá mais para recusar.",
  prazoDesfazer: "Passaram mais de 5 minutos da entrega. Não dá mais para desfazer.",
  motivoInvalido: "Escolha um motivo para recusar o pedido.",
  motivoLongo: "Escreva o motivo em até 80 caracteres.",
  minutosInvalidos: "Escolha pausar por 10, 20 ou 30 minutos.",
  semBebidas: "Não há bebida disponível no cardápio para o pedido de teste.",
  mesaNaoEncontrada: "Não encontramos esta mesa.",
  mesaInativa: "Esta mesa está desativada.",
  fichaInvalida: "Esta ficha já foi fechada ou não existe mais. Atualize a tela.",
  apelidoLongo: "O nome da ficha aceita até 24 caracteres.",
  fichaFechada: "Esta ficha já foi fechada. Atualize a tela.",
  mesmaFicha: "Escolha duas fichas diferentes para juntar.",
  comandasDiferentes: "Só dá para juntar fichas da mesma comanda.",
  comandaFechada: "Esta comanda já foi fechada. Atualize a tela.",
  motivoObrigatorio: "Escreva o motivo do ajuste.",
  itensInvalidos: "Confira as quantidades dos itens e tente de novo.",
  foraDoPrazo: "Este pedido é de uma comanda fechada de outro dia e não pode mais ser alterado.",
  itemInvalido: "Um dos itens do pedido mudou. Atualize a tela e tente de novo.",
  pedidoNaoEditavel: "Pedidos de teste não podem ser alterados.",
  pedidoVazio: "O pedido está vazio. Escolha uma bebida.",
  muitasBebidas: "O pedido aceita até 15 bebidas diferentes. Lance em dois pedidos.",
  quantidadeInvalida: "Cada bebida aceita de 1 a 20 unidades.",
  observacaoLonga: "A observação aceita até 140 caracteres.",
  bebidaInexistente: "Uma das bebidas saiu do cardápio. Atualize a tela e confira o pedido.",
  pedidoNaoLancado: "Não conseguimos lançar o pedido. Atualize a tela e tente de novo.",
} as const;

// ---------------------------------------------------------------------------------------
// Recusas -> mensagem
// ---------------------------------------------------------------------------------------
type Falha<T> = Extract<T, { ok: false }>;

/** Toda recusa de negócio devolvida pelas funções do balcão (sucesso fora). */
export type RecusaBalcao =
  | Falha<AdvanceOrderResult>
  | Falha<MarkOrderSeenResult>
  | Falha<StaffCancelOrderResult>
  | Falha<UndoDeliveryResult>
  | Falha<ResolveServiceCallResult>
  | Falha<CloseTableSessionResult>
  | Falha<SetTableOrderingBlockedResult>
  | Falha<SetOrderingPausedResult>
  | Falha<StaffPlaceOrderResult>
  | Falha<CreateTestOrderResult>
  | Falha<CloseTableTabResult>
  | Falha<RenameTableTabResult>
  | Falha<MergeTableTabsResult>
  | Falha<CreateManualTabResult>
  | Falha<ResolveMissingItemReportResult>
  | Falha<StaffUpdateOrderItemsResult>;

export function pedidosAbertosTexto(abertos: number): string {
  return abertos === 1 ? "Há 1 pedido em aberto." : `Há ${abertos} pedidos em aberto.`;
}

/** Pergunta da confirmação de "Fechar mesa" quando há pedido pending ou preparing. */
export function confirmacaoFecharMesa(abertos: number): string {
  return `${pedidosAbertosTexto(abertos)} Fechar a mesa assim mesmo?`;
}

/** Pergunta da confirmação de "Fechar ficha" quando há pedido pending ou preparing. */
export function confirmacaoFecharFicha(abertos: number): string {
  return `${pedidosAbertosTexto(abertos)} Fechar a ficha assim mesmo?`;
}

function estadoDoPedido(status: OrderStatus): string {
  switch (status) {
    case "delivered":
      return MENSAGENS_BALCAO.pedidoJaEntregue;
    case "cancelled":
      return MENSAGENS_BALCAO.pedidoJaCancelado;
    default:
      return MENSAGENS_BALCAO.falhaInterna;
  }
}

/** Mensagem pronta para a tela, para cada código de recusa. */
export function mensagemDaRecusa(recusa: RecusaBalcao): string {
  switch (recusa.code) {
    case "sem_permissao":
      return MENSAGENS_BALCAO.semPermissao;
    case "nao_encontrado":
      return MENSAGENS_BALCAO.naoEncontrado;
    case "parametros_ausentes":
      return MENSAGENS_BALCAO.parametrosAusentes;
    case "estado_invalido":
      return estadoDoPedido(recusa.status);
    case "nao_cancelavel":
      return recusa.status === "cancelled"
        ? MENSAGENS_BALCAO.pedidoJaCancelado
        : MENSAGENS_BALCAO.pedidoNaoCancelavelEntregue;
    case "prazo_expirado":
      return MENSAGENS_BALCAO.prazoDesfazer;
    case "motivo_invalido":
      return MENSAGENS_BALCAO.motivoInvalido;
    case "texto_longo":
    case "motivo_longo":
      return MENSAGENS_BALCAO.motivoLongo;
    case "pedidos_abertos":
      return confirmacaoFecharMesa(recusa.open_orders);
    case "minutos_invalidos":
      return MENSAGENS_BALCAO.minutosInvalidos;
    case "sem_bebidas":
      return MENSAGENS_BALCAO.semBebidas;
    case "mesa_invalida":
      return recusa.reason === "inativa"
        ? MENSAGENS_BALCAO.mesaInativa
        : MENSAGENS_BALCAO.mesaNaoEncontrada;
    case "ficha_invalida":
      return MENSAGENS_BALCAO.fichaInvalida;
    case "apelido_longo":
      return MENSAGENS_BALCAO.apelidoLongo;
    case "ficha_fechada":
      return MENSAGENS_BALCAO.fichaFechada;
    case "mesma_ficha":
      return MENSAGENS_BALCAO.mesmaFicha;
    case "comandas_diferentes":
      return MENSAGENS_BALCAO.comandasDiferentes;
    case "comanda_fechada":
      return MENSAGENS_BALCAO.comandaFechada;
    case "motivo_obrigatorio":
      return MENSAGENS_BALCAO.motivoObrigatorio;
    case "itens_invalidos":
      return MENSAGENS_BALCAO.itensInvalidos;
    case "fora_do_prazo":
      return MENSAGENS_BALCAO.foraDoPrazo;
    case "item_invalido":
      return MENSAGENS_BALCAO.itemInvalido;
    case "esgotado":
      return soldOutMessage(recusa.items.map((i) => i.name));
    case "pedido_invalido":
      return "reason" in recusa && recusa.reason
        ? mensagemPedidoInvalido(recusa.reason)
        : MENSAGENS_BALCAO.pedidoNaoEditavel;
  }
}

function mensagemPedidoInvalido(
  reason: Extract<StaffPlaceOrderResult, { code: "pedido_invalido" }>["reason"],
): string {
  switch (reason) {
    case "lista_vazia":
      return MENSAGENS_BALCAO.pedidoVazio;
    case "muitas_bebidas":
      return MENSAGENS_BALCAO.muitasBebidas;
    case "quantidade_invalida":
      return MENSAGENS_BALCAO.quantidadeInvalida;
    case "observacao_longa":
      return MENSAGENS_BALCAO.observacaoLonga;
    case "bebida_inexistente":
      return MENSAGENS_BALCAO.bebidaInexistente;
    default:
      // chave_reutilizada, itens_formato, bebida_invalida, itens_repetidos, total_alto,
      // parametros_ausentes: a tela montou algo que o banco não aceita; atualizar resolve.
      return MENSAGENS_BALCAO.pedidoNaoLancado;
  }
}

/**
 * A recusa indica que a tela estava desatualizada (outro painel mexeu, linha sumiu, o estado já
 * mudou)? Então a ação pede uma rebusca do retrato do painel.
 */
export function recusaPedeRebusca(recusa: RecusaBalcao): boolean {
  switch (recusa.code) {
    case "nao_encontrado":
    case "estado_invalido":
    case "nao_cancelavel":
    case "prazo_expirado":
    case "pedidos_abertos":
    case "esgotado":
    case "mesa_invalida":
    case "ficha_invalida":
    case "ficha_fechada":
    case "comanda_fechada":
    case "comandas_diferentes":
    case "mesma_ficha":
    case "item_invalido":
    case "fora_do_prazo":
      return true;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------------------
// Sucessos -> mensagem
// ---------------------------------------------------------------------------------------
const STATUS_TEXTO: Record<OrderStatus, string> = {
  pending: "Pedido novo.",
  preparing: "Pedido em preparo.",
  delivered: "Pedido entregue.",
  cancelled: "Pedido recusado.",
};

export const MENSAGENS_SUCESSO = {
  avancou: (status: OrderStatus) => STATUS_TEXTO[status],
  avancouOutroPainel: "Outro painel já atualizou este pedido.",
  recusou: "Pedido recusado.",
  recusouOutroPainel: "Este pedido já tinha sido recusado.",
  desfezEntrega: "Entrega desfeita. O pedido voltou para o preparo.",
  desfezEntregaOutroPainel: "Este pedido já estava em preparo.",
  chamadoAtendido: "Chamado atendido.",
  chamadoAtendidoOutroPainel: "Outro painel já atendeu este chamado.",
  mesaFechada: (mesa: number, forcado: boolean, abertos: number) =>
    forcado
      ? `Mesa ${mesa} fechada com ${abertos === 1 ? "1 pedido" : `${abertos} pedidos`} em aberto.`
      : `Mesa ${mesa} fechada.`,
  mesaJaFechada: "A mesa já estava fechada.",
  mesaBloqueada: (mesa: number, bloqueada: boolean) =>
    bloqueada
      ? `Pedidos pelo celular bloqueados na Mesa ${mesa}.`
      : `Pedidos pelo celular liberados na Mesa ${mesa}.`,
  pausou: (minutos: number) => `Pedidos pelo celular pausados por ${minutos} minutos.`,
  retomou: "Pedidos pelo celular liberados.",
  lancou: (numero: number, mesa: number) => `Pedido ${numero} lançado para a Mesa ${mesa}.`,
  lancouRepetido: (numero: number, mesa: number) =>
    `O pedido ${numero} da Mesa ${mesa} já tinha sido lançado.`,
  testeCriado: "Pedido de teste criado. Ouviu o som?",
  fichaFechada: (ficha: number, forcado: boolean, abertos: number) =>
    forcado
      ? `Ficha ${ficha} fechada com ${abertos === 1 ? "1 pedido" : `${abertos} pedidos`} em aberto.`
      : `Ficha ${ficha} fechada.`,
  fichaJaFechada: "A ficha já estava fechada.",
  fichaRenomeada: (ficha: number, apelido: string | null) =>
    apelido ? `Ficha ${ficha} chamada de "${apelido}".` : `Nome da Ficha ${ficha} removido.`,
  fichasJuntadas: (origem: number, destino: number, pedidosMovidos: number) =>
    pedidosMovidos === 0
      ? `Ficha ${origem} juntada na Ficha ${destino}.`
      : `Ficha ${origem} juntada na Ficha ${destino} (${pedidosMovidos === 1 ? "1 pedido movido" : `${pedidosMovidos} pedidos movidos`}).`,
  fichaCriada: (ficha: number, mesa: number, apelido: string | null) =>
    apelido
      ? `Ficha ${ficha} (${apelido}) aberta na Mesa ${mesa}.`
      : `Ficha ${ficha} aberta na Mesa ${mesa}.`,
  faltaResolvida: "Aviso de falta resolvido.",
  faltaJaResolvida: "Outro painel já resolveu este aviso.",
  pedidoEditado: "Itens do pedido atualizados.",
  pedidoCanceladoNaEdicao: "Pedido cancelado porque todos os itens foram removidos.",
} as const;
