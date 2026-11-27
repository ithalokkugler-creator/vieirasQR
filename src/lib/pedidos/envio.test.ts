import { describe, expect, it, vi } from "vitest";
import { refusalMeansMenuChanged, sendOrder } from "./envio";
import { MESSAGES } from "./mensagens";
import { addUnits, buildOrderBody, EMPTY_DRAFT } from "./montagem";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const body = buildOrderBody({
  token: "AbCdEfGh2345",
  clientId: id(1),
  idempotencyKey: id(2),
  draft: addUnits(EMPTY_DRAFT, id(3)),
});

const reply = (status: number, data: unknown) =>
  new Response(typeof data === "string" ? data : JSON.stringify(data), { status });

describe("sendOrder", () => {
  it("manda POST /api/pedidos em JSON com o corpo montado", async () => {
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      reply(201, { public_id: id(9), daily_number: 27, total_cents: 2700, table_number: 12 }),
    );
    await sendOrder(body, { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/api/pedidos");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it("201: pedido novo; 200: repetição do mesmo envio (replayed)", async () => {
    const ok = { public_id: id(9), daily_number: 27, total_cents: 2700, table_number: 12 };
    expect(await sendOrder(body, { fetchImpl: async () => reply(201, ok) })).toEqual({
      kind: "ok",
      publicId: id(9),
      dailyNumber: 27,
      totalCents: 2700,
      tableNumber: 12,
      tabNumber: null,
      replayed: false,
    });
    expect(
      await sendOrder(body, { fetchImpl: async () => reply(200, { ...ok, tab_number: 2 }) }),
    ).toEqual({
      kind: "ok",
      publicId: id(9),
      dailyNumber: 27,
      totalCents: 2700,
      tableNumber: 12,
      tabNumber: 2,
      replayed: true,
    });
  });

  it("esgotado (409): mensagem do servidor e ids das bebidas citadas", async () => {
    const result = await sendOrder(body, {
      fetchImpl: async () =>
        reply(409, {
          code: "esgotado",
          message: "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
          items: [{ product_id: id(3), name: "Heineken long neck" }],
        }),
    });
    expect(result).toEqual({
      kind: "refused",
      status: 409,
      code: "esgotado",
      reason: null,
      message: "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
      soldOutIds: [id(3)],
    });
  });

  it("guarda o detalhe (reason) da recusa e sabe quando o cardápio mudou", async () => {
    const refused = (code: string, reason?: string) =>
      sendOrder(body, {
        fetchImpl: async () =>
          reply(code === "esgotado" ? 409 : 422, { code, reason, message: "x" }),
      });

    const gone = await refused("pedido_invalido", "bebida_inexistente");
    expect(gone).toMatchObject({ code: "pedido_invalido", reason: "bebida_inexistente" });
    expect(refusalMeansMenuChanged(gone)).toBe(true);
    expect(refusalMeansMenuChanged(await refused("esgotado"))).toBe(true);

    // outras recusas não pedem cardápio novo
    expect(refusalMeansMenuChanged(await refused("pedido_invalido", "quantidade_invalida"))).toBe(
      false,
    );
    expect(refusalMeansMenuChanged(await refused("pedidos_fechados"))).toBe(false);
    expect(refusalMeansMenuChanged({ kind: "offline", message: "x" })).toBe(false);
  });

  it("recusa com a mensagem da rota (pedidos fechados, 429...)", async () => {
    const result = await sendOrder(body, {
      fetchImpl: async () =>
        reply(409, {
          code: "pedidos_fechados",
          message: "No momento, peça direto com o atendente.",
        }),
    });
    expect(result).toMatchObject({
      kind: "refused",
      code: "pedidos_fechados",
      message: "No momento, peça direto com o atendente.",
      soldOutIds: [],
    });
  });

  it("sem internet (fetch falha): mensagem própria", async () => {
    const result = await sendOrder(body, {
      fetchImpl: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    expect(result).toEqual({ kind: "offline", message: MESSAGES.semInternet });
    expect(MESSAGES.semInternet).toBe("Sem internet. Confira o Wi-Fi ou os dados do celular.");
  });

  it("sem resposta a tempo: mensagem de conexão lenta", async () => {
    const result = await sendOrder(body, {
      timeoutMs: 10,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("abort", "AbortError")),
          );
        }),
    });
    expect(result).toEqual({ kind: "timeout", message: MESSAGES.conexaoLenta });
  });

  it("resposta que não é JSON (proxy, página de erro): mensagem genérica de falha ao enviar", async () => {
    const result = await sendOrder(body, {
      fetchImpl: async () => reply(502, "<html>Bad gateway</html>"),
    });
    expect(result).toMatchObject({
      kind: "refused",
      status: 502,
      message: MESSAGES.falhaAoEnviar,
      soldOutIds: [],
    });
  });

  it("sucesso sem public_id válido não é tratado como sucesso", async () => {
    const result = await sendOrder(body, {
      fetchImpl: async () => reply(201, { public_id: "nada" }),
    });
    expect(result.kind).toBe("refused");
  });
});
