import { z } from "zod";
import {
  CANCEL_NOTE_MAX,
  CANCEL_REASONS,
  orderStatusSchema,
  type CloseTableSessionResult,
  type CloseTableTabResult,
} from "./contratos";
import {
  confirmacaoFecharFicha,
  MENSAGENS_BALCAO,
  MENSAGENS_SUCESSO,
  mensagemDaRecusa,
  recusaPedeRebusca,
  type RecusaBalcao,
} from "./mensagens";
import type { BalcaoService } from "./servico";

/**
 * Lógica das ações do painel, SEM Next: cada função recebe o serviço (ou o cliente do usuário) já
 * montado e devolve um `ResultadoAcao` tipado com a mensagem pronta para a tela. As Server Actions
 * de verdade (src/app/(painel)/balcao/actions.ts) só fazem: exigir funcionário (`requireStaff`),
 * validar a entrada com os schemas daqui, montar o cliente do usuário e chamar uma destas funções.
 * ("Esgotado" / "Disponível" não está aqui: a folha Esgotados usa a função oficial da gestão,
 * src/lib/gestao/acoes.ts, com auditoria, cardápio do cliente atualizado e aviso aos outros painéis.)
 *
 * Por que separado: dá para testar toda a tradução recusa -> mensagem, "outro painel já mudou" e
 * falha interna sem subir o Next.
 */

// ---------------------------------------------------------------------------------------
// Entrada das ações (validada com Zod no servidor: a tela nunca é confiável)
// ---------------------------------------------------------------------------------------
const uuid = z.guid();

export const entradaAvancar = z.object({
  publicId: uuid,
  /** O estado que a tela mostrava: evita avançar duas vezes com dois cliques. */
  statusEsperado: orderStatusSchema.nullable().optional(),
});
export const entradaPedido = z.object({ publicId: uuid });
export const entradaRecusar = z.object({
  publicId: uuid,
  motivo: z.enum(CANCEL_REASONS),
  nota: z.string().max(CANCEL_NOTE_MAX).nullable().optional(),
});
export const entradaChamado = z.object({ callId: uuid });
export const entradaFecharMesa = z.object({
  tableId: uuid,
  /** true só depois de o funcionário confirmar "Fechar a mesa assim mesmo?". */
  forcar: z.boolean().optional(),
});
export const entradaBloquearMesa = z.object({ tableId: uuid, bloqueada: z.boolean() });
export const entradaPausar = z.object({
  /** 0 = retomar. O banco só aceita 0, 10, 20 e 30. */
  minutos: z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)]),
});
export const entradaLancarPedido = z.object({
  tableId: uuid,
  itens: z
    .array(z.object({ product_id: uuid, quantity: z.number().int() }))
    .min(1)
    .max(50),
  nota: z.string().max(400).nullable().optional(),
  /** Uma por pedido na tela; repetir o envio com a mesma chave não duplica. */
  chaveDeEnvio: uuid,
  tabId: uuid.nullable().optional(),
});
export const entradaFecharFicha = z.object({
  tabId: uuid,
  /** true só depois de o funcionário confirmar "Fechar a ficha assim mesmo?". */
  forcar: z.boolean().optional(),
});
export const entradaRenomearFicha = z.object({
  tabId: uuid,
  apelido: z.string().max(40).nullable(),
});
export const entradaJuntarFichas = z.object({
  origemId: uuid,
  destinoId: uuid,
});
export const entradaCriarFichaManual = z.object({
  tableId: uuid,
  apelido: z.string().max(40).nullable().optional(),
});
export const entradaResolverFalta = z.object({
  reportId: uuid,
});
export const entradaEditarItensDoPedido = z.object({
  publicId: uuid,
  itens: z
    .array(z.object({ order_item_id: uuid, quantity: z.number().int().min(0).max(20) }))
    .min(1)
    .max(50),
  motivo: z.string().trim().min(1).max(80),
});

// ---------------------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------------------
export type AcaoOk<D = undefined> = {
  ok: true;
  /** Texto pronto para o aviso na tela; nulo quando não há o que dizer (ex.: "visto"). */
  mensagem: string | null;
  /** false: outro painel já tinha feito a mesma coisa (nada mudou agora). */
  mudou: boolean;
  dados: D;
};

export type AcaoFalha = {
  ok: false;
  /** Código da recusa do banco ou de uma falha do painel (erro_interno, entrada_invalida). */
  codigo: string;
  mensagem: string;
  /** A tela estava desatualizada: vale refazer a leitura do painel. */
  rebuscar: boolean;
  /** Fechar mesa ou ficha com pedido aberto: a tela deve perguntar e repetir com `forcar`. */
  precisaConfirmar?: { tipo: "fechar_mesa" | "fechar_ficha"; pedidosAbertos: number };
  /** A sessão acabou: a tela deve ir para /entrar. */
  sessaoEncerrada?: boolean;
};

export type ResultadoAcao<D = undefined> = AcaoOk<D> | AcaoFalha;

export function falhaInterna(): AcaoFalha {
  return {
    ok: false,
    codigo: "erro_interno",
    mensagem: MENSAGENS_BALCAO.falhaInterna,
    rebuscar: false,
  };
}

export function falhaDeEntrada(): AcaoFalha {
  return {
    ok: false,
    codigo: "entrada_invalida",
    mensagem: MENSAGENS_BALCAO.entradaInvalida,
    rebuscar: true,
  };
}

function falhaDeRecusa(
  recusa: RecusaBalcao,
  contextoFechar: "fechar_mesa" | "fechar_ficha" = "fechar_mesa",
): AcaoFalha {
  const mensagem =
    recusa.code === "pedidos_abertos" && contextoFechar === "fechar_ficha"
      ? confirmacaoFecharFicha(recusa.open_orders)
      : mensagemDaRecusa(recusa);
  const falha: AcaoFalha = {
    ok: false,
    codigo: recusa.code,
    mensagem,
    rebuscar: recusaPedeRebusca(recusa),
  };
  if (recusa.code === "sem_permissao") falha.sessaoEncerrada = true;
  if (recusa.code === "pedidos_abertos") {
    falha.precisaConfirmar = { tipo: contextoFechar, pedidosAbertos: recusa.open_orders };
  }
  return falha;
}

const ok = <D = undefined>(mensagem: string | null, mudou: boolean, dados?: D): AcaoOk<D> => ({
  ok: true,
  mensagem,
  mudou,
  dados: dados as D,
});

/** Qualquer coisa que a função lance (erro interno do serviço, rede) vira a mensagem genérica. */
async function protegido<D>(fn: () => Promise<ResultadoAcao<D>>): Promise<ResultadoAcao<D>> {
  try {
    return await fn();
  } catch {
    // O detalhe já foi para o log do servidor (servico.ts); a tela só recebe o texto geral.
    return falhaInterna();
  }
}

// ---------------------------------------------------------------------------------------
// As ações
// ---------------------------------------------------------------------------------------
type Entrada<S extends z.ZodType> = z.infer<S>;

export function avancarPedido(service: BalcaoService, entrada: Entrada<typeof entradaAvancar>) {
  return protegido<{ status: z.infer<typeof orderStatusSchema> }>(async () => {
    const r = await service.advanceOrder(entrada.publicId, entrada.statusEsperado ?? null);
    if (!r.ok) return falhaDeRecusa(r);
    if (!r.changed) {
      return ok(MENSAGENS_SUCESSO.avancouOutroPainel, false, { status: r.status });
    }
    return ok(MENSAGENS_SUCESSO.avancou(r.status), true, { status: r.status });
  });
}

export function marcarVisto(service: BalcaoService, entrada: Entrada<typeof entradaPedido>) {
  return protegido(async () => {
    const r = await service.markOrderSeen(entrada.publicId);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(null, r.changed);
  });
}

export function recusarPedido(service: BalcaoService, entrada: Entrada<typeof entradaRecusar>) {
  return protegido(async () => {
    const r = await service.staffCancelOrder(
      entrada.publicId,
      entrada.motivo,
      entrada.nota ?? null,
    );
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed ? MENSAGENS_SUCESSO.recusou : MENSAGENS_SUCESSO.recusouOutroPainel,
      r.changed,
    );
  });
}

export function desfazerEntrega(service: BalcaoService, entrada: Entrada<typeof entradaPedido>) {
  return protegido(async () => {
    const r = await service.undoDelivery(entrada.publicId);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed ? MENSAGENS_SUCESSO.desfezEntrega : MENSAGENS_SUCESSO.desfezEntregaOutroPainel,
      r.changed,
    );
  });
}

export function resolverChamado(service: BalcaoService, entrada: Entrada<typeof entradaChamado>) {
  return protegido(async () => {
    const r = await service.resolveServiceCall(entrada.callId);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed ? MENSAGENS_SUCESSO.chamadoAtendido : MENSAGENS_SUCESSO.chamadoAtendidoOutroPainel,
      r.changed,
    );
  });
}

type FechouMesa = Extract<CloseTableSessionResult, { ok: true; closed: true }>;

export function fecharMesa(service: BalcaoService, entrada: Entrada<typeof entradaFecharMesa>) {
  return protegido<{ mesa: number; totalCents: number; pedidos: number } | undefined>(async () => {
    const r = await service.closeTableSession(entrada.tableId, entrada.forcar ?? false);
    if (!r.ok) return falhaDeRecusa(r);
    if (!r.closed) return ok(MENSAGENS_SUCESSO.mesaJaFechada, false, undefined);
    const fechada: FechouMesa = r;
    return ok(
      MENSAGENS_SUCESSO.mesaFechada(fechada.table_number, fechada.forced, fechada.open_orders),
      true,
      {
        mesa: fechada.table_number,
        totalCents: fechada.total_cents,
        pedidos: fechada.orders_count,
      },
    );
  });
}

export function bloquearMesa(service: BalcaoService, entrada: Entrada<typeof entradaBloquearMesa>) {
  return protegido(async () => {
    const r = await service.setTableOrderingBlocked(entrada.tableId, entrada.bloqueada);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(MENSAGENS_SUCESSO.mesaBloqueada(r.table_number, r.ordering_blocked), true);
  });
}

export function pausarPedidos(service: BalcaoService, entrada: Entrada<typeof entradaPausar>) {
  return protegido<{ pausadoAte: string | null }>(async () => {
    const r = await service.setOrderingPaused(entrada.minutos);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      entrada.minutos === 0 ? MENSAGENS_SUCESSO.retomou : MENSAGENS_SUCESSO.pausou(entrada.minutos),
      true,
      { pausadoAte: r.paused_until },
    );
  });
}

export function lancarPedido(service: BalcaoService, entrada: Entrada<typeof entradaLancarPedido>) {
  return protegido<{ publicId: string; numero: number; mesa: number; totalCents: number }>(
    async () => {
      const r = await service.staffPlaceOrder({
        tableId: entrada.tableId,
        items: entrada.itens,
        note: entrada.nota ?? null,
        idempotencyKey: entrada.chaveDeEnvio,
        tabId: entrada.tabId ?? null,
      });
      if (!r.ok) return falhaDeRecusa(r);
      return ok(
        r.replayed
          ? MENSAGENS_SUCESSO.lancouRepetido(r.daily_number, r.table_number)
          : MENSAGENS_SUCESSO.lancou(r.daily_number, r.table_number),
        !r.replayed,
        {
          publicId: r.public_id,
          numero: r.daily_number,
          mesa: r.table_number,
          totalCents: r.total_cents,
        },
      );
    },
  );
}

export function criarPedidoDeTeste(service: BalcaoService) {
  return protegido<{ publicId: string; numero: number }>(async () => {
    const r = await service.createTestOrder();
    if (!r.ok) return falhaDeRecusa(r);
    return ok(MENSAGENS_SUCESSO.testeCriado, true, {
      publicId: r.public_id,
      numero: r.daily_number,
    });
  });
}

type FechouFicha = Extract<CloseTableTabResult, { ok: true; closed: true }>;

export function fecharFicha(service: BalcaoService, entrada: Entrada<typeof entradaFecharFicha>) {
  return protegido<
    { ficha: number; mesa: number; totalCents: number; pedidos: number } | undefined
  >(async () => {
    const r = await service.closeTableTab(entrada.tabId, entrada.forcar ?? false);
    if (!r.ok) return falhaDeRecusa(r, "fechar_ficha");
    if (!r.closed) return ok(MENSAGENS_SUCESSO.fichaJaFechada, false, undefined);
    const fechada: FechouFicha = r;
    return ok(
      MENSAGENS_SUCESSO.fichaFechada(fechada.tab_number, fechada.forced, fechada.open_orders),
      true,
      {
        ficha: fechada.tab_number,
        mesa: fechada.table_number,
        totalCents: fechada.total_cents,
        pedidos: fechada.orders_count,
      },
    );
  });
}

export function renomearFicha(
  service: BalcaoService,
  entrada: Entrada<typeof entradaRenomearFicha>,
) {
  return protegido<{ id: string; ficha: number; apelido: string | null }>(async () => {
    const r = await service.renameTableTab(entrada.tabId, entrada.apelido);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed ? MENSAGENS_SUCESSO.fichaRenomeada(r.tab_number, r.label) : null,
      r.changed,
      { id: r.id, ficha: r.tab_number, apelido: r.label },
    );
  });
}

export function juntarFichas(service: BalcaoService, entrada: Entrada<typeof entradaJuntarFichas>) {
  return protegido<{
    origemNumero: number;
    destinoId: string;
    destinoNumero: number;
    pedidosMovidos: number;
  }>(async () => {
    const r = await service.mergeTableTabs(entrada.origemId, entrada.destinoId);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      MENSAGENS_SUCESSO.fichasJuntadas(r.source_tab_number, r.target_tab_number, r.moved_orders),
      true,
      {
        origemNumero: r.source_tab_number,
        destinoId: r.target_tab_id,
        destinoNumero: r.target_tab_number,
        pedidosMovidos: r.moved_orders,
      },
    );
  });
}

export function criarFichaManual(
  service: BalcaoService,
  entrada: Entrada<typeof entradaCriarFichaManual>,
) {
  return protegido<{
    id: string;
    sessionId: string;
    tableId: string;
    mesa: number;
    ficha: number;
    apelido: string | null;
  }>(async () => {
    const r = await service.createManualTab(entrada.tableId, entrada.apelido ?? null);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(MENSAGENS_SUCESSO.fichaCriada(r.tab_number, r.table_number, r.label), true, {
      id: r.id,
      sessionId: r.session_id,
      tableId: r.table_id,
      mesa: r.table_number,
      ficha: r.tab_number,
      apelido: r.label,
    });
  });
}

export function resolverFaltaItem(
  service: BalcaoService,
  entrada: Entrada<typeof entradaResolverFalta>,
) {
  return protegido(async () => {
    const r = await service.resolveMissingItemReport(entrada.reportId);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed ? MENSAGENS_SUCESSO.faltaResolvida : MENSAGENS_SUCESSO.faltaJaResolvida,
      r.changed,
    );
  });
}

export function editarItensDoPedido(
  service: BalcaoService,
  entrada: Entrada<typeof entradaEditarItensDoPedido>,
) {
  return protegido<{
    publicId: string;
    status: z.infer<typeof orderStatusSchema>;
    totalCents: number;
    cancelled: boolean;
  }>(async () => {
    const r = await service.staffUpdateOrderItems(entrada.publicId, entrada.itens, entrada.motivo);
    if (!r.ok) return falhaDeRecusa(r);
    if (!r.changed) {
      return ok(null, false, {
        publicId: r.public_id,
        status: r.status,
        totalCents: r.total_cents,
        cancelled: false,
      });
    }
    return ok(
      r.cancelled ? MENSAGENS_SUCESSO.pedidoCanceladoNaEdicao : MENSAGENS_SUCESSO.pedidoEditado,
      true,
      {
        publicId: r.public_id,
        status: r.status,
        totalCents: r.total_cents,
        cancelled: r.cancelled,
      },
    );
  });
}
