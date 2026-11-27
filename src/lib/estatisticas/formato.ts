import { formatPercent } from "@/lib/format";

/**
 * Textos e contas de apresentação das estatísticas (sem Next, sem banco): duração em linguagem de
 * balcão, comparação com o período anterior e nomes dos dias e das origens.
 */

/**
 * "4 min 20 s", "45 s", "1 h 05 min". Nulo (sem dado) vira "—".
 *   formatarDuracao(260) -> "4 min 20 s"      formatarDuracao(240) -> "4 min"
 */
export function formatarDuracao(segundos: number | null): string {
  if (segundos === null) return "—";
  const total = Math.max(0, Math.round(segundos));
  if (total < 60) return `${total} s`;
  if (total < 3600) {
    const min = Math.floor(total / 60);
    const seg = total % 60;
    return seg === 0 ? `${min} min` : `${min} min ${seg} s`;
  }
  const h = Math.floor(total / 3600);
  const min = Math.floor((total % 3600) / 60);
  return `${h} h ${String(min).padStart(2, "0")} min`;
}

export type Comparacao = {
  /** "subiu" ou "caiu" em relação ao período anterior; "igual"; "sem-base" quando antes era 0. */
  direcao: "subiu" | "caiu" | "igual" | "sem-base";
  /** Para o texto: "▲ 12% vs. anterior", "▼ 30 s", "igual ao anterior", "sem comparação". */
  texto: string;
  /** Se a mudança foi boa: para os tempos, cair é bom. Nulo quando não há o que julgar. */
  boa: boolean | null;
};

/** Comparação de uma quantidade ou valor (mais é melhor): bebidas, vendas e pedidos. */
export function compararQuantidade(atual: number, anterior: number): Comparacao {
  if (anterior === 0 && atual === 0) {
    return { direcao: "igual", texto: "sem movimento nos dois períodos", boa: null };
  }
  if (anterior === 0)
    return { direcao: "sem-base", texto: "sem comparação (antes era 0)", boa: null };
  if (atual === anterior)
    return { direcao: "igual", texto: "igual ao período anterior", boa: null };
  const percentual = Math.round(((atual - anterior) / anterior) * 100);
  const subiu = atual > anterior;
  // Uma variação de menos de 1% ainda é uma mudança: "menos de 1%" em vez de "0%".
  const numero = Math.abs(percentual) === 0 ? "menos de 1" : formatPercent(Math.abs(percentual));
  return {
    direcao: subiu ? "subiu" : "caiu",
    texto: `${subiu ? "▲" : "▼"} ${numero}% vs. anterior`,
    boa: subiu,
  };
}

/** Comparação de um tempo (menos é melhor): "▼ 30 s (melhorou)". */
export function compararTempo(atual: number | null, anterior: number | null): Comparacao {
  if (atual === null || anterior === null) {
    return { direcao: "sem-base", texto: "sem comparação", boa: null };
  }
  const diferenca = atual - anterior;
  if (diferenca === 0) return { direcao: "igual", texto: "igual ao período anterior", boa: null };
  const caiu = diferenca < 0;
  return {
    direcao: caiu ? "caiu" : "subiu",
    texto: `${caiu ? "▼" : "▲"} ${formatarDuracao(Math.abs(diferenca))} (${caiu ? "melhorou" : "piorou"})`,
    boa: caiu,
  };
}

/** Dias da semana do Postgres (domingo = 0). */
export const DIAS_DA_SEMANA_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;
export const DIAS_DA_SEMANA_LONGOS = [
  "domingo",
  "segunda",
  "terça",
  "quarta",
  "quinta",
  "sexta",
  "sábado",
] as const;

/** Ordem de leitura: segunda a domingo. */
export const ORDEM_DOS_DIAS = [1, 2, 3, 4, 5, 6, 0] as const;

/** "13/11" de "2026-11-13". */
export function diaCurto(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** Dia da semana (0 = domingo) de uma data "AAAA-MM-DD", sem depender do fuso do computador. */
export function diaDaSemanaDe(iso: string): number {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

/** "13h" ou "01h" para o cabeçalho do mapa de calor. */
export const horaCurta = (hora: number) => `${String(hora).padStart(2, "0")}h`;

export const ROTULO_DA_ORIGEM = { qr: "Celular", staff: "Balcão", test: "Teste" } as const;

/** O motivo do cancelamento como o dono lê. */
export function rotuloDoCancelamento(
  por: "client" | "staff" | null,
  motivo: string | null,
): string {
  if (por === "client") return "Cancelado pelo cliente";
  if (motivo) return motivo;
  return "Recusado pelo balcão, sem motivo";
}

/** Barra proporcional: 0 a 100, com um mínimo visível para quem tem valor. */
export function larguraDaBarra(valor: number, maximo: number): number {
  if (maximo <= 0 || valor <= 0) return 0;
  return Math.max(2, Math.round((valor / maximo) * 100));
}

/** Nível 0 a 3 de um valor no mapa de calor (0 = sem pedidos). */
export function nivelDoCalor(valor: number, maximo: number): 0 | 1 | 2 | 3 {
  if (valor <= 0 || maximo <= 0) return 0;
  const razao = valor / maximo;
  if (razao <= 1 / 3) return 1;
  if (razao <= 2 / 3) return 2;
  return 3;
}
