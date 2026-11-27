import { describe, expect, it } from "vitest";
import { ehEnderecoLocal, origemDosCabecalhos, resolverOrigemDoSite } from "./endereco-do-qr";

describe("ehEnderecoLocal", () => {
  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3200",
    "http://[::1]:3000",
    "http://192.168.0.10:3000",
    "http://10.0.0.5",
    "http://172.20.1.1",
    "http://meu-pc.local",
    "http://app.localhost:3000",
  ])("%s só funciona neste computador ou na rede de casa", (origem) => {
    expect(ehEnderecoLocal(origem)).toBe(true);
  });

  it.each(["https://cardapio.vieiras.com.br", "http://172.32.0.1", "https://8.8.8.8", "lixo"])(
    "%s não é local",
    (origem) => {
      expect(ehEnderecoLocal(origem)).toBe(false);
    },
  );
});

describe("resolverOrigemDoSite", () => {
  it("sem NEXT_PUBLIC_SITE_URL usa a origem atual e avisa, com a frase combinada", () => {
    const r = resolverOrigemDoSite({ siteUrl: undefined, origemAtual: "http://127.0.0.1:3200" });
    expect(r).toEqual({
      origem: "http://127.0.0.1:3200",
      configurada: false,
      aviso:
        "Atenção: este QR aponta para http://127.0.0.1:3200, que só funciona neste computador. Antes de imprimir para o salão, configure o domínio próprio.",
    });
    expect(
      resolverOrigemDoSite({ siteUrl: "   ", origemAtual: "http://localhost:3000" }).configurada,
    ).toBe(false);
  });

  it("com um endereço público fora da variável, avisa que o domínio próprio não foi configurado", () => {
    const r = resolverOrigemDoSite({ siteUrl: "", origemAtual: "https://pedidos.exemplo.com.br" });
    expect(r.configurada).toBe(false);
    expect(r.aviso).toContain("https://pedidos.exemplo.com.br");
    expect(r.aviso).toContain("NEXT_PUBLIC_SITE_URL");
    expect(r.aviso).toContain("Antes de imprimir para o salão, configure o domínio próprio.");
  });

  it("com o domínio próprio configurado, usa só a origem (sem caminho nem barra) e não avisa", () => {
    const r = resolverOrigemDoSite({
      siteUrl: " https://cardapio.vieiras.com.br/ ",
      origemAtual: "http://127.0.0.1:3200",
    });
    expect(r).toEqual({
      origem: "https://cardapio.vieiras.com.br",
      configurada: true,
      aviso: null,
    });
    expect(
      resolverOrigemDoSite({ siteUrl: "https://a.com.br/cardapio/x?y=1", origemAtual: "http://x" })
        .origem,
    ).toBe("https://a.com.br");
  });

  it("valor inválido da variável é ignorado como se não existisse", () => {
    for (const siteUrl of ["cardapio.vieiras.com.br", "ftp://exemplo.com", "http//x"]) {
      const r = resolverOrigemDoSite({ siteUrl, origemAtual: "http://127.0.0.1:3000" });
      expect(r.configurada, siteUrl).toBe(false);
      expect(r.origem).toBe("http://127.0.0.1:3000");
    }
  });

  it("avisa de endereço provisório da hospedagem, de http fora de casa e de variável local", () => {
    expect(
      resolverOrigemDoSite({ siteUrl: "https://vieirasqr.vercel.app", origemAtual: "x:" }).aviso,
    ).toContain("provisório");
    expect(
      resolverOrigemDoSite({ siteUrl: "http://cardapio.vieiras.com.br", origemAtual: "x:" }).aviso,
    ).toContain("https");
    expect(
      resolverOrigemDoSite({ siteUrl: "http://localhost:3000", origemAtual: "x:" }).aviso,
    ).toContain("só funciona neste computador");
  });
});

describe("origemDosCabecalhos", () => {
  const cabecalhos = (valores: Record<string, string>) => ({
    get: (nome: string) => valores[nome.toLowerCase()] ?? null,
  });

  it("monta a origem com o host e o protocolo repassado", () => {
    expect(
      origemDosCabecalhos(
        cabecalhos({
          host: "internal:3000",
          "x-forwarded-host": "app.exemplo.com.br",
          "x-forwarded-proto": "https",
        }),
      ),
    ).toBe("https://app.exemplo.com.br");
  });

  it("sem protocolo repassado: http para endereço local e https para o resto", () => {
    expect(origemDosCabecalhos(cabecalhos({ host: "127.0.0.1:3200" }))).toBe(
      "http://127.0.0.1:3200",
    );
    expect(origemDosCabecalhos(cabecalhos({ host: "app.exemplo.com.br" }))).toBe(
      "https://app.exemplo.com.br",
    );
  });
});
