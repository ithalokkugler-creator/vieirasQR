import { describe, expect, it } from "vitest";
import { DEFAULT_AFTER_LOGIN, safeNextPath } from "./redirect";

const chr = (code: number) => String.fromCharCode(code);

describe("safeNextPath", () => {
  it.each([
    "/balcao",
    "/balcao/mesas",
    "/dono",
    "/gestao/cardapio",
    "/balcao?aba=novos",
    "/gestao/cardapio?busca=chope&pagina=2#topo",
    "/balcao/pedidos/123",
  ])("aceita o caminho interno %s", (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    ["endereço absoluto http", "http://evil.com"],
    ["endereço absoluto https", "https://evil.com/balcao"],
    ["relativo ao protocolo", "//evil.com"],
    ["relativo ao protocolo com caminho", "//evil.com/balcao"],
    ["três barras", "///evil.com"],
    ["barra invertida no começo", "/\\evil.com"],
    ["barra invertida dupla", "/\\/evil.com"],
    ["barra invertida no meio", "/balcao\\..\\evil"],
    ["só barras invertidas", "\\\\evil.com"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["sem barra inicial", "balcao"],
    ["domínio sem protocolo", "evil.com/balcao"],
    ["tabulação que o navegador remove (vira //)", `/${chr(9)}/evil.com`],
    ["quebra de linha que o navegador remove", `/${chr(10)}/evil.com`],
    ["retorno de carro", `/${chr(13)}/evil.com`],
    ["tabulação no meio", `/bal${chr(9)}cao`],
    ["caractere nulo", `/balcao${chr(0)}`],
    ["espaço", "/ /evil.com"],
    ["espaço de largura zero", `/${chr(0x200b)}/evil.com`],
    ["separador de linha Unicode", `/${chr(0x2028)}/evil.com`],
    ["BOM invisível", `/${chr(0xfeff)}/evil.com`],
    ["mais de 2048 caracteres", `/${"a".repeat(2048)}`],
    ["vazio", ""],
    ["só espaços", "   "],
    ["a própria tela de entrada", "/entrar"],
    ["subcaminho da tela de entrada", "/entrar/encerrar"],
    ["entrada com query (laço)", "/entrar?next=/balcao"],
  ])("recusa %s", (_nome, path) => {
    expect(safeNextPath(path)).toBe(DEFAULT_AFTER_LOGIN);
  });

  it.each([null, undefined, 42, {}, [], ["/balcao"], true])(
    "recusa valor que não é texto: %j",
    (value) => {
      expect(safeNextPath(value)).toBe(DEFAULT_AFTER_LOGIN);
    },
  );

  it("usa o caminho de reserva informado", () => {
    expect(safeNextPath("//evil.com", "/dono")).toBe("/dono");
    expect(safeNextPath(undefined, "")).toBe("");
  });

  it("codificação percentual segue sendo caminho interno (o navegador não decodifica o Location)", () => {
    expect(safeNextPath("/balcao%2F..%2F")).toBe("/balcao%2F..%2F");
    expect(safeNextPath("/%2F%2Fevil.com")).toBe("/%2F%2Fevil.com");
  });

  it("nunca devolve algo que, resolvido contra o site, saia do domínio", () => {
    const malicious = [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      `/${chr(9)}/evil.com`,
      "///evil.com",
      "////evil.com",
      "/\\\\evil.com",
      "\\\\evil.com",
      "\\/evil.com",
      "/%09/evil.com",
      "/;//evil.com",
    ];
    for (const input of malicious) {
      const out = safeNextPath(input);
      expect(new URL(out, "https://meusite.example").origin, input).toBe("https://meusite.example");
    }
  });
});
