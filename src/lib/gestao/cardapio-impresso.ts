import { formatBRL, formatPercent } from "@/lib/format";
import type { CategoriaDaGestao } from "./cardapio";

/**
 * Montagem do cardápio IMPRESSO (seção 7, G1, e seção 15.1): a página A4 que vale como o cardápio
 * físico que vários estados e municípios exigem. Sempre gerada do cadastro, a mesma fonte do celular
 * (preços e nomes não existem em dois lugares), então nunca diverge do digital. Pura (sem Next nem
 * banco), para testar.
 *
 * Decisão sobre as bebidas ESGOTADAS: entram TODAS as bebidas do cadastro, as que acabaram agora
 * também, e a folha NÃO as marca. Esgotado é um estado de minutos (o papel dura semanas): marcar a
 * bebida na folha a deixaria errada em uma hora, e o cardápio físico existe para mostrar o que a casa
 * oferece e por quanto. Quem quiser uma cópia "de hoje" liga "Marcar as esgotadas agora" (a marca
 * ESGOTADO em texto, legível em preto e branco).
 */

export type BebidaImpressa = {
  id: string;
  nome: string;
  descricao: string | null;
  precoCentavos: number;
  /** "R$ 14,00" */
  preco: string;
  contemAlcool: boolean;
  /** Só é verdadeiro se a folha foi pedida com "Marcar as esgotadas agora". */
  esgotada: boolean;
};

export type CategoriaImpressa = {
  id: string;
  nome: string;
  /** Tem bebida alcoólica: leva "para maiores de 18 anos" ao lado do nome. */
  avisoDeIdade: boolean;
  bebidas: BebidaImpressa[];
};

export type CardapioImpresso = {
  restaurante: string;
  categorias: CategoriaImpressa[];
  /** "18/11/2026", no fuso do restaurante. */
  atualizadoEm: string;
  /** "Taxa de serviço de 10% (opcional) não incluída nos preços." ou nulo se não há taxa. */
  linhaDaTaxa: string | null;
  /** Alguma bebida da folha leva álcool: a folha traz o aviso da lei. */
  temAlcool: boolean;
  marcouEsgotadas: boolean;
  totalDeBebidas: number;
};

export const AVISO_DE_ALCOOL =
  "Venda de bebida alcoólica proibida para menores de 18 anos. Se beber, não dirija.";

/** "18/11/2026" no fuso do restaurante (a data muda à meia-noite de lá, não à do servidor). */
export function dataNoFuso(instante: Date, fuso: string): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: fuso,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(instante);
  } catch {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(instante);
  }
}

export function montarCardapioImpresso(entrada: {
  restaurante: string;
  categorias: CategoriaDaGestao[];
  taxaDeServicoPercentual: number;
  agora: Date;
  fuso: string;
  marcarEsgotadas?: boolean;
}): CardapioImpresso {
  const marcar = entrada.marcarEsgotadas ?? false;
  const categorias = entrada.categorias
    .filter((c) => c.bebidas.length > 0) // categoria vazia não aparece (o celular também a esconde)
    .map<CategoriaImpressa>((c) => ({
      id: c.id,
      nome: c.nome,
      avisoDeIdade: c.bebidas.some((b) => b.contemAlcool),
      bebidas: c.bebidas.map<BebidaImpressa>((b) => ({
        id: b.id,
        nome: b.nome,
        descricao: b.descricao?.trim() ? b.descricao.trim() : null,
        precoCentavos: b.precoCentavos,
        preco: formatBRL(b.precoCentavos),
        contemAlcool: b.contemAlcool,
        esgotada: marcar && !b.disponivel,
      })),
    }));

  const taxa = entrada.taxaDeServicoPercentual;
  return {
    restaurante: entrada.restaurante,
    categorias,
    atualizadoEm: dataNoFuso(entrada.agora, entrada.fuso),
    linhaDaTaxa:
      taxa > 0
        ? `Taxa de serviço de ${formatPercent(taxa)}% (opcional) não incluída nos preços.`
        : null,
    temAlcool: categorias.some((c) => c.avisoDeIdade),
    marcouEsgotadas: marcar,
    totalDeBebidas: categorias.reduce((soma, c) => soma + c.bebidas.length, 0),
  };
}
