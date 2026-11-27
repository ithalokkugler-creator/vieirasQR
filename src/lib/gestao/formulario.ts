import type { BebidaDaGestao } from "./cardapio";
import { LIMITES } from "./contratos";
import { centavosDoPreco, precoValido, textoDoPreco } from "./preco";

/**
 * O formulário "Editar bebida" (G2) sem tela: campos, validação no navegador (frases da seção 10:
 * "Coloque o preço da bebida."), conversão para a entrada das Server Actions, comparação para o
 * aviso de "alterações não salvas" e a ligação de cada recusa do banco ao campo certo. A palavra
 * final é do banco (os mesmos limites são CHECK lá); isto só evita a ida ao servidor à toa.
 */

/** De onde veio a foto (seção 7, G2, item 9). */
export type OrigemDaFoto = "nenhuma" | "propria" | "outra";

/** O crédito gravado para "foto própria" (a bebida não tem coluna só para isso). */
export const CREDITO_FOTO_PROPRIA = "Foto própria";

export type CamposDaBebida = {
  nome: string;
  descricao: string;
  /** Texto mascarado: "R$ 14,00" (ou vazio). */
  preco: string;
  categoriaId: string;
  contemAlcool: boolean;
  destaque: boolean;
  disponivel: boolean;
  origem: OrigemDaFoto;
  origemLink: string;
  origemCredito: string;
};

export type CampoComErro =
  "nome" | "descricao" | "preco" | "categoria" | "origemLink" | "origemCredito";
export type ErrosDaBebida = Partial<Record<CampoComErro, string>>;

export const TEXTOS_DO_FORMULARIO = {
  nomeVazio: "Escreva o nome da bebida.",
  nomeLongo: `O nome aceita até ${LIMITES.nomeBebida} caracteres.`,
  descricaoLonga: `A descrição aceita até ${LIMITES.descricaoBebida} caracteres.`,
  precoVazio: "Coloque o preço da bebida.",
  precoForaDaFaixa: "O preço vai de R$ 0,01 a R$ 5.000,00.",
  categoria: "Escolha a categoria da bebida.",
  linkInvalido: "Coloque o endereço completo da foto, começando por http:// ou https://.",
  creditoLongo: `O crédito aceita até ${LIMITES.creditoFoto} caracteres.`,
} as const;

function origemDeBebida(credito: string | null, link: string | null): OrigemDaFoto {
  if (link) return "outra";
  if (credito === CREDITO_FOTO_PROPRIA) return "propria";
  return credito ? "outra" : "nenhuma";
}

/** Campos de uma bebida que já existe, ou os de uma bebida nova na categoria dada. */
export function camposIniciais(bebida: BebidaDaGestao | null, categoriaId: string): CamposDaBebida {
  if (!bebida) {
    return {
      nome: "",
      descricao: "",
      preco: "",
      categoriaId,
      contemAlcool: false,
      destaque: false,
      disponivel: true,
      origem: "nenhuma",
      origemLink: "",
      origemCredito: "",
    };
  }
  const origem = origemDeBebida(bebida.creditoDaFoto, bebida.origemDaFoto);
  return {
    nome: bebida.nome,
    descricao: bebida.descricao ?? "",
    preco: textoDoPreco(bebida.precoCentavos),
    categoriaId: bebida.categoriaId,
    contemAlcool: bebida.contemAlcool,
    destaque: bebida.destaque,
    disponivel: bebida.disponivel,
    origem,
    origemLink: bebida.origemDaFoto ?? "",
    origemCredito: origem === "outra" ? (bebida.creditoDaFoto ?? "") : "",
  };
}

function linkValido(link: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(link)) return false;
  try {
    new URL(link);
    return link.length <= LIMITES.origemFoto;
  } catch {
    return false;
  }
}

export function validarBebida(campos: CamposDaBebida, categoriasValidas: string[]): ErrosDaBebida {
  const erros: ErrosDaBebida = {};
  const nome = campos.nome.trim();
  if (nome === "") erros.nome = TEXTOS_DO_FORMULARIO.nomeVazio;
  else if (nome.length > LIMITES.nomeBebida) erros.nome = TEXTOS_DO_FORMULARIO.nomeLongo;

  if (campos.descricao.trim().length > LIMITES.descricaoBebida) {
    erros.descricao = TEXTOS_DO_FORMULARIO.descricaoLonga;
  }

  const centavos = centavosDoPreco(campos.preco);
  if (centavos === null) erros.preco = TEXTOS_DO_FORMULARIO.precoVazio;
  else if (!precoValido(centavos)) erros.preco = TEXTOS_DO_FORMULARIO.precoForaDaFaixa;

  if (!categoriasValidas.includes(campos.categoriaId)) {
    erros.categoria = TEXTOS_DO_FORMULARIO.categoria;
  }

  if (campos.origem === "outra") {
    const link = campos.origemLink.trim();
    if (!linkValido(link)) erros.origemLink = TEXTOS_DO_FORMULARIO.linkInvalido;
    if (campos.origemCredito.trim().length > LIMITES.creditoFoto) {
      erros.origemCredito = TEXTOS_DO_FORMULARIO.creditoLongo;
    }
  }
  return erros;
}

/** O que as Server Actions de criar e editar bebida recebem (já validado: o preço existe). */
export function entradaDaBebida(campos: CamposDaBebida) {
  const outra = campos.origem === "outra";
  const credito =
    campos.origem === "propria"
      ? CREDITO_FOTO_PROPRIA
      : outra
        ? campos.origemCredito.trim() || null
        : null;
  return {
    categoriaId: campos.categoriaId,
    nome: campos.nome.trim(),
    descricao: campos.descricao.trim() === "" ? null : campos.descricao.trim(),
    precoCentavos: centavosDoPreco(campos.preco) ?? -1,
    contemAlcool: campos.contemAlcool,
    destaque: campos.destaque,
    disponivel: campos.disponivel,
    creditoDaFoto: credito,
    origemDaFoto: outra ? campos.origemLink.trim() : null,
  };
}

/** Os campos mudaram em relação aos de partida? (decide o aviso de "alterações não salvas") */
export function camposMudaram(atual: CamposDaBebida, inicial: CamposDaBebida): boolean {
  const normal = (c: CamposDaBebida) => ({
    ...c,
    nome: c.nome.trim(),
    descricao: c.descricao.trim(),
    // link e crédito só contam quando a origem os usa
    origemLink: c.origem === "outra" ? c.origemLink.trim() : "",
    origemCredito: c.origem === "outra" ? c.origemCredito.trim() : "",
  });
  return JSON.stringify(normal(atual)) !== JSON.stringify(normal(inicial));
}

/** Em que campo aparece a recusa do banco (nulo = não é de campo: vai para o aviso do formulário). */
export function campoDaRecusa(codigo: string): CampoComErro | null {
  switch (codigo) {
    case "nome_vazio":
    case "nome_longo":
    case "nome_repetido":
      return "nome";
    case "descricao_longa":
      return "descricao";
    case "preco_invalido":
      return "preco";
    case "categoria_invalida":
      return "categoria";
    case "origem_invalida":
      return "origemLink";
    case "credito_longo":
      return "origemCredito";
    default:
      return null;
  }
}
