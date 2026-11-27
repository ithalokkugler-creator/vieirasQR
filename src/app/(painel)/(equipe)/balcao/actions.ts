"use server";

import type { z } from "zod";
import {
  avancarPedido,
  bloquearMesa,
  criarFichaManual,
  criarPedidoDeTeste,
  desfazerEntrega,
  editarItensDoPedido,
  entradaAvancar,
  entradaBloquearMesa,
  entradaChamado,
  entradaCriarFichaManual,
  entradaEditarItensDoPedido,
  entradaFecharFicha,
  entradaFecharMesa,
  entradaJuntarFichas,
  entradaLancarPedido,
  entradaPausar,
  entradaPedido,
  entradaRecusar,
  entradaRenomearFicha,
  entradaResolverFalta,
  falhaDeEntrada,
  fecharFicha,
  fecharMesa,
  juntarFichas,
  lancarPedido,
  marcarVisto,
  pausarPedidos,
  recusarPedido,
  renomearFicha,
  resolverChamado,
  resolverFaltaItem,
  type ResultadoAcao,
} from "@/lib/balcao/acoes";
import { createBalcaoService, rpcDoUsuario, type BalcaoService } from "@/lib/balcao/servico";
import { requireStaff } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Server Actions do painel do balcão. Todas seguem o mesmo roteiro:
 *   1. `requireStaff()`: só funcionário ativo (sem sessão redireciona; a função do banco confere de
 *      novo, dentro dela, que quem chama é funcionário ativo do restaurante da linha);
 *   2. entrada validada com Zod (a tela nunca é confiável; ids são uuid, listas têm teto);
 *   3. cliente Supabase do USUÁRIO (cookies): `handled_by`, `resolved_by` e `closed_by` vêm de
 *      auth.uid() dentro das funções, e a chave secret nem tem permissão de executá-las;
 *   4. devolvem um `ResultadoAcao` tipado com a mensagem pronta (nada de erro cru na tela).
 *
 * O Next despacha Server Actions uma por vez por aba; a leitura do painel e o batimento NÃO passam
 * por aqui (vão direto do navegador ao Supabase), então uma ação lenta nunca atrasa o batimento.
 */

async function comServico<S extends z.ZodType, D>(
  entrada: unknown,
  schema: S,
  executar: (service: BalcaoService, dados: z.output<S>) => Promise<ResultadoAcao<D>>,
): Promise<ResultadoAcao<D>> {
  await requireStaff("/balcao");
  const analise = schema.safeParse(entrada);
  if (!analise.success) return falhaDeEntrada();
  const supabase = await createSupabaseServerClient();
  return executar(createBalcaoService(rpcDoUsuario(supabase)), analise.data);
}

export async function avancarPedidoAction(entrada: unknown) {
  return comServico(entrada, entradaAvancar, (s, d) => avancarPedido(s, d));
}

export async function marcarVistoAction(entrada: unknown) {
  return comServico(entrada, entradaPedido, (s, d) => marcarVisto(s, d));
}

export async function recusarPedidoAction(entrada: unknown) {
  return comServico(entrada, entradaRecusar, (s, d) => recusarPedido(s, d));
}

export async function desfazerEntregaAction(entrada: unknown) {
  return comServico(entrada, entradaPedido, (s, d) => desfazerEntrega(s, d));
}

export async function resolverChamadoAction(entrada: unknown) {
  return comServico(entrada, entradaChamado, (s, d) => resolverChamado(s, d));
}

export async function fecharMesaAction(entrada: unknown) {
  return comServico(entrada, entradaFecharMesa, (s, d) => fecharMesa(s, d));
}

export async function bloquearMesaAction(entrada: unknown) {
  return comServico(entrada, entradaBloquearMesa, (s, d) => bloquearMesa(s, d));
}

export async function pausarPedidosAction(entrada: unknown) {
  return comServico(entrada, entradaPausar, (s, d) => pausarPedidos(s, d));
}

export async function lancarPedidoAction(entrada: unknown) {
  return comServico(entrada, entradaLancarPedido, (s, d) => lancarPedido(s, d));
}

export async function criarPedidoDeTesteAction() {
  await requireStaff("/balcao");
  const supabase = await createSupabaseServerClient();
  return criarPedidoDeTeste(createBalcaoService(rpcDoUsuario(supabase)));
}

export async function fecharFichaAction(entrada: unknown) {
  return comServico(entrada, entradaFecharFicha, (s, d) => fecharFicha(s, d));
}

export async function renomearFichaAction(entrada: unknown) {
  return comServico(entrada, entradaRenomearFicha, (s, d) => renomearFicha(s, d));
}

export async function juntarFichasAction(entrada: unknown) {
  return comServico(entrada, entradaJuntarFichas, (s, d) => juntarFichas(s, d));
}

export async function criarFichaManualAction(entrada: unknown) {
  return comServico(entrada, entradaCriarFichaManual, (s, d) => criarFichaManual(s, d));
}

export async function resolverFaltaItemAction(entrada: unknown) {
  return comServico(entrada, entradaResolverFalta, (s, d) => resolverFaltaItem(s, d));
}

export async function editarItensDoPedidoAction(entrada: unknown) {
  return comServico(entrada, entradaEditarItensDoPedido, (s, d) => editarItensDoPedido(s, d));
}
