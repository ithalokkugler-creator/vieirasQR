import { isUuid } from "./client-id";
import { MESSAGES } from "./mensagens";
import type { OrderRequestBody } from "./montagem";

/**
 * O envio do pedido pelo navegador: POST /api/pedidos e a leitura da resposta, sem React.
 * Devolve sempre um resultado "classificado" que a tela sabe mostrar; nunca lança.
 *
 * As mensagens de erro vêm prontas do servidor (campo `message`, em português). Só o que o servidor
 * não consegue dizer (internet caída, resposta ilegível) tem texto aqui, em mensagens.ts.
 */

export const SEND_TIMEOUT_MS = 25_000;

export type SendResult =
  | {
      kind: "ok";
      publicId: string;
      dailyNumber: number;
      totalCents: number;
      tableNumber: number;
      tabNumber: number | null;
      replayed: boolean;
    }
  | {
      kind: "refused";
      status: number;
      code: string;
      /** Detalhe do código (ex.: pedido_invalido -> bebida_inexistente), quando o servidor manda. */
      reason: string | null;
      message: string;
      /** Bebidas citadas pelo servidor (esgotado): ids a destacar. */
      soldOutIds: string[];
    }
  | { kind: "offline"; message: string }
  | { kind: "timeout"; message: string };

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function sendOrder(
  body: OrderRequestBody,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<SendResult> {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? SEND_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetchImpl("/api/pedidos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch {
    clearTimeout(timer);
    // Abortado pelo nosso relógio = rede lenta demais; qualquer outra falha = sem conexão.
    return controller.signal.aborted
      ? { kind: "timeout", message: MESSAGES.conexaoLenta }
      : { kind: "offline", message: MESSAGES.semInternet };
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  } finally {
    clearTimeout(timer);
  }

  if (response.ok && isRecord(data) && isUuid(data.public_id)) {
    return {
      kind: "ok",
      publicId: data.public_id,
      dailyNumber: Number(data.daily_number),
      totalCents: Number(data.total_cents),
      tableNumber: Number(data.table_number),
      tabNumber: typeof data.tab_number === "number" ? data.tab_number : null,
      replayed: response.status === 200,
    };
  }

  const record = isRecord(data) ? data : {};
  const items = Array.isArray(record.items) ? record.items : [];
  return {
    kind: "refused",
    status: response.status,
    code: typeof record.code === "string" ? record.code : "erro_interno",
    reason: typeof record.reason === "string" ? record.reason : null,
    message:
      typeof record.message === "string" && record.message !== ""
        ? record.message
        : MESSAGES.falhaAoEnviar,
    soldOutIds: items
      .map((item) => (isRecord(item) ? item.product_id : null))
      .filter((id): id is string => isUuid(id)),
  };
}

/**
 * A recusa mostra que o cardápio mudou desde que a página abriu (bebida esgotada ou fora do
 * cardápio): vale buscar o cardápio de novo, para a tela mostrar o que mudou.
 */
export function refusalMeansMenuChanged(result: SendResult): boolean {
  return (
    result.kind === "refused" &&
    (result.code === "esgotado" ||
      (result.code === "pedido_invalido" && result.reason === "bebida_inexistente"))
  );
}
