import { FAILURES, type ApiFailure } from "./mensagens";

/**
 * Peças HTTP das rotas /api (sem dependência de Next: só Request e Response da Web).
 */

/** Tamanho máximo do corpo de uma requisição, em bytes. Um pedido cheio tem menos de 2 KB. */
export const MAX_BODY_BYTES = 8 * 1024;

/** Toda resposta das rotas da API: JSON, sem cache em lugar nenhum. */
export function json(
  body: unknown,
  status: number,
  init: { headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...init.headers,
    },
  });
}

export function failureResponse(failure: ApiFailure): Response {
  return json(failure.body, failure.status);
}

/**
 * Origem: se a requisição traz o cabeçalho Origin (todo POST de navegador traz), ele precisa ser o
 * próprio site, isto é, o mesmo host (e porta) do cabeçalho Host. Navegador de outro site não
 * consegue forjar o Origin, então um site alheio não faz o celular de alguém mandar pedido.
 * Sec-Fetch-Site "cross-site" também é recusado. Sem Origin (curl, servidor, leitor de QR): passa.
 * "Origin: null" (documento isolado) nunca bate com o host, então é recusado.
 */
export function checkOrigin(request: Request): ApiFailure | null {
  const origin = request.headers.get("origin");
  if (origin !== null) {
    const host = request.headers.get("host") ?? new URL(request.url).host;
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (originHost === null || originHost.toLowerCase() !== host.toLowerCase()) {
      return FAILURES.invalidOrigin();
    }
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") return FAILURES.invalidOrigin();
  return null;
}

export type BodyResult = { ok: true; data: unknown } | { ok: false; failure: ApiFailure };

/**
 * Lê o corpo como JSON com teto de tamanho. Confere o Content-Length (recusa cedo) e, como esse
 * cabeçalho pode faltar ou mentir, também conta os bytes durante a leitura e para ao passar do teto.
 */
export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<BodyResult> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(contentType)) {
    return { ok: false, failure: FAILURES.unsupportedType() };
  }

  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    return { ok: false, failure: FAILURES.bodyTooLarge() };
  }

  if (!request.body) return { ok: false, failure: FAILURES.invalidRequest() };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, failure: FAILURES.bodyTooLarge() };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, failure: FAILURES.invalidRequest() };
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, failure: FAILURES.invalidRequest() };
  }
}
