import { describe, expect, it, vi } from "vitest";
import { apagarEnviados, enviarFotoAoStorage, mensagemDoErroDeEnvio } from "./foto-envio";
import type { ClienteDeStorage } from "./foto-envio";

const RESTAURANTE = "11111111-1111-4111-8111-111111111111";
const BEBIDA = "22222222-2222-4222-8222-222222222222";
const foto = { miniatura: new Blob(["a"]), cheia: new Blob(["bb"]) };

function cliente(respostas: { upload?: (caminho: string) => unknown; remove?: () => unknown }) {
  const upload = vi.fn(async (caminho: string) => {
    const r = respostas.upload?.(caminho);
    if (r instanceof Error) throw r;
    return (r as { error: unknown }) ?? { error: null };
  });
  const remove = vi.fn(async (caminhos: string[]) => {
    void caminhos;
    return (respostas.remove?.() as { error: null }) ?? { error: null };
  });
  const from = vi.fn(() => ({ upload, remove }));
  return { cliente: { storage: { from } } as unknown as ClienteDeStorage, upload, remove, from };
}

describe("enviarFotoAoStorage", () => {
  it("sobe a miniatura e a cheia no balde bebidas, com cache de 1 ano e sem sobrescrever", async () => {
    const c = cliente({});
    const r = await enviarFotoAoStorage(c.cliente, RESTAURANTE, BEBIDA, foto);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(c.from).toHaveBeenCalledWith("bebidas");
    expect(r.caminhos.miniatura).toMatch(
      new RegExp(`^${RESTAURANTE}/${BEBIDA}/[0-9a-f]{32}-320\\.webp$`),
    );
    expect(r.caminhos.cheia).toMatch(
      new RegExp(`^${RESTAURANTE}/${BEBIDA}/[0-9a-f]{32}-960\\.webp$`),
    );
    expect(c.upload).toHaveBeenCalledTimes(2);
    expect(c.upload).toHaveBeenNthCalledWith(1, r.caminhos.miniatura, foto.miniatura, {
      contentType: "image/webp",
      cacheControl: "31536000",
      upsert: false,
    });
    expect(c.remove).not.toHaveBeenCalled();
  });

  it("se a cheia falha, apaga a miniatura que já subiu e devolve a frase do erro", async () => {
    const c = cliente({
      upload: (caminho) =>
        caminho.endsWith("-960.webp") ? { error: { message: "x", statusCode: "413" } } : undefined,
    });
    const r = await enviarFotoAoStorage(c.cliente, RESTAURANTE, BEBIDA, foto);
    expect(r).toEqual({
      ok: false,
      mensagem: "A foto ficou grande demais. Escolha outra ou tire uma com menos detalhes.",
    });
    expect(c.remove).toHaveBeenCalledTimes(1);
    expect(c.remove.mock.calls[0][0]).toHaveLength(1);
  });

  it("rede que cai no meio vira a frase de falha de envio e limpa o que subiu", async () => {
    const c = cliente({ upload: () => new Error("Failed to fetch") });
    const r = await enviarFotoAoStorage(c.cliente, RESTAURANTE, BEBIDA, foto);
    expect(r).toEqual({
      ok: false,
      mensagem: "Não conseguimos enviar a foto. Confira a conexão e tente de novo.",
    });
    expect(c.remove).toHaveBeenCalled();
  });

  it("falha ao apagar não vira erro", async () => {
    const c = cliente({
      remove: () => {
        throw new Error("sem rede");
      },
    });
    await expect(apagarEnviados(c.cliente, ["a"])).resolves.toBeUndefined();
  });
});

describe("mensagemDoErroDeEnvio", () => {
  it("403 é falta de permissão; 413, foto grande; o resto, falha de envio", () => {
    expect(mensagemDoErroDeEnvio({ message: "x", statusCode: "403" })).toContain("Entre de novo");
    expect(mensagemDoErroDeEnvio({ message: "x", status: 413 })).toContain("grande demais");
    expect(mensagemDoErroDeEnvio({ message: "boom" })).toContain("enviar a foto");
  });
});
