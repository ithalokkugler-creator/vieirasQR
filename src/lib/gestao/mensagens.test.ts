import { describe, expect, it } from "vitest";
import { CODIGOS_RECUSA, type RecusaGestao } from "./contratos";
import { MENSAGENS_SUCESSO, mensagemDaRecusa, recusaPedeRebusca } from "./mensagens";

const recusa = (code: RecusaGestao["code"], extra: Partial<RecusaGestao> = {}): RecusaGestao => ({
  ok: false,
  code,
  ...extra,
});

describe("mensagens de recusa", () => {
  it("todo código tem uma frase em português simples (sem código técnico nem termo de banco)", () => {
    for (const code of CODIGOS_RECUSA) {
      for (const contexto of ["bebida", "categoria", "geral"] as const) {
        const texto = mensagemDaRecusa(recusa(code, { products: 2, open_orders: 2 }), contexto);
        expect(texto, code).toMatch(/[.!?]$/);
        expect(texto, code).not.toMatch(/_|RLS|jsonb|uuid|erro do banco|function|code/i);
        expect(texto.length, code).toBeGreaterThan(10);
      }
    }
  });

  it("a frase do preço é a da preparação ('Coloque o preço da bebida')", () => {
    expect(mensagemDaRecusa(recusa("preco_invalido"))).toMatch(/^Coloque o preço da bebida/);
  });

  it("nome vazio, longo e repetido mudam com o assunto (bebida ou categoria)", () => {
    expect(mensagemDaRecusa(recusa("nome_vazio"), "bebida")).toBe("Escreva o nome da bebida.");
    expect(mensagemDaRecusa(recusa("nome_vazio"), "categoria")).toBe(
      "Escreva o nome da categoria.",
    );
    expect(mensagemDaRecusa(recusa("nome_longo"), "bebida")).toContain("40");
    expect(mensagemDaRecusa(recusa("nome_longo"), "categoria")).toContain("30");
    expect(mensagemDaRecusa(recusa("nome_repetido"), "categoria")).toContain("categoria");
    expect(mensagemDaRecusa(recusa("nome_repetido"), "bebida")).toContain("bebida");
  });

  it("os limites citados nas frases são os do banco (descrição 80, aviso 80, crédito 200)", () => {
    expect(mensagemDaRecusa(recusa("descricao_longa"))).toContain("80");
    expect(mensagemDaRecusa(recusa("aviso_longo"))).toContain("80");
    expect(mensagemDaRecusa(recusa("credito_longo"))).toContain("200");
  });

  it("singular e plural: categoria com bebidas e mesa com pedidos", () => {
    expect(mensagemDaRecusa(recusa("categoria_com_bebidas", { products: 1 }))).toContain(
      "1 bebida.",
    );
    expect(mensagemDaRecusa(recusa("categoria_com_bebidas", { products: 3 }))).toContain(
      "3 bebidas.",
    );
    expect(mensagemDaRecusa(recusa("pedidos_abertos", { open_orders: 1 }))).toContain(
      "1 pedido em aberto",
    );
    expect(mensagemDaRecusa(recusa("pedidos_abertos", { open_orders: 2 }))).toContain(
      "2 pedidos em aberto",
    );
  });

  it("pede para a tela se atualizar só quando ela estava desatualizada", () => {
    for (const code of [
      "nao_encontrado",
      "lista_desatualizada",
      "categoria_invalida",
      "categoria_com_bebidas",
      "pedidos_abertos",
      "acesso_nao_liberado",
    ] as const) {
      expect(recusaPedeRebusca(code), code).toBe(true);
    }
    for (const code of [
      "nome_vazio",
      "preco_invalido",
      "somente_dono",
      "sem_permissao",
      "aviso_longo",
    ] as const) {
      expect(recusaPedeRebusca(code), code).toBe(false);
    }
  });
});

describe("mensagens de sucesso", () => {
  it("o interruptor mostra só 'Salvo.'; o QR novo avisa que o impresso parou", () => {
    expect(MENSAGENS_SUCESSO.salvo).toBe("Salvo.");
    expect(MENSAGENS_SUCESSO.qrNovo(12)).toContain("Mesa 12");
    expect(MENSAGENS_SUCESSO.qrNovo(12)).toContain("parou de funcionar");
    expect(MENSAGENS_SUCESSO.lugaresSalvos(3, 1)).toBe("Mesa 3: 1 lugar.");
    expect(MENSAGENS_SUCESSO.lugaresSalvos(3, 6)).toBe("Mesa 3: 6 lugares.");
  });
});
