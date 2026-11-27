import { describe, expect, it } from "vitest";
import { checkOrigin, json, MAX_BODY_BYTES, readJsonBody } from "./http";
import { isValidTokenFormat } from "./token";

const SITE = "https://cardapio.vieiras.example";

function req(
  init: { headers?: Record<string, string>; body?: BodyInit | null; method?: string } = {},
) {
  return new Request(`${SITE}/api/pedidos`, {
    method: init.method ?? "POST",
    headers: { host: "cardapio.vieiras.example", ...init.headers },
    body: init.body,
  });
}

describe("token do QR", () => {
  it("aceita 12 caracteres do alfabeto e recusa todo o resto", () => {
    expect(isValidTokenFormat("ukuXTF3fVuiS")).toBe(true);
    expect(isValidTokenFormat("ABCDEFGHJKLM")).toBe(true);
    expect(isValidTokenFormat("23456789abcd")).toBe(true);
    for (const bad of [
      "",
      "curto",
      "ukuXTF3fVuiS1", // 13
      "ukuXTF3fVui", // 11
      "OOOOOOOOOOOO", // O não existe no alfabeto
      "IIIIIIIIIIII",
      "llllllllllll",
      "000000000000",
      "111111111111",
      "ukuXTF3fVui ", // espaço
      "ukuXTF3fVuiS\n",
      "ukuXTF3fVu;S",
      "ukuXTF3fVuiÇ",
      null,
      undefined,
      12,
    ]) {
      expect(isValidTokenFormat(bad), String(bad)).toBe(false);
    }
  });
});

describe("resposta JSON", () => {
  it("nunca vai para cache", async () => {
    const res = json({ a: 1 }, 201);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ a: 1 });
  });
});

describe("conferência de origem", () => {
  it("sem Origin passa (curl, leitor de QR, servidor)", () => {
    expect(checkOrigin(req())).toBeNull();
  });

  it("Origin igual ao host do site passa (inclusive com letras maiúsculas)", () => {
    expect(checkOrigin(req({ headers: { origin: SITE } }))).toBeNull();
    expect(
      checkOrigin(req({ headers: { origin: "https://CARDAPIO.vieiras.example" } })),
    ).toBeNull();
  });

  it("Origin de outro site, 'null', lixo ou outra porta é recusado com 403", () => {
    for (const origin of [
      "https://site-malvado.example",
      "https://cardapio.vieiras.example.malvado.example",
      "https://cardapio.vieiras.example:8443",
      "null",
      "isto-nao-e-url",
    ]) {
      const failure = checkOrigin(req({ headers: { origin } }));
      expect(failure?.status, origin).toBe(403);
      expect(failure?.body.code).toBe("origem_invalida");
    }
  });

  it("Sec-Fetch-Site cross-site é recusado mesmo sem Origin", () => {
    expect(checkOrigin(req({ headers: { "sec-fetch-site": "cross-site" } }))?.status).toBe(403);
    expect(checkOrigin(req({ headers: { "sec-fetch-site": "same-origin" } }))).toBeNull();
  });

  it("em desenvolvimento, localhost:3000 contra localhost:3000", () => {
    const request = new Request("http://localhost:3000/api/pedidos", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000" },
    });
    expect(checkOrigin(request)).toBeNull();
  });
});

describe("leitura do corpo", () => {
  const jsonHeaders = { "content-type": "application/json" };

  it("lê JSON válido", async () => {
    const result = await readJsonBody(req({ headers: jsonHeaders, body: '{"a": 1}' }));
    expect(result).toEqual({ ok: true, data: { a: 1 } });
    const withCharset = await readJsonBody(
      req({ headers: { "content-type": "application/json; charset=utf-8" }, body: '{"ç": "ã"}' }),
    );
    expect(withCharset).toEqual({ ok: true, data: { ç: "ã" } });
  });

  it("recusa outro tipo de conteúdo com 415 (impede o 'formulário' de outro site)", async () => {
    for (const type of [
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data",
      "",
    ]) {
      const result = await readJsonBody(
        req({ headers: type ? { "content-type": type } : {}, body: "{}" }),
      );
      expect(result.ok === false && result.failure.status, type).toBe(415);
    }
  });

  it("recusa corpo acima de 8 KB com 413, pelo Content-Length e pela contagem real", async () => {
    expect(MAX_BODY_BYTES).toBe(8192);
    const big = JSON.stringify({ note: "a".repeat(9000) });

    const declared = await readJsonBody(req({ headers: jsonHeaders, body: big }));
    expect(declared.ok === false && declared.failure.status).toBe(413);

    // sem Content-Length confiável: corpo em partes (stream)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode("a".repeat(4000));
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const streamed = new Request(`${SITE}/api/pedidos`, {
      method: "POST",
      headers: { ...jsonHeaders, host: "cardapio.vieiras.example" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    const result = await readJsonBody(streamed);
    expect(result.ok === false && result.failure.status).toBe(413);
  });

  it("aceita corpo no limite", async () => {
    const body = JSON.stringify({ note: "a".repeat(MAX_BODY_BYTES - 11) });
    expect(new TextEncoder().encode(body).byteLength).toBe(MAX_BODY_BYTES);
    expect((await readJsonBody(req({ headers: jsonHeaders, body }))).ok).toBe(true);
  });

  it("JSON quebrado, vazio ou com UTF-8 inválido: 400", async () => {
    for (const body of ["{", "", "não é json", "undefined"]) {
      const result = await readJsonBody(req({ headers: jsonHeaders, body }));
      expect(result.ok === false && result.failure.status, body).toBe(400);
    }
    const invalidUtf8 = new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]);
    const result = await readJsonBody(req({ headers: jsonHeaders, body: invalidUtf8 }));
    expect(result.ok === false && result.failure.status).toBe(400);
  });
});
