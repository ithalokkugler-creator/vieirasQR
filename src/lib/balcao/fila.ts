import type { PanelMissingReport, PanelOrder, PanelServiceCall } from "./contratos";
import { faixaDeEspera, type FaixaDeEspera } from "./deteccao";
import { parseInstante } from "./relogio";
import { TEXTOS_BALCAO } from "./mensagens";

/**
 * Apresentação da fila do balcão (S1) em funções puras: agrupamento e ordem, rótulos de tempo,
 * resumo das bebidas e as regras do teclado. Nada aqui lê relógio nem DOM: o "agora" e o alvo da
 * tecla entram por parâmetro, então tudo se testa sem navegador (fila.test.ts).
 */

// ---------------------------------------------------------------------------------------
// Agrupamento e ordem
// ---------------------------------------------------------------------------------------
type ComData = { created_at: string; daily_number?: number };

/** Mais antigo primeiro (criação; empate pelo número do dia). Não altera a lista de entrada. */
export function maisAntigoPrimeiro<T extends ComData>(lista: readonly T[]): T[] {
  return [...lista].sort((a, b) => {
    const diferenca = parseInstante(a.created_at) - parseInstante(b.created_at);
    if (diferenca !== 0 && !Number.isNaN(diferenca)) return diferenca;
    return (a.daily_number ?? 0) - (b.daily_number ?? 0);
  });
}

export type FilaAgrupada = { novos: PanelOrder[]; emPreparo: PanelOrder[] };

/** NOVOS (pendentes) e EM PREPARO, o mais antigo no topo de cada grupo. */
export function agruparFila(orders: readonly PanelOrder[]): FilaAgrupada {
  return {
    novos: maisAntigoPrimeiro(orders.filter((o) => o.status === "pending")),
    emPreparo: maisAntigoPrimeiro(orders.filter((o) => o.status === "preparing")),
  };
}

/** Os chamados abertos, o mais antigo primeiro (entram no topo da fila). */
export function ordenarChamados(calls: readonly PanelServiceCall[]): PanelServiceCall[] {
  return maisAntigoPrimeiro(calls);
}

/** Os avisos de item faltante/errado abertos, o mais antigo primeiro. */
export function ordenarFaltas(reports: readonly PanelMissingReport[]): PanelMissingReport[] {
  return maisAntigoPrimeiro(reports);
}

/** Ordem em que as setas percorrem a fila: NOVOS de cima a baixo e depois EM PREPARO. */
export function ordemDeNavegacao(grupos: FilaAgrupada): string[] {
  return [...grupos.novos, ...grupos.emPreparo].map((o) => o.public_id);
}

// ---------------------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------------------
export function minutosDeEspera(esperaS: number): number {
  return Math.floor(Math.max(0, esperaS) / 60);
}

/** "12 min", "1 h", "1 h 05 min": usado em "há ..." e em "comanda aberta há ...". */
export function duracaoCurta(minutos: number): string {
  const m = Math.max(0, Math.floor(minutos));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const resto = m % 60;
  return resto === 0 ? `${h} h` : `${h} h ${String(resto).padStart(2, "0")} min`;
}

/** "agora" no primeiro minuto, depois "há 4 min". */
export function rotuloDeTempo(minutos: number): string {
  return minutos < 1 ? "agora" : `há ${duracaoCurta(minutos)}`;
}

/** O texto da espera junto da faixa: "há 2 min", "há 4 min · atenção", "há 7 min · ATRASADO". */
export function rotuloDeEspera(minutos: number, faixa: FaixaDeEspera): string {
  const base = rotuloDeTempo(minutos);
  if (faixa === "atrasado") return `${base} · ATRASADO`;
  if (faixa === "atencao") return `${base} · atenção`;
  return base;
}

const FAIXAS: readonly FaixaDeEspera[] = ["normal", "atencao", "atrasado"];

/**
 * Espera e faixa num número só (minutos * 3 + faixa): um valor simples para o `useSyncExternalStore`
 * comparar, de modo que o cartão só se redesenha quando o minuto ou a faixa mudam (não a cada
 * segundo). O código -1 quer dizer "ainda sem relógio".
 */
export function codificarEspera(esperaS: number, warnAfterS: number, lateAfterS: number): number {
  const faixa = faixaDeEspera(esperaS, warnAfterS, lateAfterS);
  return minutosDeEspera(esperaS) * 3 + FAIXAS.indexOf(faixa);
}

export function decodificarEspera(codigo: number): { minutos: number; faixa: FaixaDeEspera } {
  if (codigo < 0) return { minutos: 0, faixa: "normal" };
  return { minutos: Math.floor(codigo / 3), faixa: FAIXAS[codigo % 3] };
}

/** Tempo médio de entrega para o resumo do turno: "4 min", "1 min 30 s" ou "—" sem entregas. */
export function tempoMedioTexto(segundos: number | null): string {
  if (segundos === null || !Number.isFinite(segundos) || segundos < 0) return "—";
  const total = Math.round(segundos);
  if (total < 60) return `${total} s`;
  const minutos = Math.floor(total / 60);
  const resto = total % 60;
  if (minutos >= 60) return duracaoCurta(minutos);
  return resto === 0 ? `${minutos} min` : `${minutos} min ${String(resto).padStart(2, "0")} s`;
}

/** "21:47" no fuso do restaurante. */
export function horaNoFuso(ms: number, timeZone: string): string {
  const opcoes: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  };
  try {
    return new Intl.DateTimeFormat("pt-BR", { ...opcoes, timeZone }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat("pt-BR", opcoes).format(new Date(ms));
  }
}

// ---------------------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------------------
export type LinhaDeBebida = { quantity: number; name: string };

/** As primeiras bebidas do pedido e quantas ficaram de fora. */
export function resumoDeBebidas(
  items: readonly LinhaDeBebida[],
  limite = 4,
): { linhas: LinhaDeBebida[]; restantes: number } {
  const linhas = items.slice(0, limite).map((i) => ({ quantity: i.quantity, name: i.name }));
  return { linhas, restantes: Math.max(0, items.length - linhas.length) };
}

/** "Mesa 0 · TESTE" visível como tal; pedidos lançados pelo balcão levam o selo próprio. */
export function etiquetaDeOrigem(source: PanelOrder["source"]): string | null {
  if (source === "test") return "TESTE";
  if (source === "staff") return "lançado pelo balcão";
  return null;
}

/** Texto do botão principal do detalhe: começar o preparo ou entregar (modo simples: direto entregar). */
export function rotuloDoAvanco(status: PanelOrder["status"], simpleMode: boolean): string {
  return status === "pending" && !simpleMode
    ? TEXTOS_BALCAO.comecarPreparo
    : TEXTOS_BALCAO.marcarEntregue;
}

export function rotuloDoChamado(kind: PanelServiceCall["kind"]): string {
  return kind === "bill" ? "QUERO A CONTA" : "CHAMANDO ATENDENTE";
}

export function rotuloDaFalta(reason: PanelMissingReport["reason"]): string {
  return reason === "wrong_item" ? "VEIO ERRADO" : "FALTOU BEBIDA";
}

export function etiquetaDaFicha(
  tabNumber?: number | null,
  tabLabel?: string | null,
): string | null {
  if (tabNumber == null) return null;
  const apelido = tabLabel?.trim();
  return apelido ? `Ficha ${tabNumber} · ${apelido}` : `Ficha ${tabNumber}`;
}

// ---------------------------------------------------------------------------------------
// Teclado: setas percorrem a fila, Enter avança o selecionado
// ---------------------------------------------------------------------------------------
export type AlvoDeTecla = {
  /** campo de texto, área de texto, lista de escolha ou texto editável: o teclado é da pessoa */
  editavel: boolean;
  /** botão, link ou outro controle: o Enter dele é dele */
  interativo: boolean;
  /** o alvo é o cartão da fila; `selecionado` diz se é o pedido aberto agora */
  cartaoDaFila: { selecionado: boolean } | null;
};

export type EntradaDeTecla = {
  key: string;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  repeticao: boolean;
  alvo: AlvoDeTecla;
  /** há uma folha (diálogo) aberta */
  dialogoAberto: boolean;
};

export type AcaoDeTecla = "anterior" | "proximo" | "avancar" | "limpar" | "esgotados" | null;

/**
 * O que uma tecla faz na tela de pedidos. Nunca dispara em campo de texto, com diálogo aberto ou
 * com Ctrl, Alt ou Meta. O Enter num botão qualquer é do botão; no cartão da fila só avança se o
 * cartão é o selecionado (senão o clique nativo o seleciona). Enter, Escape e E segurados não repetem.
 */
export function decidirTecla(entrada: EntradaDeTecla): AcaoDeTecla {
  if (entrada.dialogoAberto || entrada.alvo.editavel) return null;
  if (entrada.ctrl || entrada.alt || entrada.meta) return null;
  if (entrada.key === "ArrowUp") return "anterior";
  if (entrada.key === "ArrowDown") return "proximo";
  if (entrada.key === "Escape") return entrada.repeticao ? null : "limpar";
  if (entrada.key === "e" || entrada.key === "E") return entrada.repeticao ? null : "esgotados";
  if (entrada.key === "Enter") {
    if (entrada.repeticao) return null;
    if (entrada.alvo.cartaoDaFila) return entrada.alvo.cartaoDaFila.selecionado ? "avancar" : null;
    return entrada.alvo.interativo ? null : "avancar";
  }
  return null;
}

/**
 * Para onde a seta leva a seleção. Sem seleção, qualquer seta escolhe o primeiro da fila; nas
 * pontas fica onde está (a fila não dá a volta).
 */
export function proximaSelecao(
  ordem: readonly string[],
  atual: string | null,
  acao: "anterior" | "proximo",
): string | null {
  if (ordem.length === 0) return null;
  const indice = atual === null ? -1 : ordem.indexOf(atual);
  if (indice === -1) return ordem[0];
  const alvo = acao === "proximo" ? indice + 1 : indice - 1;
  return ordem[Math.min(ordem.length - 1, Math.max(0, alvo))];
}

/**
 * Qual pedido fica selecionado logo após entregar ou recusar `concluidoId`: o próximo da fila
 * (ou o anterior se ele era o último), ou `null` quando a fila esvazia.
 */
export function proximoDepoisDeConcluir(
  ordem: readonly string[],
  concluidoId: string,
): string | null {
  const indice = ordem.indexOf(concluidoId);
  const restantes = ordem.filter((id) => id !== concluidoId);
  if (restantes.length === 0) return null;
  if (indice === -1) return restantes[0];
  return restantes[Math.min(indice, restantes.length - 1)];
}
