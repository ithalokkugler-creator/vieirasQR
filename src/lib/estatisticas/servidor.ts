import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  resultadoDaPlanilhaSchema,
  resultadoDoRelatorioSchema,
  type CodigoDeRecusa,
  type LinhaDaPlanilha,
  type Relatorio,
} from "./contratos";
import { diaDeOperacao, type DataISO, type Periodo } from "./periodo";

/**
 * Leituras das estatísticas no SERVIDOR, com o cliente Supabase do USUÁRIO (cookies de sessão, chave
 * publishable): quem confere que é o dono é a função do banco (e a página, e o proxy). Nunca usa a chave
 * secret. Erro de banco, de rede ou resposta fora do contrato LANÇA (a tela mostra "não foi possível");
 * recusa de negócio ({ ok: false, code }) volta como valor.
 */

export class EstatisticasInternalError extends Error {
  constructor(contexto: string) {
    super(`estatísticas: ${contexto}`);
    this.name = "EstatisticasInternalError";
  }
}

export type Recusa = { ok: false; code: CodigoDeRecusa };

/** O fuso e a virada do dia de operação do restaurante, e o dia de operação de "agora". */
export type DiaAtual = { fuso: string; virada: string; hoje: DataISO };

export async function lerDiaAtual(
  client?: SupabaseClient<Database>,
  agora: Date = new Date(),
): Promise<DiaAtual> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("restaurants")
    .select("timezone, business_day_cutoff")
    .limit(1)
    .single();
  if (error) {
    console.error(`[estatisticas] leitura do restaurante: erro do banco (${error.code})`);
    throw new EstatisticasInternalError("não foi possível ler o fuso do restaurante");
  }
  return {
    fuso: data.timezone,
    virada: data.business_day_cutoff,
    hoje: diaDeOperacao(agora, data.timezone, data.business_day_cutoff),
  };
}

export async function lerRelatorio(
  periodo: Periodo,
  client?: SupabaseClient<Database>,
): Promise<Relatorio | Recusa> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("stats_report", {
    p_from: periodo.de,
    p_to: periodo.ate,
  });
  if (error) {
    console.error(`[estatisticas] stats_report: erro do banco (${error.code})`);
    throw new EstatisticasInternalError("o banco não respondeu");
  }
  const resultado = resultadoDoRelatorioSchema.safeParse(data);
  if (!resultado.success) {
    console.error("[estatisticas] stats_report: resposta fora do contrato");
    throw new EstatisticasInternalError("resposta fora do contrato");
  }
  return resultado.data;
}

export async function lerLinhasDaPlanilha(
  periodo: Periodo,
  client?: SupabaseClient<Database>,
): Promise<{ ok: true; rows: LinhaDaPlanilha[] } | Recusa> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("stats_export", {
    p_from: periodo.de,
    p_to: periodo.ate,
  });
  if (error) {
    console.error(`[estatisticas] stats_export: erro do banco (${error.code})`);
    throw new EstatisticasInternalError("o banco não respondeu");
  }
  const resultado = resultadoDaPlanilhaSchema.safeParse(data);
  if (!resultado.success) {
    console.error("[estatisticas] stats_export: resposta fora do contrato");
    throw new EstatisticasInternalError("resposta fora do contrato");
  }
  return resultado.data;
}
