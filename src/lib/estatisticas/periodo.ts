/**
 * Período das estatísticas (D1): dias de OPERAÇÃO, inclusivos, escritos como "AAAA-MM-DD".
 *
 * Tudo aqui é puro (sem relógio nem Next): quem chama passa o "agora". Um bar passa da meia-noite, então
 * o dia de operação vira na hora configurada do restaurante (padrão 05:00): à 1h de sábado ainda é
 * sexta (preparação, seções 8 e 12.4). É a mesma regra do banco (`private.business_day_of`).
 */

export type DataISO = string;

export type Periodo = { de: DataISO; ate: DataISO };

export type Atalho = "hoje" | "7-dias" | "30-dias" | "datas";

/** O mesmo teto do banco (`stats_report` recusa mais de 366 dias). */
export const LIMITE_DE_DIAS = 366;

const DIA_EM_MS = 86_400_000;
const PADRAO: Exclude<Atalho, "datas" | "hoje"> = "7-dias";

/** Dias de cada atalho (contando o último dia). */
const DIAS_DO_ATALHO = { hoje: 1, "7-dias": 7, "30-dias": 30 } as const;

export const ROTULO_DO_ATALHO: Record<Atalho, string> = {
  hoje: "Hoje",
  "7-dias": "7 dias",
  "30-dias": "30 dias",
  datas: "Escolher datas",
};

function emMs(iso: DataISO): number {
  const [a, m, d] = iso.split("-").map(Number);
  return Date.UTC(a, m - 1, d);
}

function deMs(ms: number): DataISO {
  return new Date(ms).toISOString().slice(0, 10);
}

/** "2026-11-19" de verdade (existe no calendário). Recusa "2026-02-30" e qualquer outro formato. */
export function ehDataISO(valor: unknown): valor is DataISO {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  return deMs(emMs(valor)) === valor;
}

export function somarDias(iso: DataISO, dias: number): DataISO {
  return deMs(emMs(iso) + dias * DIA_EM_MS);
}

/** Quantos dias tem o período, contando os dois lados: de 13 a 14 são 2. */
export function diasDoPeriodo(p: Periodo): number {
  return Math.round((emMs(p.ate) - emMs(p.de)) / DIA_EM_MS) + 1;
}

/** Cada dia do período, em ordem. */
export function diasDe(p: Periodo): DataISO[] {
  return Array.from({ length: diasDoPeriodo(p) }, (_, i) => somarDias(p.de, i));
}

/** "05:00" ou "05:00:00" -> minutos desde a meia-noite (300). Valor inválido vira 0 (sem virada). */
export function minutosDaVirada(virada: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(virada);
  if (!m) return 0;
  const minutos = Number(m[1]) * 60 + Number(m[2]);
  return minutos >= 0 && minutos < 1440 ? minutos : 0;
}

/**
 * O dia de operação de um instante: a data no fuso do restaurante, menos a virada.
 *   2026-11-14 01:00 em São Paulo, virada 05:00 -> "2026-11-13"
 *   2026-11-14 05:00                           -> "2026-11-14"
 */
export function diaDeOperacao(agora: Date, fuso: string, virada: string): DataISO {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(agora);
  const campo = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "0";
  const data = `${campo("year")}-${campo("month")}-${campo("day")}`;
  const minutosDoRelogio = Number(campo("hour")) * 60 + Number(campo("minute"));
  return minutosDoRelogio < minutosDaVirada(virada) ? somarDias(data, -1) : data;
}

/** O período de um atalho, terminando em `hoje` (o dia de operação atual). */
export function periodoDoAtalho(atalho: Exclude<Atalho, "datas">, hoje: DataISO): Periodo {
  return { de: somarDias(hoje, 1 - DIAS_DO_ATALHO[atalho]), ate: hoje };
}

/** O período de mesma duração que termina no dia antes do começo (o "vs. anterior"). */
export function periodoAnterior(p: Periodo): Periodo {
  const dias = diasDoPeriodo(p);
  return { de: somarDias(p.de, -dias), ate: somarDias(p.de, -1) };
}

/** Qual botão acender: o atalho que dá exatamente este período, ou "datas". */
export function atalhoDoPeriodo(p: Periodo, hoje: DataISO): Atalho {
  for (const atalho of ["hoje", "7-dias", "30-dias"] as const) {
    const esperado = periodoDoAtalho(atalho, hoje);
    if (esperado.de === p.de && esperado.ate === p.ate) return atalho;
  }
  return "datas";
}

export type PeriodoLido = {
  periodo: Periodo;
  atalho: Atalho;
  /** Texto para o dono quando o endereço trazia datas que não servem (o padrão foi usado no lugar). */
  aviso: string | null;
};

type ParametroDeUrl = string | string[] | undefined;
const primeiro = (v: ParametroDeUrl) => (Array.isArray(v) ? v[0] : v);

/**
 * Lê `?de=AAAA-MM-DD&ate=AAAA-MM-DD`. Sem nenhum dos dois: últimos 7 dias. Com um só, ou com datas
 * que não existem, ao contrário, no futuro ou além de 366 dias: usa os 7 dias e AVISA (nada de erro
 * seco nem de tela vazia).
 */
export function lerPeriodoDaUrl(
  params: { de?: ParametroDeUrl; ate?: ParametroDeUrl },
  hoje: DataISO,
): PeriodoLido {
  const de = primeiro(params.de);
  const ate = primeiro(params.ate);
  const padrao = periodoDoAtalho(PADRAO, hoje);
  const comPadrao = (aviso: string | null): PeriodoLido => ({
    periodo: padrao,
    atalho: PADRAO,
    aviso,
  });

  if (de === undefined && ate === undefined) return comPadrao(null);

  const aviso = "As datas do endereço não servem. Mostrando os últimos 7 dias.";
  // Só uma das datas: vale como um dia só (de = ate).
  const inicio = de ?? ate;
  const fim = ate ?? de;
  if (!ehDataISO(inicio) || !ehDataISO(fim)) return comPadrao(aviso);
  if (inicio > fim || fim > hoje) return comPadrao(aviso);
  const periodo = { de: inicio, ate: fim };
  if (diasDoPeriodo(periodo) > LIMITE_DE_DIAS) {
    return comPadrao("O período pode ter no máximo 366 dias. Mostrando os últimos 7 dias.");
  }
  return { periodo, atalho: atalhoDoPeriodo(periodo, hoje), aviso: null };
}

/** O endereço de uma tela com este período: `/dono?de=...&ate=...`. */
export function enderecoDoPeriodo(caminho: string, p: Periodo): string {
  return `${caminho}?de=${p.de}&ate=${p.ate}`;
}

function curta(iso: DataISO): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** "Hoje (19/11)", "13/11 a 19/11" ou "19/11". */
export function rotuloDoPeriodo(p: Periodo, hoje: DataISO): string {
  if (p.de === p.ate) return p.ate === hoje ? `Hoje (${curta(p.ate)})` : curta(p.ate);
  return `${curta(p.de)} a ${curta(p.ate)}`;
}
