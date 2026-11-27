import { z } from "zod";
import { LIMITES_DONOS, type Papel } from "./contratos";
import { MENSAGENS_DONOS } from "./mensagens";

/**
 * Validação dos formulários do dono (nova conta e configurações). Lógica pura, sem Next nem banco: a MESMA
 * função confere a tela (erro ao lado do campo) e a ação do servidor (a tela nunca é confiável). Os
 * limites de verdade são os do banco (migração 20261120110000); aqui só se recusa cedo o que ele recusaria.
 */

// ---------------------------------------------------------------------------------------
// Nova conta
// ---------------------------------------------------------------------------------------
export type NovaContaEmEdicao = { nome: string; email: string; papel: Papel };
export type ErrosDaNovaConta = Partial<Record<"nome" | "email" | "papel", string>>;
export type NovaContaValida = { nome: string; email: string; papel: Papel };

const emailSchema = z.email();

export function validarNovaConta(
  entrada: NovaContaEmEdicao,
): { ok: true; valores: NovaContaValida } | { ok: false; erros: ErrosDaNovaConta } {
  const erros: ErrosDaNovaConta = {};
  const nome = entrada.nome.trim().replace(/\s+/g, " ");
  const email = entrada.email.trim().toLowerCase();

  if (nome.length === 0) erros.nome = MENSAGENS_DONOS.nomeVazio;
  else if (nome.length > LIMITES_DONOS.nome) erros.nome = MENSAGENS_DONOS.nomeLongo;

  if (email.length > 254 || !emailSchema.safeParse(email).success) {
    erros.email = MENSAGENS_DONOS.emailInvalido;
  }
  if (entrada.papel !== "owner" && entrada.papel !== "staff") {
    erros.papel = MENSAGENS_DONOS.papelInvalido;
  }
  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return { ok: true, valores: { nome, email, papel: entrada.papel } };
}

// ---------------------------------------------------------------------------------------
// Configurações
// ---------------------------------------------------------------------------------------
/** O que o banco guarda (restaurants), já com os nomes da tela. */
export type ConfiguracoesDoBar = {
  nome: string;
  /** "HH:MM" */
  virada: string;
  atencaoSegundos: number;
  atrasoSegundos: number;
  modoSimples: boolean;
};

/** O que a pessoa digita: minutos como TEXTO (campo vazio é um estado válido de edição). */
export type ConfiguracoesEmEdicao = {
  nome: string;
  virada: string;
  atencaoMinutos: string;
  atrasoMinutos: string;
  modoSimples: boolean;
};

export type ErrosDasConfiguracoes = Partial<
  Record<"nome" | "virada" | "atencao" | "atraso", string>
>;

export type ConfiguracoesValidas = {
  nome: string;
  virada: string;
  atencaoSegundos: number;
  atrasoSegundos: number;
  modoSimples: boolean;
};

export function configuracoesParaEdicao(c: ConfiguracoesDoBar): ConfiguracoesEmEdicao {
  return {
    nome: c.nome,
    virada: c.virada,
    atencaoMinutos: String(Math.round(c.atencaoSegundos / 60)),
    atrasoMinutos: String(Math.round(c.atrasoSegundos / 60)),
    modoSimples: c.modoSimples,
  };
}

/** "05:00:00" (coluna `time` do Postgres) ou "05:00" -> "05:00". */
export function horaDaVirada(valor: string): string {
  return valor.slice(0, 5);
}

/** Só dígitos, de 1 a 4. Devolve o número, ou nulo se não for um número inteiro de minutos. */
export function lerMinutos(texto: string): number | null {
  const limpo = texto.trim();
  return /^\d{1,4}$/.test(limpo) ? Number(limpo) : null;
}

export function validarConfiguracoes(
  e: ConfiguracoesEmEdicao,
): { ok: true; valores: ConfiguracoesValidas } | { ok: false; erros: ErrosDasConfiguracoes } {
  const erros: ErrosDasConfiguracoes = {};
  const nome = e.nome.trim().replace(/\s+/g, " ");
  if (nome.length === 0) erros.nome = MENSAGENS_DONOS.nomeDoBarVazio;
  else if (nome.length > LIMITES_DONOS.nomeDoBar) erros.nome = MENSAGENS_DONOS.nomeDoBarLongo;

  const hora = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(e.virada);
  const viradaEmMinutos = hora ? Number(hora[1]) * 60 + Number(hora[2]) : null;
  if (viradaEmMinutos === null || viradaEmMinutos > LIMITES_DONOS.viradaMaxHora * 60) {
    erros.virada = MENSAGENS_DONOS.viradaInvalida;
  }

  const atencao = lerMinutos(e.atencaoMinutos);
  const atraso = lerMinutos(e.atrasoMinutos);
  if (atencao === null) erros.atencao = MENSAGENS_DONOS.numeroInvalido;
  else if (atencao < LIMITES_DONOS.atencaoMinMin || atencao > LIMITES_DONOS.atencaoMaxMin) {
    erros.atencao = MENSAGENS_DONOS.atencaoInvalida;
  }
  if (atraso === null) erros.atraso = MENSAGENS_DONOS.numeroInvalido;
  else if (atraso < LIMITES_DONOS.atrasoMinMin || atraso > LIMITES_DONOS.atrasoMaxMin) {
    erros.atraso = MENSAGENS_DONOS.atrasoInvalido;
  } else if (atencao !== null && !erros.atencao && atraso <= atencao) {
    erros.atraso = MENSAGENS_DONOS.atrasoMenorQueAtencao;
  }

  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return {
    ok: true,
    valores: {
      nome,
      virada: e.virada,
      atencaoSegundos: atencao! * 60,
      atrasoSegundos: atraso! * 60,
      modoSimples: e.modoSimples,
    },
  };
}

export function mesmaConfiguracao(a: ConfiguracoesDoBar, b: ConfiguracoesValidas): boolean {
  return (
    a.nome === b.nome &&
    horaDaVirada(a.virada) === b.virada &&
    a.atencaoSegundos === b.atencaoSegundos &&
    a.atrasoSegundos === b.atrasoSegundos &&
    a.modoSimples === b.modoSimples
  );
}

/** As horas que a tela oferece para a virada do dia: 00:00 a 12:00 (mais a que já estiver gravada). */
export function opcoesDeVirada(atual: string): string[] {
  const horas: string[] = [];
  for (let h = 0; h <= LIMITES_DONOS.viradaMaxHora; h++) {
    horas.push(`${String(h).padStart(2, "0")}:00`);
  }
  const atualCurta = horaDaVirada(atual);
  if (!horas.includes(atualCurta)) horas.push(atualCurta);
  return horas.sort();
}

/** Frase do exemplo da virada do dia: "Das 00:00 às 05:00 ainda é o dia anterior." */
export function fraseDaVirada(virada: string): string {
  const hora = horaDaVirada(virada);
  if (hora === "00:00") {
    return "O dia começa à meia-noite: não há pedidos que contem para o dia anterior.";
  }
  return `Pedidos feitos de 00:00 até as ${hora} contam como o dia anterior (uma venda à 1h de sábado conta na sexta).`;
}
