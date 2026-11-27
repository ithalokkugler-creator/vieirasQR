import { describeOpeningTime } from "@/lib/pedidos/mensagens";
import type { OrderingState } from "@/lib/pedidos/contratos";
import { DIAS_DA_SEMANA, type DiaDaSemana, type Faixa, type Horario } from "./contratos";

/**
 * Regras da tela "Funcionamento" (G5, só dono), sem Next nem banco, para testar:
 *   - o horário por dia da semana como a tela edita (uma lista de faixas por dia, dia sem faixa =
 *     fechado) e a conversão de/para o formato do banco (`restaurants.opening_hours`);
 *   - a validação em frase simples, ao lado do dia (o banco confere de novo e é quem manda);
 *   - os atalhos "copiar para todos os dias" e "fechado neste dia";
 *   - a frase do estado atual do cardápio ("Agora o cardápio está aceitando pedidos" ou "fechado
 *     porque: ...").
 */

export const MAX_FAIXAS_POR_DIA = 3;

export const ROTULO_DO_DIA: Record<DiaDaSemana, string> = {
  mon: "Segunda-feira",
  tue: "Terça-feira",
  wed: "Quarta-feira",
  thu: "Quinta-feira",
  fri: "Sexta-feira",
  sat: "Sábado",
  sun: "Domingo",
};

/** Horário em edição: cada dia tem de 0 a 3 faixas; sem faixa = fechado neste dia. */
export type DiasEditaveis = Record<DiaDaSemana, Faixa[]>;

export type HorarioEmEdicao = {
  /** "livre" = sem restrição de horário (o cardápio aceita pedidos o dia todo). */
  modo: "livre" | "horarios";
  dias: DiasEditaveis;
};

export const FAIXA_PADRAO: Faixa = { open: "18:00", close: "23:00" };

function diasVazios(): DiasEditaveis {
  return { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
}

function diasComTudoAberto(): DiasEditaveis {
  const dias = diasVazios();
  for (const dia of DIAS_DA_SEMANA) dias[dia] = [{ ...FAIXA_PADRAO }];
  return dias;
}

/** Do que o banco guarda para o que a tela edita. Nulo (ou vazio) = sem restrição. */
export function horarioParaEdicao(horario: Horario | null): HorarioEmEdicao {
  const dias = diasVazios();
  let algumDia = false;
  for (const dia of DIAS_DA_SEMANA) {
    const faixas = horario?.[dia] ?? [];
    dias[dia] = faixas.map((f) => ({ open: f.open, close: f.close }));
    if (faixas.length > 0) algumDia = true;
  }
  return algumDia
    ? { modo: "horarios", dias }
    : // Sem restrição: se a pessoa escolher "só nestes horários", a tela já oferece um exemplo.
      { modo: "livre", dias: diasComTudoAberto() };
}

/** Os dois horários são o mesmo? (ignora a ordem das chaves e dos dias fechados) */
export function mesmoHorario(a: Horario | null, b: Horario | null): boolean {
  const normal = (h: Horario | null) =>
    h === null
      ? "livre"
      : DIAS_DA_SEMANA.map((d) => (h[d] ?? []).map((f) => `${f.open}-${f.close}`).join(",")).join(
          "|",
        );
  return normal(a) === normal(b);
}

const HORA = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function minutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + m;
}

/** Um intervalo na linha do tempo da semana (em minutos); passar da meia-noite continua no dia seguinte. */
function intervalo(f: Faixa): [number, number] {
  const inicio = minutos(f.open);
  const fim = minutos(f.close);
  return [inicio, fim > inicio ? fim : fim + 24 * 60];
}

/** Erro de uma faixa (frase simples), ou nulo se está certa. */
export function erroDaFaixa(f: Faixa): string | null {
  if (!HORA.test(f.open) || !HORA.test(f.close)) {
    return "Coloque a hora de abrir e a de fechar.";
  }
  if (f.open === f.close) return "A hora de abrir e a de fechar não podem ser iguais.";
  return null;
}

export type ErrosDoHorario = {
  /** Frase ao lado do dia. */
  dias: Partial<Record<DiaDaSemana, string>>;
  /** Frase geral (nenhum dia aberto). */
  geral: string | null;
};

export type ResultadoDaValidacao =
  { ok: true; horario: Horario | null } | ({ ok: false } & ErrosDoHorario);

export const AVISO_SEM_DIAS =
  "Marque pelo menos um dia aberto. Para parar os pedidos, desligue “Aceitar pedidos pelo celular”.";

/** Confere o que a tela montou e devolve o formato do banco (dias fechados ficam sem chave). */
export function validarHorario(edicao: HorarioEmEdicao): ResultadoDaValidacao {
  if (edicao.modo === "livre") return { ok: true, horario: null };

  const erros: ErrosDoHorario = { dias: {}, geral: null };
  const horario: Horario = {};
  let algumDia = false;

  for (const dia of DIAS_DA_SEMANA) {
    const faixas = edicao.dias[dia];
    if (faixas.length === 0) continue;
    algumDia = true;
    if (faixas.length > MAX_FAIXAS_POR_DIA) {
      erros.dias[dia] = `Use no máximo ${MAX_FAIXAS_POR_DIA} horários por dia.`;
      continue;
    }
    const erroDeFaixa = faixas.map(erroDaFaixa).find((e) => e !== null);
    if (erroDeFaixa) {
      erros.dias[dia] = erroDeFaixa;
      continue;
    }
    const ordenadas = [...faixas].sort((a, b) => intervalo(a)[0] - intervalo(b)[0]);
    const seCruzam = ordenadas.some((f, i) => {
      const proxima = ordenadas[i + 1];
      return proxima !== undefined && intervalo(f)[1] > intervalo(proxima)[0];
    });
    if (seCruzam) {
      erros.dias[dia] =
        "Os horários deste dia se misturam. Ajuste para um não começar antes de o outro terminar.";
      continue;
    }
    horario[dia] = ordenadas.map((f) => ({ open: f.open, close: f.close }));
  }

  if (!algumDia) erros.geral = AVISO_SEM_DIAS;
  if (erros.geral || Object.keys(erros.dias).length > 0) return { ok: false, ...erros };
  return { ok: true, horario };
}

/** Atalho "copiar para todos os dias": as faixas de `de` valem para a semana toda. */
export function copiarParaTodosOsDias(dias: DiasEditaveis, de: DiaDaSemana): DiasEditaveis {
  const novo = diasVazios();
  for (const dia of DIAS_DA_SEMANA) novo[dia] = dias[de].map((f) => ({ ...f }));
  return novo;
}

/** Atalho "fechado neste dia". */
export function fecharDia(dias: DiasEditaveis, dia: DiaDaSemana): DiasEditaveis {
  return { ...dias, [dia]: [] };
}

/** "Abrir neste dia": volta com uma faixa de exemplo (ou a mesma do dia anterior, se existir). */
export function abrirDia(dias: DiasEditaveis, dia: DiaDaSemana): DiasEditaveis {
  if (dias[dia].length > 0) return dias;
  return { ...dias, [dia]: [{ ...FAIXA_PADRAO }] };
}

export function adicionarFaixa(dias: DiasEditaveis, dia: DiaDaSemana): DiasEditaveis {
  const atuais = dias[dia];
  if (atuais.length >= MAX_FAIXAS_POR_DIA) return dias;
  // Um exemplo para a pessoa só ajustar; se ele se misturar com outro, a validação avisa.
  const nova: Faixa = atuais.length === 0 ? { ...FAIXA_PADRAO } : { open: "12:00", close: "15:00" };
  return { ...dias, [dia]: [...atuais, nova] };
}

export function removerFaixa(dias: DiasEditaveis, dia: DiaDaSemana, indice: number): DiasEditaveis {
  return { ...dias, [dia]: dias[dia].filter((_, i) => i !== indice) };
}

export function mudarFaixa(
  dias: DiasEditaveis,
  dia: DiaDaSemana,
  indice: number,
  campo: keyof Faixa,
  valor: string,
): DiasEditaveis {
  return {
    ...dias,
    [dia]: dias[dia].map((f, i) => (i === indice ? { ...f, [campo]: valor } : f)),
  };
}

/** "18:00 às 23:00" (e "passa da meia-noite" quando fecha no dia seguinte). */
export function descreverFaixa(f: Faixa): string {
  const texto = `${f.open} às ${f.close}`;
  return minutos(f.close) < minutos(f.open) ? `${texto} (já no dia seguinte)` : texto;
}

/** O dia da semana (chave do banco) de um instante, no fuso do restaurante. */
export function diaDaSemanaEm(instante: Date, fuso: string): DiaDaSemana {
  const nome = new Intl.DateTimeFormat("en-US", { timeZone: fuso, weekday: "short" }).format(
    instante,
  );
  const mapa: Record<string, DiaDaSemana> = {
    Mon: "mon",
    Tue: "tue",
    Wed: "wed",
    Thu: "thu",
    Fri: "fri",
    Sat: "sat",
    Sun: "sun",
  };
  return mapa[nome] ?? "mon";
}

// ---------------------------------------------------------------------------------------
// O estado de agora, em uma frase
// ---------------------------------------------------------------------------------------
function horaNoFuso(iso: string, fuso: string): string | null {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(data);
}

export type EstadoEmFrase = {
  aceitando: boolean;
  /** "Agora o cardápio está aceitando pedidos." ou "Agora o cardápio está fechado porque: ..." */
  frase: string;
};

/**
 * O estado que o CLIENTE enxerga agora (o mesmo `ordering_state` do banco, que o painel traz no
 * retrato), em português simples. Cada motivo diz o que fazer.
 */
export function estadoEmFrase(
  estado: OrderingState | null | undefined,
  fusoDoRestaurante: string,
  agora: Date,
): EstadoEmFrase | null {
  if (!estado) return null;
  if (estado.accepting) {
    return { aceitando: true, frase: "Agora o cardápio está aceitando pedidos." };
  }
  const prefixo = "Agora o cardápio está fechado porque:";
  switch (estado.reason) {
    case "desligado":
      return {
        aceitando: false,
        frase: `${prefixo} “Aceitar pedidos pelo celular” está desligado.`,
      };
    case "pausado": {
      const ate = estado.paused_until
        ? horaNoFuso(estado.paused_until, estado.timezone ?? fusoDoRestaurante)
        : null;
      return {
        aceitando: false,
        frase: `${prefixo} o balcão pausou os pedidos${ate ? ` até ${ate}` : ""}.`,
      };
    }
    case "fora_do_horario": {
      const abre = estado.next_open_at
        ? describeOpeningTime(estado.next_open_at, estado.timezone ?? fusoDoRestaurante, agora)
        : null;
      return {
        aceitando: false,
        frase: `${prefixo} está fora do horário${abre ? ` (abre ${abre})` : ""}.`,
      };
    }
    case "painel_offline":
      return {
        aceitando: false,
        frase: `${prefixo} nenhum computador do balcão está com o turno iniciado.`,
      };
    case "mesa_bloqueada":
      return { aceitando: false, frase: `${prefixo} esta mesa está bloqueada.` };
  }
}

export const EFEITO_DE_DESLIGAR = "Os clientes vão ver: No momento, peça direto com o atendente.";
