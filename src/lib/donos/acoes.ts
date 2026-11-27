import { z } from "zod";
import type { AcaoFalha, AcaoOk, ResultadoAcao } from "@/lib/balcao/acoes";
import type { ContasDoAuth } from "./auth-admin";
import { DELEGATION_AREAS, PAPEIS, type DelegationArea, type RecusaDonos } from "./contratos";
import { validarConfiguracoes, validarNovaConta } from "./formularios";
import {
  MENSAGENS_DONOS,
  MENSAGENS_SUCESSO_DONOS,
  mensagemDaRecusaDonos,
  recusaDonosPedeRebusca,
} from "./mensagens";
import { gerarSenhaProvisoria } from "./senha";
import type { DonosService } from "./servico";

export type { AcaoFalha, AcaoOk, ResultadoAcao };

/**
 * Lógica das ações da equipe e das configurações, SEM Next: cada função recebe o serviço (e, para criar
 * conta e gerar senha, o acesso ao Auth) já montado e devolve um `ResultadoAcao` tipado com a mensagem
 * pronta para a tela, no mesmo padrão de src/lib/gestao/acoes.ts. As Server Actions de verdade
 * (src/app/(painel)/dono/equipe/actions.ts e configuracoes/actions.ts) só fazem: exigir DONO ativo
 * (`requireOwner`), validar a entrada com os schemas daqui, montar os clientes e chamar uma destas funções.
 */

// ---------------------------------------------------------------------------------------
// Entrada das ações (validada com Zod no servidor: a tela nunca é confiável)
// ---------------------------------------------------------------------------------------
const uuid = z.guid();
const texto = (max: number) => z.string().max(max);

export const entradaNovaConta = z.object({
  nome: texto(300),
  email: texto(400),
  papel: z.enum(PAPEIS),
});
export const entradaIdDaConta = z.object({ id: uuid });
export const entradaPapel = z.object({ id: uuid, papel: z.enum(PAPEIS) });
export const entradaSituacao = z.object({ id: uuid, ativa: z.boolean() });
export const entradaConfiguracoes = z.object({
  nome: texto(300),
  virada: texto(10),
  atencaoMinutos: z.number().int().min(0).max(100_000),
  atrasoMinutos: z.number().int().min(0).max(100_000),
  modoSimples: z.boolean(),
});
export const entradaDelegacao = z.object({
  area: z.enum(DELEGATION_AREAS),
  liberado: z.boolean(),
  duracaoMinutos: z.union([z.literal(60), z.literal(240), z.null()]).optional(),
});

// ---------------------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------------------
export function falhaInterna(): AcaoFalha {
  return {
    ok: false,
    codigo: "erro_interno",
    mensagem: MENSAGENS_DONOS.falhaInterna,
    rebuscar: false,
  };
}

export function falhaDeEntrada(): AcaoFalha {
  return {
    ok: false,
    codigo: "entrada_invalida",
    mensagem: MENSAGENS_DONOS.entradaInvalida,
    rebuscar: true,
  };
}

function falhaDeRecusa(recusa: RecusaDonos): AcaoFalha {
  const falha: AcaoFalha = {
    ok: false,
    codigo: recusa.code,
    mensagem: mensagemDaRecusaDonos(recusa.code),
    rebuscar: recusaDonosPedeRebusca(recusa.code),
  };
  if (recusa.code === "sem_permissao") falha.sessaoEncerrada = true;
  return falha;
}

const ok = <D = undefined>(mensagem: string | null, mudou: boolean, dados?: D): AcaoOk<D> => ({
  ok: true,
  mensagem,
  mudou,
  dados: dados as D,
});

/** Qualquer coisa que a função lance (erro interno do serviço, rede) vira a mensagem genérica. */
async function protegido<D>(fn: () => Promise<ResultadoAcao<D>>): Promise<ResultadoAcao<D>> {
  try {
    return await fn();
  } catch {
    // O detalhe já foi para o log do servidor (servico.ts, auth-admin.ts); a tela só recebe o texto geral.
    return falhaInterna();
  }
}

type Entrada<S extends z.ZodType> = z.infer<S>;

// ---------------------------------------------------------------------------------------
// Equipe
// ---------------------------------------------------------------------------------------
export type ContaComSenha = {
  id: string;
  nome: string;
  /** Mostrada UMA vez, na tela, para o dono copiar. Nunca vai para log nem para cache. */
  senha: string;
  email?: string;
  papel?: "owner" | "staff";
};

/**
 * Nova conta: 1) valida nome, e-mail e papel (antes de tocar no Auth); 2) cria a conta de acesso no
 * Auth com uma senha provisória; 3) cria o perfil pela função do banco (que confere de novo que quem
 * chama é dono ativo). Se o perfil não nascer, a conta do Auth é desfeita para não sobrar conta sem perfil.
 */
export function criarConta(
  service: DonosService,
  contas: ContasDoAuth,
  e: Entrada<typeof entradaNovaConta>,
  gerarSenha: () => string = gerarSenhaProvisoria,
) {
  return protegido<ContaComSenha>(async () => {
    const analise = validarNovaConta(e);
    if (!analise.ok) {
      const primeira = analise.erros.nome ?? analise.erros.email ?? analise.erros.papel;
      return {
        ok: false,
        codigo: "entrada_invalida",
        mensagem: primeira ?? MENSAGENS_DONOS.entradaInvalida,
        rebuscar: false,
      };
    }
    const { nome, email, papel } = analise.valores;

    const senha = gerarSenha();
    const conta = await contas.criar(email, senha, nome);
    if (!conta.ok) {
      if (conta.motivo === "email_repetido") {
        return {
          ok: false,
          codigo: "email_repetido",
          mensagem: MENSAGENS_DONOS.emailRepetido,
          rebuscar: false,
        };
      }
      return falhaInterna();
    }

    let perfil;
    try {
      perfil = await service.createTeamMember(conta.id, nome, papel);
    } catch (error) {
      await contas.apagar(conta.id);
      throw error;
    }
    if (!perfil.ok) {
      await contas.apagar(conta.id);
      return falhaDeRecusa(perfil);
    }
    return ok(MENSAGENS_SUCESSO_DONOS.contaCriada(perfil.full_name), true, {
      id: perfil.id,
      nome: perfil.full_name,
      senha,
      email,
      papel: perfil.role,
    });
  });
}

/** Nova senha provisória para uma conta existente (a conta tem que ser do restaurante de quem chama). */
export function gerarNovaSenha(
  service: DonosService,
  contas: ContasDoAuth,
  e: Entrada<typeof entradaIdDaConta>,
  gerarSenha: () => string = gerarSenhaProvisoria,
) {
  return protegido<ContaComSenha>(async () => {
    const membro = await service.getTeamMember(e.id);
    if (!membro.ok) return falhaDeRecusa(membro);
    const senha = gerarSenha();
    if (!(await contas.trocarSenha(membro.id, senha))) return falhaInterna();
    return ok(MENSAGENS_SUCESSO_DONOS.senhaNova(membro.full_name), true, {
      id: membro.id,
      nome: membro.full_name,
      senha,
    });
  });
}

export function mudarPapel(service: DonosService, e: Entrada<typeof entradaPapel>) {
  return protegido(async () => {
    const r = await service.setTeamMemberRole(e.id, e.papel);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed
        ? MENSAGENS_SUCESSO_DONOS.papelMudado(r.full_name, r.role)
        : MENSAGENS_SUCESSO_DONOS.semMudanca,
      r.changed,
    );
  });
}

export function mudarSituacao(service: DonosService, e: Entrada<typeof entradaSituacao>) {
  return protegido(async () => {
    const r = await service.setTeamMemberActive(e.id, e.ativa);
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      !r.changed
        ? MENSAGENS_SUCESSO_DONOS.semMudanca
        : r.active
          ? MENSAGENS_SUCESSO_DONOS.contaReativada(r.full_name)
          : MENSAGENS_SUCESSO_DONOS.contaDesativada(r.full_name),
      r.changed,
    );
  });
}

// ---------------------------------------------------------------------------------------
// Configurações
// ---------------------------------------------------------------------------------------
export function salvarConfiguracoes(
  service: DonosService,
  e: Entrada<typeof entradaConfiguracoes>,
) {
  return protegido(async () => {
    const analise = validarConfiguracoes({
      nome: e.nome,
      virada: e.virada,
      atencaoMinutos: String(e.atencaoMinutos),
      atrasoMinutos: String(e.atrasoMinutos),
      modoSimples: e.modoSimples,
    });
    if (!analise.ok) {
      const { nome, virada, atencao, atraso } = analise.erros;
      return {
        ok: false,
        codigo: "entrada_invalida",
        mensagem: nome ?? virada ?? atencao ?? atraso ?? MENSAGENS_DONOS.entradaInvalida,
        rebuscar: false,
      };
    }
    const v = analise.valores;
    const r = await service.updateRestaurantSettings({
      name: v.nome,
      businessDayCutoff: v.virada,
      warnAfterS: v.atencaoSegundos,
      lateAfterS: v.atrasoSegundos,
      simpleMode: v.modoSimples,
    });
    if (!r.ok) return falhaDeRecusa(r);
    return ok(
      r.changed
        ? MENSAGENS_SUCESSO_DONOS.configuracoesSalvas
        : MENSAGENS_SUCESSO_DONOS.configuracoesIguais,
      r.changed,
      {
        nome: r.name,
        virada: r.business_day_cutoff,
        atencaoSegundos: r.warn_after_s,
        atrasoSegundos: r.late_after_s,
        modoSimples: r.simple_mode,
      },
    );
  });
}

// ---------------------------------------------------------------------------------------
// Permissões temporárias do balcão (delegação)
// ---------------------------------------------------------------------------------------
export type ResultadoDelegacao = {
  area: DelegationArea;
  liberado: boolean;
  ate: string | null;
};

/** Libera ou bloqueia o acesso temporário do balcão para editar o cardápio ou mesas e QR. */
export function definirDelegacao(service: DonosService, e: Entrada<typeof entradaDelegacao>) {
  return protegido<ResultadoDelegacao>(async () => {
    const duracao = e.liberado ? (e.duracaoMinutos ?? null) : null;
    const r = await service.setStaffDelegation(e.area, e.liberado, duracao);
    if (!r.ok) return falhaDeRecusa(r);
    const dados: ResultadoDelegacao = {
      area: r.area,
      liberado: r.enabled,
      ate: r.access_until,
    };
    if (!r.changed) {
      return ok(MENSAGENS_SUCESSO_DONOS.semMudanca, false, dados);
    }
    return ok(
      r.enabled
        ? MENSAGENS_SUCESSO_DONOS.delegacaoLiberada(r.area, duracao)
        : MENSAGENS_SUCESSO_DONOS.delegacaoBloqueada(r.area),
      true,
      dados,
    );
  });
}
