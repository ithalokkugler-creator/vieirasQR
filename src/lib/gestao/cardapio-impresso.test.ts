import { describe, expect, it } from "vitest";
import { formatBRL } from "@/lib/format";
import type { BebidaDaGestao, CategoriaDaGestao } from "./cardapio";
import { AVISO_DE_ALCOOL, dataNoFuso, montarCardapioImpresso } from "./cardapio-impresso";

const bebida = (id: string, nome: string, extra: Partial<BebidaDaGestao> = {}): BebidaDaGestao => ({
  id,
  categoriaId: "c",
  nome,
  descricao: null,
  precoCentavos: 1400,
  fotoMiniaturaUrl: null,
  fotoCheiaUrl: null,
  semFoto: true,
  creditoDaFoto: null,
  origemDaFoto: null,
  disponivel: true,
  contemAlcool: false,
  destaque: false,
  ...extra,
});

const categorias: CategoriaDaGestao[] = [
  {
    id: "c1",
    nome: "Cervejas",
    icone: "beer",
    bebidas: [
      bebida("b1", "Heineken long neck", { descricao: "330 ml, bem gelada", contemAlcool: true }),
      bebida("b2", "Original 600 ml", {
        precoCentavos: 1800,
        disponivel: false,
        contemAlcool: true,
      }),
    ],
  },
  { id: "c2", nome: "Vazia", icone: null, bebidas: [] },
  {
    id: "c3",
    nome: "Águas",
    icone: "water",
    bebidas: [bebida("b3", "Água mineral", { precoCentavos: 500, descricao: "  " })],
  },
];

const agora = new Date("2026-11-19T02:30:00Z"); // 23h30 do dia 18 em São Paulo

function montar(extra: { taxa?: number; marcarEsgotadas?: boolean } = {}) {
  return montarCardapioImpresso({
    restaurante: "Vieiras",
    categorias,
    taxaDeServicoPercentual: extra.taxa ?? 0,
    agora,
    fuso: "America/Sao_Paulo",
    marcarEsgotadas: extra.marcarEsgotadas,
  });
}

describe("montarCardapioImpresso", () => {
  it("traz categorias na ordem do cadastro, sem as vazias, com nome, descrição e preço", () => {
    const c = montar();
    expect(c.restaurante).toBe("Vieiras");
    expect(c.categorias.map((x) => x.nome)).toEqual(["Cervejas", "Águas"]);
    expect(c.categorias[0].bebidas[0]).toMatchObject({
      nome: "Heineken long neck",
      descricao: "330 ml, bem gelada",
      preco: formatBRL(1400),
      contemAlcool: true,
    });
    expect(c.categorias[1].bebidas[0]).toMatchObject({ descricao: null, preco: formatBRL(500) });
    expect(c.totalDeBebidas).toBe(3);
  });

  it("inclui as bebidas esgotadas e NÃO as marca (o papel dura mais que o estoque)", () => {
    const c = montar();
    const original = c.categorias[0].bebidas.find((b) => b.nome === "Original 600 ml");
    expect(original).toBeDefined();
    expect(c.categorias[0].bebidas.every((b) => !b.esgotada)).toBe(true);
    expect(c.marcouEsgotadas).toBe(false);
  });

  it("marca as esgotadas só quando a cópia de hoje pede", () => {
    const c = montar({ marcarEsgotadas: true });
    expect(c.categorias[0].bebidas.map((b) => b.esgotada)).toEqual([false, true]);
    expect(c.marcouEsgotadas).toBe(true);
  });

  it("'para maiores de 18 anos' só na categoria que tem álcool", () => {
    const c = montar();
    expect(c.categorias.map((x) => x.avisoDeIdade)).toEqual([true, false]);
    expect(c.temAlcool).toBe(true);
    expect(AVISO_DE_ALCOOL).toContain("proibida para menores de 18 anos");
  });

  it("linha da taxa de serviço só quando há taxa, igual à do celular", () => {
    expect(montar().linhaDaTaxa).toBeNull();
    expect(montar({ taxa: 10 }).linhaDaTaxa).toBe(
      "Taxa de serviço de 10% (opcional) não incluída nos preços.",
    );
    expect(montar({ taxa: 12.5 }).linhaDaTaxa).toContain("12,5%");
  });

  it("a data é a do restaurante (23h30 de São Paulo ainda é dia 18)", () => {
    expect(montar().atualizadoEm).toBe("18/11/2026");
    expect(dataNoFuso(agora, "UTC")).toBe("19/11/2026");
    expect(dataNoFuso(agora, "Fuso/Que-nao-existe")).toBe("18/11/2026");
  });

  it("sem bebida nenhuma, a folha sai vazia sem quebrar", () => {
    const c = montarCardapioImpresso({
      restaurante: "Vieiras",
      categorias: [],
      taxaDeServicoPercentual: 0,
      agora,
      fuso: "America/Sao_Paulo",
    });
    expect(c.categorias).toEqual([]);
    expect(c.temAlcool).toBe(false);
    expect(c.totalDeBebidas).toBe(0);
  });
});
