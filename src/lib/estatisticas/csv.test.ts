import { describe, expect, it } from "vitest";
import { BOM, celula, centavosParaPlanilha, COLUNAS, montarCsv, nomeDoArquivo } from "./csv";
import type { LinhaDaPlanilha } from "./contratos";

const linha = (extra: Partial<LinhaDaPlanilha> = {}): LinhaDaPlanilha => ({
  order_number: 1,
  day: "2026-11-13",
  created_at_local: "2026-11-13 20:00:00",
  table_number: 1,
  session_code: "A1B2C3",
  tab_label: "Ficha 1",
  source: "qr",
  product_name: "Brahma 600 ml",
  category: "Cervejas",
  quantity: 2,
  unit_price_cents: 1400,
  total_cents: 2800,
  deliver_s: 240,
  ...extra,
});

describe("centavos para a planilha", () => {
  it("vírgula decimal, sem ponto de milhar", () => {
    expect(centavosParaPlanilha(1400)).toBe("14,00");
    expect(centavosParaPlanilha(5)).toBe("0,05");
    expect(centavosParaPlanilha(0)).toBe("0,00");
    expect(centavosParaPlanilha(123456)).toBe("1234,56");
  });
});

describe("célula", () => {
  it("texto simples fica como está; vazio e nulo viram nada", () => {
    expect(celula("Brahma 600 ml")).toBe("Brahma 600 ml");
    expect(celula(null)).toBe("");
    expect(celula(undefined)).toBe("");
    expect(celula(12)).toBe("12");
  });

  it("separador, aspas e quebra de linha vão entre aspas, com aspas dobradas", () => {
    expect(celula("Gin; tônica")).toBe('"Gin; tônica"');
    expect(celula('Chope "grande"')).toBe('"Chope ""grande"""');
    expect(celula("linha 1\nlinha 2")).toBe('"linha 1\nlinha 2"');
  });

  it("texto que começa como fórmula ganha um apóstrofo (a planilha não executa)", () => {
    expect(celula("=1+1")).toBe("'=1+1");
    expect(celula("+55 11")).toBe("'+55 11");
    expect(celula("-cmd")).toBe("'-cmd");
    expect(celula("@SOMA(A1)")).toBe("'@SOMA(A1)");
    expect(celula('=HYPERLINK("x";"y")')).toBe('"\'=HYPERLINK(""x"";""y"")"');
  });
});

describe("arquivo CSV", () => {
  it("começa com o BOM UTF-8, separa por ponto e vírgula e termina cada linha com CRLF", () => {
    const csv = montarCsv([linha()]);
    expect(COLUNAS).toHaveLength(13);
    expect(COLUNAS.slice(3, 7)).toEqual(["Mesa", "Comanda", "Ficha", "Origem"]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    const linhas = csv.slice(BOM.length).split("\r\n");
    expect(linhas[0]).toBe(COLUNAS.join(";"));
    expect(linhas[0]).toBe(
      "Dia de operação;Data e hora do pedido;Pedido nº;Mesa;Comanda;Ficha;Origem;Bebida;Categoria;Quantidade;Preço unitário (R$);Total (R$);Tempo até entregar (s)",
    );
    expect(linhas[1]).toBe(
      "13/11/2026;13/11/2026 20:00;1;1;#A1B2C3;Ficha 1;Celular;Brahma 600 ml;Cervejas;2;14,00;28,00;240",
    );
    expect(linhas[2]).toBe(""); // o CRLF final
  });

  it("os bytes do arquivo têm o BOM (EF BB BF) e os acentos em UTF-8", () => {
    const bytes = new TextEncoder().encode(montarCsv([]));
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toContain("Dia de operação");
  });

  it("sem vendas, só o cabeçalho", () => {
    const linhas = montarCsv([]).slice(BOM.length).split("\r\n");
    expect(linhas).toEqual([COLUNAS.join(";"), ""]);
  });

  it("origem em português, campos vazios e nomes com separador", () => {
    const csv = montarCsv([
      linha({
        source: "staff",
        table_number: null,
        session_code: null,
        tab_label: undefined,
        category: null,
        deliver_s: null,
      }),
      linha({ product_name: "Gin; tônica" }),
    ]);
    const [, balcao, gin] = csv.slice(BOM.length).split("\r\n");
    expect(balcao).toBe(
      "13/11/2026;13/11/2026 20:00;1;;;Balcão;Balcão;Brahma 600 ml;;2;14,00;28,00;",
    );
    expect(gin).toContain(';"Gin; tônica";');
  });

  it("inclui Comanda (#) e Ficha sem expor UUID e protege tab_label contra fórmula", () => {
    const csv = montarCsv([
      linha({ session_code: "A1B2C3", tab_label: "Ficha 1" }),
      linha({ session_code: "#A1B2C3", tab_label: "Ficha 2 (João)" }),
      linha({ session_code: "1234E5", source: "staff", tab_label: undefined }),
      linha({ tab_label: "=1+1" }),
      linha({ tab_label: "@SOMA(A1)" }),
    ]);
    const linhas = csv.slice(BOM.length).split("\r\n");
    expect(linhas[1].split(";")[4]).toBe("#A1B2C3");
    expect(linhas[1].split(";")[5]).toBe("Ficha 1");
    expect(linhas[2].split(";")[4]).toBe("#A1B2C3");
    expect(linhas[2].split(";")[5]).toBe("Ficha 2 (João)");
    expect(linhas[3].split(";")[4]).toBe("#1234E5");
    expect(linhas[3].split(";")[5]).toBe("Balcão");
    expect(linhas[4].split(";")[5]).toBe("'=1+1");
    expect(linhas[5].split(";")[5]).toBe("'@SOMA(A1)");
    expect(csv).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it("a soma da coluna Total bate com as vendas (conta de centavos exata)", () => {
    const linhas = [linha(), linha({ quantity: 3, unit_price_cents: 1350, total_cents: 4050 })];
    const total = montarCsv(linhas)
      .slice(BOM.length)
      .split("\r\n")
      .slice(1, 3)
      .map((l) => Number(l.split(";")[11].replace(",", ".")))
      .reduce((a, b) => a + b, 0);
    expect(Math.round(total * 100)).toBe(2800 + 4050);
  });

  it("o nome do arquivo diz o período", () => {
    expect(nomeDoArquivo({ de: "2026-11-13", ate: "2026-11-13" })).toBe("vendas-2026-11-13.csv");
    expect(nomeDoArquivo({ de: "2026-11-13", ate: "2026-11-19" })).toBe(
      "vendas-2026-11-13-a-2026-11-19.csv",
    );
  });
});
