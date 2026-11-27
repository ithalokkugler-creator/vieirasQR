"use server";

import { updateTag } from "next/cache";
import type { z } from "zod";
import { canAccessMenu, canAccessTablesQr } from "@/lib/auth/access";
import { requireStaff } from "@/lib/auth/session";
import type { AppSession } from "@/lib/auth/session-state";
import {
  aceitarPedidos,
  alterarDisponibilidade,
  alterarLugares,
  apagarBebida,
  apagarCategoria,
  ativarMesa,
  criarBebida,
  criarCategoria,
  criarMesa,
  definirFoto,
  editarBebida,
  editarCategoria,
  entradaAceitarPedidos,
  entradaAtivarMesa,
  entradaAviso,
  entradaCriarBebida,
  entradaCriarCategoria,
  entradaCriarMesa,
  entradaDefinirFoto,
  entradaDisponibilidade,
  entradaEditarBebida,
  entradaEditarCategoria,
  entradaHorario,
  entradaIdDaBebida,
  entradaIdDaCategoria,
  entradaIdDaMesa,
  entradaLugares,
  entradaOrdemDasBebidas,
  entradaOrdemDasCategorias,
  falhaDeEntrada,
  gerarNovoQr,
  ordenarBebidas,
  ordenarCategorias,
  removerFoto,
  salvarAviso,
  salvarHorario,
  type AcaoFalha,
  type ResultadoAcao,
} from "@/lib/gestao/acoes";
import { MENSAGENS_GESTAO } from "@/lib/gestao/mensagens";
import { createGestaoService, rpcDoUsuario, type GestaoService } from "@/lib/gestao/servico";
import {
  lerCardapioDaGestao,
  lerMesasDaGestao,
  mesaParaATela,
  type DadosDoCardapio,
  type MesaDaTela,
} from "@/lib/gestao/servidor";
import type { ArmazenamentoLike } from "@/lib/gestao/foto";
import { menuTag } from "@/lib/pedidos/tags";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Server Actions da gestão. Todas seguem o mesmo roteiro:
 *   1. `requireStaff()`: só funcionário ativo (sem sessão redireciona). As ações do dono conferem
 *      também o papel e devolvem "Só o dono pode fazer esta mudança." ao funcionário; a função do
 *      banco confere de novo, dentro dela (a regra de verdade está no banco, esta é a primeira
 *      barreira, com mensagem);
 *   2. entrada validada com Zod (a tela nunca é confiável; ids são uuid, listas têm teto);
 *   3. cliente Supabase do USUÁRIO (cookies): a auditoria grava quem fez, a RLS e o Storage valem,
 *      e a chave secret nem tem permissão de executar as funções;
 *   4. devolvem um `ResultadoAcao` tipado com a mensagem pronta (nada de erro cru na tela);
 *   5. se algo que o CLIENTE vê mudou (bebida, categoria, aviso, foto), `updateTag(menuTag(id))`:
 *      o cardápio em cache (`getMenu`) expira na hora e o próximo cliente já vê a mudança
 *      (`updateTag` só existe em Server Action). A etiqueta usa o restaurante da SESSÃO.
 */

const CAMINHO = "/gestao/cardapio";

type Contexto = {
  session: AppSession;
  service: GestaoService;
  storage: ArmazenamentoLike;
};

function falhaSomenteDono(): AcaoFalha {
  return {
    ok: false,
    codigo: "somente_dono",
    mensagem: MENSAGENS_GESTAO.somenteDono,
    rebuscar: false,
  };
}

function falhaAcessoNaoLiberado(): AcaoFalha {
  return {
    ok: false,
    codigo: "acesso_nao_liberado",
    mensagem: MENSAGENS_GESTAO.acessoNaoLiberado,
    rebuscar: false,
  };
}

type EscopoGestao = "staff" | "menu" | "tables_qr" | "owner";

async function executar<S extends z.ZodType, D>(
  entrada: unknown,
  schema: S,
  opcoes: { escopo: EscopoGestao; invalidaCardapio?: boolean },
  fn: (contexto: Contexto, dados: z.output<S>) => Promise<ResultadoAcao<D>>,
): Promise<ResultadoAcao<D>> {
  const session = await requireStaff(CAMINHO);
  if (opcoes.escopo === "owner" && session.profile.role !== "owner") return falhaSomenteDono();
  if (opcoes.escopo === "menu" && !canAccessMenu(session)) return falhaAcessoNaoLiberado();
  if (opcoes.escopo === "tables_qr" && !canAccessTablesQr(session)) {
    return falhaAcessoNaoLiberado();
  }
  const analise = schema.safeParse(entrada);
  if (!analise.success) return falhaDeEntrada();

  const supabase = await createSupabaseServerClient();
  const resultado = await fn(
    {
      session,
      service: createGestaoService(rpcDoUsuario(supabase)),
      storage: supabase.storage,
    },
    analise.data,
  );
  if (
    opcoes.invalidaCardapio &&
    ((resultado.ok && resultado.mudou) || (!resultado.ok && resultado.rebuscar))
  ) {
    updateTag(menuTag(session.restaurant.id));
  }
  return resultado;
}

const cardapio = { escopo: "menu", invalidaCardapio: true } as const;
const disponibilidade = { escopo: "staff", invalidaCardapio: true } as const;
const mesas = { escopo: "tables_qr" } as const;
const dono = { escopo: "owner" } as const;

// ---- leitura ------------------------------------------------------------------------------
/**
 * O cardápio atual, para a tela G1 refazer a lista depois de cada mudança (e quando uma recusa diz
 * que a tela estava desatualizada). Leitura com a sessão do usuário: a RLS vale.
 */
export async function lerCardapioDaGestaoAction(): Promise<
  { ok: true; dados: DadosDoCardapio } | { ok: false; mensagem: string }
> {
  const session = await requireStaff(CAMINHO);
  if (!canAccessMenu(session)) {
    return { ok: false, mensagem: MENSAGENS_GESTAO.acessoNaoLiberado };
  }
  try {
    return { ok: true, dados: await lerCardapioDaGestao() };
  } catch {
    // O detalhe já foi para o log do servidor (servidor.ts).
    return { ok: false, mensagem: MENSAGENS_GESTAO.falhaLeitura };
  }
}

/** As mesas atuais (sem o token do QR), para a tela G3 refazer a lista depois de cada mudança. */
export async function lerMesasDaGestaoAction(): Promise<
  { ok: true; mesas: MesaDaTela[] } | { ok: false; mensagem: string }
> {
  const session = await requireStaff("/gestao/mesas");
  if (!canAccessTablesQr(session)) {
    return { ok: false, mensagem: MENSAGENS_GESTAO.acessoNaoLiberado };
  }
  try {
    return { ok: true, mesas: (await lerMesasDaGestao()).map(mesaParaATela) };
  } catch {
    return { ok: false, mensagem: MENSAGENS_GESTAO.falhaLeituraMesas };
  }
}

// ---- categorias -----------------------------------------------------------------------
export async function criarCategoriaAction(entrada: unknown) {
  return executar(entrada, entradaCriarCategoria, cardapio, (c, d) => criarCategoria(c.service, d));
}
export async function editarCategoriaAction(entrada: unknown) {
  return executar(entrada, entradaEditarCategoria, cardapio, (c, d) =>
    editarCategoria(c.service, d),
  );
}
export async function ordenarCategoriasAction(entrada: unknown) {
  return executar(entrada, entradaOrdemDasCategorias, cardapio, (c, d) =>
    ordenarCategorias(c.service, d),
  );
}
export async function apagarCategoriaAction(entrada: unknown) {
  return executar(entrada, entradaIdDaCategoria, cardapio, (c, d) => apagarCategoria(c.service, d));
}

// ---- bebidas ----------------------------------------------------------------------------
export async function criarBebidaAction(entrada: unknown) {
  return executar(entrada, entradaCriarBebida, cardapio, (c, d) => criarBebida(c.service, d));
}
export async function editarBebidaAction(entrada: unknown) {
  return executar(entrada, entradaEditarBebida, cardapio, (c, d) => editarBebida(c.service, d));
}
export async function apagarBebidaAction(entrada: unknown) {
  return executar(entrada, entradaIdDaBebida, cardapio, (c, d) => apagarBebida(c.service, d));
}
export async function ordenarBebidasAction(entrada: unknown) {
  return executar(entrada, entradaOrdemDasBebidas, cardapio, (c, d) =>
    ordenarBebidas(c.service, d),
  );
}
export async function alterarDisponibilidadeDaBebidaAction(entrada: unknown) {
  return executar(entrada, entradaDisponibilidade, disponibilidade, (c, d) =>
    alterarDisponibilidade(c.service, d),
  );
}
/** Depois de o navegador enviar a miniatura e a foto cheia ao Storage. */
export async function definirFotoDaBebidaAction(entrada: unknown) {
  return executar(entrada, entradaDefinirFoto, cardapio, (c, d) =>
    definirFoto(c.service, c.storage, c.session.restaurant.id, d),
  );
}
export async function removerFotoDaBebidaAction(entrada: unknown) {
  return executar(entrada, entradaIdDaBebida, cardapio, (c, d) =>
    removerFoto(c.service, c.storage, d),
  );
}

// ---- aviso do topo (gestão do cardápio) -------------------------------------------------------
export async function salvarAvisoAction(entrada: unknown) {
  return executar(entrada, entradaAviso, cardapio, (c, d) => salvarAviso(c.service, d));
}

// ---- mesas e QR codes (gestão de mesas/QR) ----------------------------------------------------
export async function criarMesaAction(entrada: unknown) {
  return executar(entrada, entradaCriarMesa, mesas, (c, d) => criarMesa(c.service, d));
}
export async function alterarLugaresAction(entrada: unknown) {
  return executar(entrada, entradaLugares, mesas, (c, d) => alterarLugares(c.service, d));
}
export async function ativarMesaAction(entrada: unknown) {
  return executar(entrada, entradaAtivarMesa, mesas, (c, d) => ativarMesa(c.service, d));
}
export async function gerarNovoQrAction(entrada: unknown) {
  return executar(entrada, entradaIdDaMesa, mesas, (c, d) => gerarNovoQr(c.service, d));
}

// ---- funcionamento (dono) --------------------------------------------------------------------
export async function aceitarPedidosAction(entrada: unknown) {
  return executar(entrada, entradaAceitarPedidos, dono, (c, d) => aceitarPedidos(c.service, d));
}
export async function salvarHorarioAction(entrada: unknown) {
  return executar(entrada, entradaHorario, dono, (c, d) => salvarHorario(c.service, d));
}
