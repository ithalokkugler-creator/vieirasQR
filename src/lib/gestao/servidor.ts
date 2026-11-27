import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { lerHorario, montarCardapioDaGestao, type CardapioDaGestao } from "./cardapio";
import type { Horario } from "./contratos";

/**
 * Leituras da gestão no SERVIDOR, com o cliente Supabase do USUÁRIO (cookies de sessão, chave
 * publishable): a RLS vale e só o próprio restaurante aparece. Nunca usa a chave secret.
 * Erro de banco LANÇA: a página mostra a mensagem de falha (não há "tela vazia" enganosa).
 */

export type AvisoDoCardapio = { texto: string | null; ativo: boolean };

export type DadosDoCardapio = CardapioDaGestao & { aviso: AvisoDoCardapio };

export async function lerCardapioDaGestao(
  client?: SupabaseClient<Database>,
): Promise<DadosDoCardapio> {
  const supabase = client ?? (await createSupabaseServerClient());
  const [categorias, bebidas, restaurante] = await Promise.all([
    supabase
      .from("categories")
      .select("id, name, icon, sort_order")
      .is("archived_at", null)
      .order("sort_order")
      .order("name"),
    supabase
      .from("products")
      .select(
        "id, category_id, name, description, price_cents, image_thumb_path, image_full_path, image_credit, image_source_url, is_available, is_alcoholic, is_featured, sort_order",
      )
      .is("archived_at", null)
      .order("sort_order")
      .order("name"),
    supabase.from("restaurants").select("notice_text, notice_active").limit(1).maybeSingle(),
  ]);
  if (categorias.error || bebidas.error || restaurante.error) {
    const erro = categorias.error ?? bebidas.error ?? restaurante.error;
    console.error(`[gestao] leitura do cardápio: erro do banco (${erro?.code}): ${erro?.message}`);
    throw new Error("Não foi possível ler o cardápio.");
  }
  const { supabaseUrl } = getPublicEnv();
  return {
    ...montarCardapioDaGestao(categorias.data, bebidas.data, supabaseUrl),
    aviso: {
      texto: restaurante.data?.notice_text ?? null,
      ativo: restaurante.data?.notice_active ?? false,
    },
  };
}

export type MesaDaGestao = {
  id: string;
  numero: number;
  lugares: number;
  ativa: boolean;
  formato: "round" | "square" | "rect";
  token: string;
};

export async function lerMesasDaGestao(client?: SupabaseClient<Database>): Promise<MesaDaGestao[]> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("tables")
    .select("id, number, seats, active, shape, qr_token")
    .eq("is_technical", false)
    .order("number");
  if (error) {
    console.error(`[gestao] leitura das mesas: erro do banco (${error.code}): ${error.message}`);
    throw new Error("Não foi possível ler as mesas.");
  }
  return data.map((m) => ({
    id: m.id,
    numero: m.number,
    lugares: m.seats,
    ativa: m.active,
    formato: m.shape,
    token: m.qr_token,
  }));
}

/** A mesa como a tela da gestão a vê: sem o token do QR (ele só vai para a página de impressão). */
export type MesaDaTela = Omit<MesaDaGestao, "token">;

export function mesaParaATela(mesa: MesaDaGestao): MesaDaTela {
  return {
    id: mesa.id,
    numero: mesa.numero,
    lugares: mesa.lugares,
    ativa: mesa.ativa,
    formato: mesa.formato,
  };
}

export type FuncionamentoDoRestaurante = {
  aceitaPedidos: boolean;
  /** Nulo = sem restrição de horário (sempre aberto). */
  horario: Horario | null;
  fuso: string;
};

export async function lerFuncionamento(
  client?: SupabaseClient<Database>,
): Promise<FuncionamentoDoRestaurante> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("restaurants")
    .select("ordering_enabled, opening_hours, timezone")
    .limit(1)
    .single();
  if (error) {
    console.error(
      `[gestao] leitura do funcionamento: erro do banco (${error.code}): ${error.message}`,
    );
    throw new Error("Não foi possível ler o funcionamento.");
  }
  return {
    aceitaPedidos: data.ordering_enabled,
    horario: lerHorario(data.opening_hours),
    fuso: data.timezone,
  };
}

export type MesaDePrevia = { numero: number; token: string };

/**
 * A mesa ativa de menor número, para "Ver como o cliente vê" (G1): abre o cardápio de verdade daquela
 * mesa numa moldura de celular. Nulo se não houver mesa ativa ou se a leitura falhar (o botão some;
 * nada mais depende disso).
 */
export async function lerMesaDePrevia(
  client?: SupabaseClient<Database>,
): Promise<MesaDePrevia | null> {
  try {
    const supabase = client ?? (await createSupabaseServerClient());
    const { data, error } = await supabase
      .from("tables")
      .select("number, qr_token")
      .eq("is_technical", false)
      .eq("active", true)
      .order("number")
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return { numero: data.number, token: data.qr_token };
  } catch {
    return null;
  }
}

export type RestauranteParaImpressao = {
  nome: string;
  taxaDeServicoPercentual: number;
  fuso: string;
};

/** Nome, taxa de serviço e fuso: o que o cardápio impresso e a plaquinha do QR precisam do restaurante. */
export async function lerRestauranteParaImpressao(
  client?: SupabaseClient<Database>,
): Promise<RestauranteParaImpressao> {
  const supabase = client ?? (await createSupabaseServerClient());
  const { data, error } = await supabase
    .from("restaurants")
    .select("name, service_fee_percent, timezone")
    .limit(1)
    .single();
  if (error) {
    console.error(
      `[gestao] leitura do restaurante: erro do banco (${error.code}): ${error.message}`,
    );
    throw new Error("Não foi possível ler os dados do restaurante.");
  }
  return {
    nome: data.name,
    taxaDeServicoPercentual: Number(data.service_fee_percent),
    fuso: data.timezone,
  };
}
