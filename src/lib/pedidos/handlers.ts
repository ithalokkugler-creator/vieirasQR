import { z } from "zod";
import {
  orderIdSchema,
  placeOrderBodySchema,
  reportMissingItemsBodySchema,
  serviceCallBodySchema,
  setTabLabelBodySchema,
} from "./entrada";
import { checkOrigin, failureResponse, json, readJsonBody } from "./http";
import {
  FAILURES,
  MESSAGES,
  missingReportRefusalToFailure,
  refusalToFailure,
  serviceCallDoneMessage,
  tabLabelRefusalToFailure,
  type ApiFailure,
} from "./mensagens";
import { PedidosInternalError, type PedidosService } from "./servico";
import { isValidTokenFormat } from "./token";

/**
 * A lógica das rotas /api/pedidos, /api/pedidos/[id], /api/pedidos/[id]/cancelar, /api/chamados e
 * /api/comanda/*. Os arquivos route.ts só entregam a requisição para cá. Assim os handlers podem
 * ser testados com um PedidosService simulado, sem Next e sem banco.
 *
 * Em todas: origem conferida, corpo JSON com teto de 8 KB e validado por Zod (nos POSTs), resposta
 * sem cache, recusa de negócio traduzida (mensagens.ts) e erro inesperado registrado no log do
 * servidor com resposta genérica (nunca stack nem detalhe).
 */

export type HandlerDeps = {
  /** Função (e não o serviço) para o erro de configuração, como variável faltando, cair no mesmo tratamento de erro interno. */
  getService: () => PedidosService;
  /** Relógio, para os textos de horário nos testes. */
  now?: () => Date;
};

type Guarded = { request: Request; deps: HandlerDeps; kind: "send" | "read" };

/** Roda `fn` com a conferência de origem e a rede de proteção contra erro inesperado. */
async function guarded(
  { request, deps, kind }: Guarded,
  fn: (service: PedidosService, now: Date) => Promise<Response>,
): Promise<Response> {
  const originFailure = checkOrigin(request);
  if (originFailure) return failureResponse(originFailure);

  try {
    return await fn(deps.getService(), (deps.now ?? (() => new Date()))());
  } catch (error) {
    // PedidosInternalError já registrou o detalhe; qualquer outro erro é registrado aqui.
    if (!(error instanceof PedidosInternalError)) {
      console.error("[pedidos] erro inesperado na rota", error);
    }
    return failureResponse(kind === "send" ? FAILURES.internalSend() : FAILURES.internalRead());
  }
}

async function parseBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; failure: ApiFailure }> {
  const body = await readJsonBody(request);
  if (!body.ok) return body;
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) return { ok: false, failure: FAILURES.invalidRequest() };
  return { ok: true, data: parsed.data };
}

const invalidTable = () =>
  refusalToFailure({ ok: false, code: "mesa_invalida", reason: "nao_encontrada" });

/** POST /api/pedidos */
export async function handlePostPedido(request: Request, deps: HandlerDeps): Promise<Response> {
  return guarded({ request, deps, kind: "send" }, async (service, now) => {
    const body = await parseBody(request, placeOrderBodySchema);
    if (!body.ok) return failureResponse(body.failure);
    const { token, client_id, idempotency_key, items, note } = body.data;

    // Token fora do formato: "não reconhecemos", sem ir ao banco.
    if (!isValidTokenFormat(token)) return failureResponse(invalidTable());

    const result = await service.placeOrder({
      token,
      clientId: client_id,
      idempotencyKey: idempotency_key,
      items,
      note,
    });
    if (!result.ok) return failureResponse(refusalToFailure(result, now));

    return json(
      {
        public_id: result.public_id,
        daily_number: result.daily_number,
        total_cents: result.total_cents,
        table_number: result.table_number,
        tab_number: result.tab_number ?? null,
      },
      result.replayed ? 200 : 201,
    );
  });
}

/** GET /api/pedidos/[id] */
export async function handleGetPedido(
  request: Request,
  id: string,
  deps: HandlerDeps,
): Promise<Response> {
  return guarded({ request, deps, kind: "read" }, async (service, now) => {
    // id que não é uuid não pode existir: mesma resposta de "não encontrado", sem consulta.
    if (!orderIdSchema.safeParse(id).success) {
      return failureResponse(refusalToFailure({ ok: false, code: "nao_encontrado" }, now));
    }
    const result = await service.getOrderStatus(id);
    if (!result.ok) return failureResponse(refusalToFailure(result, now));

    return json(
      {
        public_id: result.public_id,
        status: result.status,
        daily_number: result.daily_number,
        table_number: result.table_number,
        total_cents: result.total_cents,
        created_at: result.created_at,
        accepted_at: result.accepted_at,
        delivered_at: result.delivered_at,
        cancelled_at: result.cancelled_at,
        cancel_reason: result.cancel_reason,
        cancelled_by: result.cancelled_by,
        items: result.items,
        server_time: result.server_time,
      },
      200,
    );
  });
}

/** POST /api/pedidos/[id]/cancelar (desativado: retorna 410 Gone) */
export async function handleCancelarPedido(
  request: Request,
  ...args: [id?: string, deps?: HandlerDeps]
): Promise<Response> {
  void args;
  const originFailure = checkOrigin(request);
  if (originFailure) return failureResponse(originFailure);

  return failureResponse(FAILURES.cancelDisabled());
}

/** POST /api/chamados */
export async function handlePostChamado(request: Request, deps: HandlerDeps): Promise<Response> {
  return guarded({ request, deps, kind: "send" }, async (service, now) => {
    const body = await parseBody(request, serviceCallBodySchema);
    if (!body.ok) return failureResponse(body.failure);
    const { token, client_id, kind } = body.data;

    if (!isValidTokenFormat(token)) return failureResponse(invalidTable());

    const result = await service.createServiceCall({ token, clientId: client_id, kind });
    if (!result.ok) return failureResponse(refusalToFailure(result, now));

    return json(
      {
        kind: result.kind,
        table_number: result.table_number,
        tab_number: result.tab_number ?? null,
        already_open: result.already_open,
        message: serviceCallDoneMessage(result.kind, result.table_number, result.already_open),
      },
      result.already_open ? 200 : 201,
    );
  });
}

/** GET /api/comanda */
export async function handleGetComanda(request: Request, deps: HandlerDeps): Promise<Response> {
  return guarded({ request, deps, kind: "read" }, async (service, now) => {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get("token");
    if (token === null) return failureResponse(FAILURES.invalidRequest());
    if (!isValidTokenFormat(token)) return failureResponse(invalidTable());

    const rawClientId = searchParams.get("client_id");
    let clientId: string | null = null;
    if (rawClientId !== null && rawClientId !== "") {
      const parsedClientId = orderIdSchema.safeParse(rawClientId);
      if (!parsedClientId.success) return failureResponse(FAILURES.invalidRequest());
      clientId = parsedClientId.data;
    }

    const result = await service.getTableClientHistory(token, clientId);
    if (!result.ok) return failureResponse(refusalToFailure(result, now));

    return json(
      {
        server_time: result.server_time,
        table_number: result.table_number,
        service_fee_percent: result.service_fee_percent,
        session: result.session
          ? {
              id: result.session.id,
              opened_at: result.session.opened_at,
              orders_count: result.session.orders_count,
              total_cents: result.session.total_cents,
            }
          : null,
        my_tab: result.my_tab
          ? {
              id: result.my_tab.id,
              tab_number: result.my_tab.tab_number,
              label: result.my_tab.label,
              opened_at: result.my_tab.opened_at,
              orders_count: result.my_tab.orders_count,
              total_cents: result.my_tab.total_cents,
            }
          : null,
        tabs: result.tabs.map((t) => ({
          id: t.id,
          tab_number: t.tab_number,
          label: t.label,
          is_mine: t.is_mine,
          opened_at: t.opened_at,
          closed_at: t.closed_at,
          orders_count: t.orders_count,
          total_cents: t.total_cents,
        })),
        open_calls: result.open_calls.map((c) => ({
          id: c.id,
          kind: c.kind,
          tab_id: c.tab_id,
          tab_number: c.tab_number,
          tab_label: c.tab_label,
          is_mine: c.is_mine,
          created_at: c.created_at,
        })),
        orders: result.orders.map((o) => ({
          public_id: o.public_id,
          daily_number: o.daily_number,
          source: o.source,
          tab_id: o.tab_id,
          tab_number: o.tab_number,
          tab_label: o.tab_label,
          is_mine: o.is_mine,
          is_cancelled: o.status === "cancelled",
          cancel_reason: o.cancel_reason,
          total_cents: o.total_cents,
          created_at: o.created_at,
          items: o.items.map((item) => ({
            id: item.id,
            product_id: item.product_id,
            name: item.name,
            quantity: item.quantity,
            unit_price_cents: item.unit_price_cents,
            missing_report: item.missing_report
              ? {
                  id: item.missing_report.id,
                  reason: item.missing_report.reason,
                  missing_quantity: item.missing_report.missing_quantity,
                  note: item.missing_report.note,
                  status: item.missing_report.status,
                  created_at: item.missing_report.created_at,
                  resolved_at: item.missing_report.resolved_at,
                }
              : null,
          })),
        })),
      },
      200,
    );
  });
}

/** POST /api/comanda/faltando */
export async function handlePostComandaFaltando(
  request: Request,
  deps: HandlerDeps,
): Promise<Response> {
  return guarded({ request, deps, kind: "send" }, async (service) => {
    const body = await parseBody(request, reportMissingItemsBodySchema);
    if (!body.ok) return failureResponse(body.failure);
    const { token, client_id, order_public_id, items, reason, note } = body.data;

    if (!isValidTokenFormat(token)) return failureResponse(invalidTable());

    const result = await service.reportMissingItems({
      token,
      clientId: client_id,
      orderPublicId: order_public_id,
      items,
      reason,
      note,
    });
    if (!result.ok) return failureResponse(missingReportRefusalToFailure(result));

    const created = result.created_count > 0;
    return json(
      {
        created_count: result.created_count,
        already_open_count: result.already_open_count,
        report_ids: result.report_ids,
        message: created ? MESSAGES.faltaEnviada : MESSAGES.faltaJaAvisada,
      },
      created ? 201 : 200,
    );
  });
}

/** POST /api/comanda/apelido */
export async function handlePostComandaApelido(
  request: Request,
  deps: HandlerDeps,
): Promise<Response> {
  return guarded({ request, deps, kind: "send" }, async (service) => {
    const body = await parseBody(request, setTabLabelBodySchema);
    if (!body.ok) return failureResponse(body.failure);
    const { token, client_id, label } = body.data;

    if (!isValidTokenFormat(token)) return failureResponse(invalidTable());

    const result = await service.setClientTabLabel({ token, clientId: client_id, label });
    if (!result.ok) return failureResponse(tabLabelRefusalToFailure(result));

    return json(
      {
        changed: result.changed,
        tab_id: result.tab_id,
        tab_number: result.tab_number,
        label: result.label,
      },
      200,
    );
  });
}
