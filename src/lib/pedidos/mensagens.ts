import type {
  CancelOrderResult,
  OrderingState,
  OrderStatus,
  PlaceOrderResult,
  ReportMissingItemsResult,
  ServiceCallResult,
  SetClientTabLabelResult,
  TableClientHistoryResult,
  TableLookupResult,
} from "./contratos";

/**
 * Textos para o cliente e o código HTTP de cada recusa. Tudo num lugar só, sem dependência de
 * Next nem de banco, para testar. Tom da seção 10 da preparação: frase curta, "você", sem termo
 * técnico. Os textos vêm das seções 5 (C3, C4, C5, C6) e 10.
 */

export const MESSAGES = {
  mesaInvalida: "Não reconhecemos este código. Chame um atendente, por favor.",
  /** Pausa, painel fora do ar, restaurante desligado e mesa bloqueada: mesmo texto (C6). */
  pedirComAtendente: "No momento, peça direto com o atendente.",
  fechadoSemHorario: "Pedidos pelo celular estão fechados agora. Peça direto com o atendente.",
  muitosPedidosAparelho:
    "Você já tem pedidos esperando. Aguarde a chegada deles ou chame um atendente.",
  muitosPedidosMesa:
    "Esta mesa fez muitos pedidos em pouco tempo. Se precisar de algo, chame um atendente.",
  /** C3 "Falha ao enviar" e erro interno. */
  falhaAoEnviar:
    'Não conseguimos enviar. Toque em "Tentar de novo". Se preferir, chame um atendente.',
  falhaAoConsultar: "Não conseguimos atualizar agora. Tente de novo em instantes.",
  pedidoVazio: "Seu pedido está vazio. Escolha uma bebida para continuar.",
  muitasBebidas: "O pedido aceita até 15 bebidas diferentes. Envie em dois pedidos.",
  quantidadeInvalida: "Cada bebida aceita de 1 a 20 unidades.",
  observacaoLonga: "A observação aceita até 140 caracteres.",
  bebidaInexistente: "Uma das bebidas saiu do cardápio. Atualize a página e confira seu pedido.",
  pedidoNaoEncontrado: "Não encontramos este pedido.",
  naoCancelavelPreparando:
    "O pedido já está sendo preparado e não dá mais para cancelar. Se precisar, chame um atendente.",
  naoCancelavelEntregue: "Este pedido já foi entregue.",
  naoCancelavelCancelado: "Este pedido já foi cancelado.",
  requisicaoInvalida: 'Não conseguimos enviar. Toque em "Tentar de novo".',
  origemInvalida: "Não foi possível concluir. Abra o cardápio pelo QR code da mesa.",
  corpoGrande: "Pedido grande demais. Tire algumas bebidas ou encurte a observação.",
  tipoInvalido: "Não conseguimos enviar. Toque em Tentar de novo.",
  /** C6 "Cardápio vazio" (também quando o cardápio não vem do banco). */
  cardapioVazio: "O cardápio está sendo atualizado. Chame um atendente.",
  falhaAoCarregar: "Não conseguimos carregar o cardápio. Chame um atendente, por favor.",
  /** Só o navegador sabe (fetch falhou): C6 "Celular sem internet". O pedido montado fica guardado. */
  semInternet: "Sem internet. Confira o Wi-Fi ou os dados do celular.",
  /** Envio sem resposta a tempo. Tentar de novo é seguro: a mesma chave não duplica o pedido. */
  conexaoLenta: 'A conexão está lenta. Toque em "Tentar de novo".',
  /** Esgotado detectado no cardápio, antes de enviar. */
  tirarEsgotadas: "Tire do pedido as bebidas esgotadas para continuar.",
  bebidaSaiu: "Uma bebida saiu do cardápio e foi tirada do seu pedido.",
  bebidasSairam: "Algumas bebidas saíram do cardápio e foram tiradas do seu pedido.",
  cancelamentoDesativado: "Para cancelar ou alterar um pedido já enviado, fale com o atendente.",
  comandaFechada: "Esta comanda já foi fechada. Fale com o atendente.",
  pedidoCancelado: "Este pedido já foi cancelado.",
  fichaFechada: "Esta ficha já foi fechada. Peça ajuda ao atendente.",
  fichaNaoEncontrada: "Envie um pedido primeiro para colocar nome na sua ficha.",
  muitosAvisos: "Já recebemos vários avisos desta mesa agora. Um atendente está conferindo.",
  notaLonga: "A observação pode ter até 100 caracteres.",
  apelidoLongo: "O nome na ficha pode ter até 24 caracteres.",
  faltaEnviada: "Pronto! Avisamos o balcão sobre o que faltou.",
  faltaJaAvisada: "O balcão já foi avisado sobre essas bebidas.",
} as const;

/** "Pronto! Um atendente já vem até a Mesa 12." (C5) */
export function serviceCallDoneMessage(
  kind: "waiter" | "bill",
  tableNumber: number,
  alreadyOpen: boolean,
): string {
  if (alreadyOpen) {
    return kind === "bill"
      ? `A conta da Mesa ${tableNumber} já foi pedida. Um atendente está a caminho.`
      : `Um atendente já está a caminho da Mesa ${tableNumber}.`;
  }
  return kind === "bill"
    ? `Pronto! Levamos a conta até a Mesa ${tableNumber}.`
    : `Pronto! Um atendente já vem até a Mesa ${tableNumber}.`;
}

// ---------------------------------------------------------------------------------------
// Horário: "abrem às 18h"
// ---------------------------------------------------------------------------------------
const WEEKDAYS = [
  { name: "domingo", prep: "no" },
  { name: "segunda", prep: "na" },
  { name: "terça", prep: "na" },
  { name: "quarta", prep: "na" },
  { name: "quinta", prep: "na" },
  { name: "sexta", prep: "na" },
  { name: "sábado", prep: "no" },
] as const;

type LocalParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
};

function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    weekday,
  };
}

const dayNumber = (p: LocalParts) => Date.UTC(p.year, p.month - 1, p.day) / 86_400_000;

/**
 * "às 18h", "às 18h30", "amanhã às 18h" ou "na sexta às 12h": a hora de abertura no fuso do
 * restaurante, com o dia só quando não é hoje. Fuso inválido cai em America/Sao_Paulo.
 */
export function describeOpeningTime(
  nextOpenAt: string,
  timeZone: string | undefined,
  now: Date,
): string | null {
  const target = new Date(nextOpenAt);
  if (Number.isNaN(target.getTime())) return null;

  let zone = timeZone ?? "America/Sao_Paulo";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "America/Sao_Paulo";
  }

  const at = localParts(target, zone);
  const today = localParts(now, zone);
  const time = at.minute === 0 ? `${at.hour}h` : `${at.hour}h${String(at.minute).padStart(2, "0")}`;
  const diff = dayNumber(at) - dayNumber(today);

  if (diff <= 0) return `às ${time}`;
  if (diff === 1) return `amanhã às ${time}`;
  const weekday = WEEKDAYS[at.weekday];
  return `${weekday.prep} ${weekday.name} às ${time}`;
}

type ClosedOrdering = Extract<OrderingState, { accepting: false }>;

/** Texto da faixa quando o restaurante não aceita pedidos pelo celular (C6). */
export function orderingMessage(state: ClosedOrdering, now: Date): string {
  if (state.reason === "fora_do_horario") {
    const when = state.next_open_at
      ? describeOpeningTime(state.next_open_at, state.timezone, now)
      : null;
    return when ? `Pedidos pelo celular abrem ${when}` : MESSAGES.fechadoSemHorario;
  }
  return MESSAGES.pedirComAtendente;
}

// ---------------------------------------------------------------------------------------
// Esgotado
// ---------------------------------------------------------------------------------------
/**
 * "Heineken long neck acabou de esgotar. Tire do pedido para continuar." Sem artigo de propósito
 * ("a" Heineken, "o" Chope): o nome da bebida vem do cadastro e não dá para acertar o gênero.
 */
export function soldOutMessage(names: string[]): string {
  if (names.length === 1) return `${names[0]} acabou de esgotar. Tire do pedido para continuar.`;
  const list = `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
  return `Acabaram de esgotar: ${list}. Tire do pedido para continuar.`;
}

// ---------------------------------------------------------------------------------------
// Recusa -> HTTP
// ---------------------------------------------------------------------------------------
export type ApiError = {
  code: string;
  reason?: string;
  message: string;
  items?: { product_id: string; name: string }[];
  paused_until?: string;
  next_open_at?: string | null;
};

export type ApiFailure = { status: number; body: ApiError };

export type Refusal =
  | Extract<PlaceOrderResult, { ok: false }>
  | Extract<CancelOrderResult, { ok: false }>
  | Extract<ServiceCallResult, { ok: false }>
  | Extract<TableLookupResult, { ok: false }>
  | Extract<TableClientHistoryResult, { ok: false }>
  | { ok: false; code: "nao_encontrado" };

export type MissingReportRefusal = Extract<ReportMissingItemsResult, { ok: false }>;
export type TabLabelRefusal = Extract<SetClientTabLabelResult, { ok: false }>;

/**
 * Tabela de códigos HTTP (também no README):
 *
 *   mesa_invalida (nao_encontrada, inativa)  404
 *   mesa_invalida (bloqueada)                403
 *   pedidos_fechados                         409
 *   muitos_pedidos                           429
 *   esgotado                                 409
 *   nao_cancelavel                           409
 *   pedido_invalido                          422
 *   nao_encontrado (pedido)                  404
 *
 * pedidos_fechados é 409 (e não 423/503): o pedido é válido, mas o estado atual do restaurante o
 * impede, e 503 faria navegadores, CDN e monitoramento tratarem o site como fora do ar.
 */
export function refusalToFailure(refusal: Refusal, now: Date = new Date()): ApiFailure {
  switch (refusal.code) {
    case "mesa_invalida":
      if (refusal.reason === "bloqueada") {
        return {
          status: 403,
          body: { code: refusal.code, reason: refusal.reason, message: MESSAGES.pedirComAtendente },
        };
      }
      return {
        status: 404,
        body: { code: refusal.code, reason: refusal.reason, message: MESSAGES.mesaInvalida },
      };

    case "pedidos_fechados": {
      const message = orderingMessage(
        {
          accepting: false,
          reason: refusal.reason,
          next_open_at: refusal.next_open_at,
          timezone: refusal.timezone,
        },
        now,
      );
      return {
        status: 409,
        body: {
          code: refusal.code,
          reason: refusal.reason,
          message,
          ...(refusal.paused_until ? { paused_until: refusal.paused_until } : {}),
          ...(refusal.next_open_at !== undefined ? { next_open_at: refusal.next_open_at } : {}),
        },
      };
    }

    case "muitos_pedidos":
      return {
        status: 429,
        body: {
          code: refusal.code,
          reason: refusal.reason,
          message:
            refusal.reason === "aparelho"
              ? MESSAGES.muitosPedidosAparelho
              : MESSAGES.muitosPedidosMesa,
        },
      };

    case "esgotado":
      return {
        status: 409,
        body: {
          code: refusal.code,
          message: soldOutMessage(refusal.items.map((i) => i.name)),
          items: refusal.items.map(({ product_id, name }) => ({ product_id, name })),
        },
      };

    case "pedido_invalido":
      return {
        status: 422,
        body: {
          code: refusal.code,
          reason: refusal.reason,
          message: invalidOrderMessage(refusal.reason),
        },
      };

    case "nao_cancelavel":
      return {
        status: 409,
        body: {
          code: refusal.code,
          reason: refusal.status,
          message: notCancellableMessage(refusal.status),
        },
      };

    case "nao_encontrado":
      return { status: 404, body: { code: refusal.code, message: MESSAGES.pedidoNaoEncontrado } };
  }
}

function invalidOrderMessage(
  reason: Extract<PlaceOrderResult, { code: "pedido_invalido" }>["reason"],
): string {
  switch (reason) {
    case "lista_vazia":
      return MESSAGES.pedidoVazio;
    case "muitas_bebidas":
      return MESSAGES.muitasBebidas;
    case "quantidade_invalida":
      return MESSAGES.quantidadeInvalida;
    case "observacao_longa":
      return MESSAGES.observacaoLonga;
    case "bebida_inexistente":
      return MESSAGES.bebidaInexistente;
    default:
      // chave_reutilizada, itens_formato, bebida_invalida, itens_repetidos, total_alto,
      // parametros_ausentes: erro de quem chama; o cliente só precisa tentar de novo.
      return MESSAGES.falhaAoEnviar;
  }
}

function notCancellableMessage(status: OrderStatus): string {
  switch (status) {
    case "delivered":
      return MESSAGES.naoCancelavelEntregue;
    case "cancelled":
      return MESSAGES.naoCancelavelCancelado;
    default:
      return MESSAGES.naoCancelavelPreparando;
  }
}

/** Recusa de reporte de item faltante/errado -> HTTP + mensagem. */
export function missingReportRefusalToFailure(refusal: MissingReportRefusal): ApiFailure {
  switch (refusal.code) {
    case "mesa_invalida":
      return {
        status: 404,
        body: { code: refusal.code, reason: refusal.reason, message: MESSAGES.mesaInvalida },
      };
    case "nao_encontrado":
      return { status: 404, body: { code: refusal.code, message: MESSAGES.pedidoNaoEncontrado } };
    case "comanda_fechada":
      return { status: 409, body: { code: refusal.code, message: MESSAGES.comandaFechada } };
    case "pedido_cancelado":
      return { status: 409, body: { code: refusal.code, message: MESSAGES.pedidoCancelado } };
    case "ficha_fechada":
      return { status: 409, body: { code: refusal.code, message: MESSAGES.fichaFechada } };
    case "muitos_avisos":
      return { status: 429, body: { code: refusal.code, message: MESSAGES.muitosAvisos } };
    case "nota_longa":
      return { status: 400, body: { code: refusal.code, message: MESSAGES.notaLonga } };
    case "itens_invalidos":
      return {
        status: 400,
        body: { code: refusal.code, reason: refusal.reason, message: MESSAGES.requisicaoInvalida },
      };
    case "parametros_ausentes":
      return { status: 400, body: { code: refusal.code, message: MESSAGES.requisicaoInvalida } };
  }
}

/** Recusa ao definir apelido da ficha pelo celular -> HTTP + mensagem. */
export function tabLabelRefusalToFailure(refusal: TabLabelRefusal): ApiFailure {
  switch (refusal.code) {
    case "mesa_invalida":
      return {
        status: 404,
        body: { code: refusal.code, reason: refusal.reason, message: MESSAGES.mesaInvalida },
      };
    case "ficha_nao_encontrada":
      return { status: 404, body: { code: refusal.code, message: MESSAGES.fichaNaoEncontrada } };
    case "apelido_longo":
      return { status: 400, body: { code: refusal.code, message: MESSAGES.apelidoLongo } };
    case "pedido_invalido":
      return {
        status: 400,
        body: { code: refusal.code, reason: refusal.reason, message: MESSAGES.requisicaoInvalida },
      };
  }
}

/** Falhas que não vêm do banco (entrada, origem, erro interno). */
export const FAILURES = {
  internalSend: (): ApiFailure => ({
    status: 500,
    body: { code: "erro_interno", message: MESSAGES.falhaAoEnviar },
  }),
  internalRead: (): ApiFailure => ({
    status: 500,
    body: { code: "erro_interno", message: MESSAGES.falhaAoConsultar },
  }),
  invalidRequest: (): ApiFailure => ({
    status: 400,
    body: { code: "requisicao_invalida", message: MESSAGES.requisicaoInvalida },
  }),
  invalidOrigin: (): ApiFailure => ({
    status: 403,
    body: { code: "origem_invalida", message: MESSAGES.origemInvalida },
  }),
  cancelDisabled: (): ApiFailure => ({
    status: 410,
    body: { code: "cancelamento_desativado", message: MESSAGES.cancelamentoDesativado },
  }),
  bodyTooLarge: (): ApiFailure => ({
    status: 413,
    body: { code: "corpo_grande", message: MESSAGES.corpoGrande },
  }),
  unsupportedType: (): ApiFailure => ({
    status: 415,
    body: { code: "tipo_invalido", message: MESSAGES.tipoInvalido },
  }),
};
