"use server";

import type { z } from "zod";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireOwner } from "@/lib/auth/session";
import type { AppSession } from "@/lib/auth/session-state";
import {
  criarConta,
  definirDelegacao,
  entradaDelegacao,
  entradaIdDaConta,
  entradaNovaConta,
  entradaPapel,
  entradaSituacao,
  falhaDeEntrada,
  falhaInterna,
  gerarNovaSenha,
  mudarPapel,
  mudarSituacao,
  type AcaoFalha,
  type ResultadoAcao,
} from "@/lib/donos/acoes";
import { contasDoAuth, type ContasDoAuth } from "@/lib/donos/auth-admin";
import type { MembroDaEquipe } from "@/lib/donos/contratos";
import { MENSAGENS_DONOS } from "@/lib/donos/mensagens";
import { lerDelegacoes, lerEquipe, type EstadoDelegacao } from "@/lib/donos/servidor";
import { createDonosService, rpcDoDono, type DonosService } from "@/lib/donos/servico";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Server Actions da Equipe (D2, só dono). O papel é conferido DUAS vezes (preparação, 11.5): aqui
 * (`requireOwner`: sem sessão redireciona, funcionário recebe "Só o dono pode fazer esta mudança.") e
 * dentro de cada função do banco. A chave secret (Auth admin) só é montada aqui, no servidor, e só para
 * criar a conta de acesso e trocar a senha; o perfil e tudo o mais passam pelo cliente do DONO.
 *
 * A senha provisória sai daqui UMA vez, na resposta da ação, direto para a tela do dono. Não é gravada em
 * lugar nenhum (o Auth guarda só o hash) nem escrita em log.
 */

const CAMINHO = "/dono/equipe";

type Contexto = {
  session: AppSession;
  service: DonosService;
  /** Monta o acesso ao Auth (chave secret) só quando a ação o usa. */
  contas(): ContasDoAuth;
};

function falhaSomenteDono(): AcaoFalha {
  return {
    ok: false,
    codigo: "somente_dono",
    mensagem: MENSAGENS_DONOS.somenteDono,
    rebuscar: false,
  };
}

async function executar<S extends z.ZodType, D>(
  entrada: unknown,
  schema: S,
  fn: (contexto: Contexto, dados: z.output<S>) => Promise<ResultadoAcao<D>>,
): Promise<ResultadoAcao<D>> {
  let session: AppSession;
  try {
    session = await requireOwner(CAMINHO);
  } catch (error) {
    if (error instanceof AccessDeniedError) return falhaSomenteDono();
    throw error; // o redirect do Next e qualquer outro erro seguem subindo
  }
  const analise = schema.safeParse(entrada);
  if (!analise.success) return falhaDeEntrada();

  const supabase = await createSupabaseServerClient();
  try {
    return await fn(
      {
        session,
        service: createDonosService(rpcDoDono(supabase)),
        contas: () => contasDoAuth(createSupabaseAdminClient()),
      },
      analise.data,
    );
  } catch (error) {
    // por exemplo, a chave secret ausente no ambiente: o detalhe vai para o log, a tela recebe o texto geral
    console.error("[equipe] falha inesperada na ação", (error as Error).name);
    return falhaInterna();
  }
}

/** A lista atual das contas, para a tela refazer a leitura depois de cada mudança. */
export async function lerEquipeAction(): Promise<
  { ok: true; membros: MembroDaEquipe[] } | { ok: false; mensagem: string }
> {
  try {
    await requireOwner(CAMINHO);
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      return { ok: false, mensagem: MENSAGENS_DONOS.somenteDono };
    }
    throw error;
  }
  try {
    const r = await lerEquipe();
    if (!r.ok) return { ok: false, mensagem: MENSAGENS_DONOS.somenteDono };
    return { ok: true, membros: r.membros };
  } catch {
    return { ok: false, mensagem: MENSAGENS_DONOS.falhaInterna };
  }
}

export async function criarContaAction(entrada: unknown) {
  return executar(entrada, entradaNovaConta, (c, d) => criarConta(c.service, c.contas(), d));
}

export async function gerarNovaSenhaAction(entrada: unknown) {
  return executar(entrada, entradaIdDaConta, (c, d) => gerarNovaSenha(c.service, c.contas(), d));
}

export async function mudarPapelAction(entrada: unknown) {
  return executar(entrada, entradaPapel, (c, d) => mudarPapel(c.service, d));
}

export async function mudarSituacaoAction(entrada: unknown) {
  return executar(entrada, entradaSituacao, (c, d) => mudarSituacao(c.service, d));
}

/** Estado atual das delegações temporárias do balcão, para a tela sincronizar após mudanças. */
export async function lerDelegacoesAction(): Promise<
  { ok: true; delegacoes: EstadoDelegacao } | { ok: false; mensagem: string }
> {
  try {
    await requireOwner(CAMINHO);
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      return { ok: false, mensagem: MENSAGENS_DONOS.somenteDono };
    }
    throw error;
  }
  try {
    const delegacoes = await lerDelegacoes();
    return { ok: true, delegacoes };
  } catch {
    return { ok: false, mensagem: MENSAGENS_DONOS.falhaInterna };
  }
}

export async function definirDelegacaoAction(entrada: unknown) {
  return executar(entrada, entradaDelegacao, (c, d) => definirDelegacao(c.service, d));
}
