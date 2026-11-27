import { describe, expect, it, vi } from "vitest";
import {
  criarConta,
  definirDelegacao,
  entradaConfiguracoes,
  entradaDelegacao,
  entradaNovaConta,
  entradaPapel,
  entradaSituacao,
  gerarNovaSenha,
  mudarPapel,
  mudarSituacao,
  salvarConfiguracoes,
} from "./acoes";
import type { ContasDoAuth } from "./auth-admin";
import { CODIGOS_RECUSA_DONOS } from "./contratos";
import {
  MENSAGENS_DONOS,
  MENSAGENS_SUCESSO_DONOS,
  mensagemDaRecusaDonos,
  recusaDonosPedeRebusca,
} from "./mensagens";
import { createDonosService, type DonosRpcCall, type DonosRpcName } from "./servico";

const ID = "a1b2c3d4-0000-4000-8000-000000000001";
const SENHA = "AAAA-BBBB-CCCC-DDDD";

/** Serviço de verdade (com contrato Zod) sobre respostas combinadas por função. */
function servico(respostas: Partial<Record<DonosRpcName, unknown>>) {
  const call = vi.fn<DonosRpcCall>(async (fn) => {
    if (!(fn in respostas)) throw new Error(`resposta não combinada para ${fn}`);
    const r = respostas[fn];
    if (r instanceof Error) throw r;
    return { data: r, error: null };
  });
  return { service: createDonosService(call), call };
}

function contas(parte: Partial<ContasDoAuth> = {}) {
  const criar = vi.fn<ContasDoAuth["criar"]>(async () => ({ ok: true, id: ID }));
  const trocarSenha = vi.fn<ContasDoAuth["trocarSenha"]>(async () => true);
  const apagar = vi.fn<ContasDoAuth["apagar"]>(async () => {});
  return { criar, trocarSenha, apagar, ...parte } satisfies ContasDoAuth;
}

const nova = { nome: "Ana", email: "ana@vieiras.test", papel: "staff" } as const;
const perfilCriado = { ok: true, id: ID, full_name: "Ana", role: "staff" };

describe("entrada validada com Zod (forma e tipo; o resto é do banco)", () => {
  it("rejeita id que não é uuid, tipos errados e números fracionados", () => {
    expect(entradaNovaConta.safeParse({ ...nova, papel: "gerente" }).success).toBe(false);
    expect(entradaNovaConta.safeParse({ ...nova, nome: 7 }).success).toBe(false);
    expect(entradaNovaConta.safeParse(nova).success).toBe(true);
    expect(entradaPapel.safeParse({ id: "x", papel: "owner" }).success).toBe(false);
    expect(entradaSituacao.safeParse({ id: ID, ativa: "sim" }).success).toBe(false);
    const cfg = {
      nome: "Bar",
      virada: "05:00",
      atencaoMinutos: 3,
      atrasoMinutos: 6,
      modoSimples: false,
    };
    expect(entradaConfiguracoes.safeParse(cfg).success).toBe(true);
    expect(entradaConfiguracoes.safeParse({ ...cfg, atencaoMinutos: 3.5 }).success).toBe(false);
    expect(entradaConfiguracoes.safeParse({ ...cfg, modoSimples: 1 }).success).toBe(false);
    expect(
      entradaDelegacao.safeParse({ area: "menu", liberado: true, duracaoMinutos: 60 }).success,
    ).toBe(true);
    expect(
      entradaDelegacao.safeParse({ area: "tables_qr", liberado: true, duracaoMinutos: 240 })
        .success,
    ).toBe(true);
    expect(
      entradaDelegacao.safeParse({ area: "menu", liberado: true, duracaoMinutos: null }).success,
    ).toBe(true);
    expect(entradaDelegacao.safeParse({ area: "menu", liberado: false }).success).toBe(true);
    expect(entradaDelegacao.safeParse({ area: "funcionamento", liberado: true }).success).toBe(
      false,
    );
    expect(
      entradaDelegacao.safeParse({ area: "menu", liberado: true, duracaoMinutos: 120 }).success,
    ).toBe(false);
    expect(entradaDelegacao.safeParse({ area: "menu", liberado: "sim" }).success).toBe(false);
  });
});

describe("criarConta", () => {
  it("cria a conta no Auth com a senha gerada, cria o perfil e devolve a senha UMA vez", async () => {
    const { service, call } = servico({ create_team_member: perfilCriado });
    const auth = contas();
    const r = await criarConta(
      service,
      auth,
      { ...nova, email: "  ANA@vieiras.test " },
      () => SENHA,
    );
    expect(r).toMatchObject({
      ok: true,
      mudou: true,
      dados: { id: ID, nome: "Ana", senha: SENHA, email: "ana@vieiras.test", papel: "staff" },
    });
    expect(auth.criar).toHaveBeenCalledWith("ana@vieiras.test", SENHA, "Ana");
    expect(auth.apagar).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("create_team_member", {
      p_user_id: ID,
      p_full_name: "Ana",
      p_role: "staff",
    });
    // a senha não aparece em nenhum argumento do banco
    expect(JSON.stringify(call.mock.calls)).not.toContain(SENHA);
  });

  it("e-mail repetido: mensagem clara, sem perfil e sem tocar no banco", async () => {
    const { service, call } = servico({});
    const auth = contas({
      criar: vi.fn<ContasDoAuth["criar"]>(async () => ({ ok: false, motivo: "email_repetido" })),
    });
    const r = await criarConta(service, auth, nova, () => SENHA);
    expect(r).toMatchObject({
      ok: false,
      codigo: "email_repetido",
      mensagem: MENSAGENS_DONOS.emailRepetido,
    });
    expect(call).not.toHaveBeenCalled();
  });

  it("dados inválidos: nem chega ao Auth", async () => {
    const { service } = servico({});
    const auth = contas();
    const r = await criarConta(service, auth, { ...nova, email: "ana" }, () => SENHA);
    expect(r).toMatchObject({
      ok: false,
      codigo: "entrada_invalida",
      mensagem: MENSAGENS_DONOS.emailInvalido,
    });
    expect(auth.criar).not.toHaveBeenCalled();
    const vazio = await criarConta(service, auth, { ...nova, nome: " " }, () => SENHA);
    expect(vazio).toMatchObject({ ok: false, mensagem: MENSAGENS_DONOS.nomeVazio });
  });

  it("se o banco recusa o perfil, a conta do Auth é desfeita (nada de conta sem perfil)", async () => {
    const { service } = servico({ create_team_member: { ok: false, code: "somente_dono" } });
    const auth = contas();
    const r = await criarConta(service, auth, nova, () => SENHA);
    expect(r).toMatchObject({
      ok: false,
      codigo: "somente_dono",
      mensagem: MENSAGENS_DONOS.somenteDono,
    });
    expect(auth.apagar).toHaveBeenCalledWith(ID);
  });

  it("se o banco falha ou responde fora do contrato, desfaz a conta e devolve a frase geral", async () => {
    for (const resposta of [new Error("caiu"), { ok: "talvez" }]) {
      const { service } = servico({ create_team_member: resposta });
      const auth = contas();
      const r = await criarConta(service, auth, nova, () => SENHA);
      expect(r).toMatchObject({ ok: false, codigo: "erro_interno" });
      expect(auth.apagar).toHaveBeenCalledWith(ID);
    }
  });

  it("falha do Auth que não é e-mail repetido: frase geral e nenhum perfil", async () => {
    const { service, call } = servico({});
    const auth = contas({
      criar: vi.fn<ContasDoAuth["criar"]>(async () => ({ ok: false, motivo: "erro" })),
    });
    const r = await criarConta(service, auth, nova, () => SENHA);
    expect(r).toMatchObject({
      ok: false,
      codigo: "erro_interno",
      mensagem: MENSAGENS_DONOS.falhaInterna,
    });
    expect(call).not.toHaveBeenCalled();
  });
});

describe("gerarNovaSenha", () => {
  it("confere a conta no banco e troca a senha no Auth", async () => {
    const { service } = servico({
      get_team_member: { ok: true, id: ID, full_name: "Ana", active: true },
    });
    const auth = contas();
    const r = await gerarNovaSenha(service, auth, { id: ID }, () => SENHA);
    expect(r).toMatchObject({ ok: true, dados: { id: ID, nome: "Ana", senha: SENHA } });
    expect(auth.trocarSenha).toHaveBeenCalledWith(ID, SENHA);
  });

  it("conta de outro restaurante ou de quem não é dono: recusa e o Auth nem é tocado", async () => {
    for (const code of ["nao_encontrado", "somente_dono", "sem_permissao"] as const) {
      const { service } = servico({ get_team_member: { ok: false, code } });
      const auth = contas();
      const r = await gerarNovaSenha(service, auth, { id: ID }, () => SENHA);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.codigo).toBe(code);
      expect(auth.trocarSenha).not.toHaveBeenCalled();
    }
  });

  it("falha do Auth ao trocar a senha: frase geral, senha nenhuma", async () => {
    const { service } = servico({
      get_team_member: { ok: true, id: ID, full_name: "Ana", active: true },
    });
    const auth = contas({ trocarSenha: vi.fn(async () => false) });
    const r = await gerarNovaSenha(service, auth, { id: ID }, () => SENHA);
    expect(r).toMatchObject({ ok: false, codigo: "erro_interno" });
    expect(JSON.stringify(r)).not.toContain(SENHA);
  });
});

describe("papel e situação", () => {
  const mudou = (role: string, active: boolean, changed = true) => ({
    ok: true,
    changed,
    id: ID,
    full_name: "Ana",
    role,
    active,
  });

  it("mudar o papel diz quem virou o quê; repetir diz que nada mudou", async () => {
    const dono = await mudarPapel(servico({ set_team_member_role: mudou("owner", true) }).service, {
      id: ID,
      papel: "owner",
    });
    expect(dono).toMatchObject({ ok: true, mudou: true, mensagem: "Ana agora é dono." });
    const func = await mudarPapel(servico({ set_team_member_role: mudou("staff", true) }).service, {
      id: ID,
      papel: "staff",
    });
    expect(func).toMatchObject({ mensagem: "Ana agora é funcionário." });
    const igual = await mudarPapel(
      servico({ set_team_member_role: mudou("staff", true, false) }).service,
      { id: ID, papel: "staff" },
    );
    expect(igual).toMatchObject({
      ok: true,
      mudou: false,
      mensagem: MENSAGENS_SUCESSO_DONOS.semMudanca,
    });
  });

  it("desativar e ativar", async () => {
    const desativada = await mudarSituacao(
      servico({ set_team_member_active: mudou("staff", false) }).service,
      { id: ID, ativa: false },
    );
    expect(desativada).toMatchObject({
      ok: true,
      mensagem: "Conta de Ana desativada. Ela não entra mais.",
    });
    const ativada = await mudarSituacao(
      servico({ set_team_member_active: mudou("staff", true) }).service,
      { id: ID, ativa: true },
    );
    expect(ativada).toMatchObject({ ok: true, mensagem: "Conta de Ana ativada de novo." });
  });

  it("as proteções do banco viram frases (último dono, a si mesmo)", async () => {
    const casos = [
      ["ultimo_dono", MENSAGENS_DONOS.ultimoDono, true],
      ["proprio_papel", MENSAGENS_DONOS.proprioPapel, false],
      ["proprio_status", MENSAGENS_DONOS.proprioStatus, false],
      ["nao_encontrado", MENSAGENS_DONOS.naoEncontrado, true],
    ] as const;
    for (const [code, mensagem, rebuscar] of casos) {
      const r = await mudarSituacao(
        servico({ set_team_member_active: { ok: false, code } }).service,
        { id: ID, ativa: false },
      );
      expect(r).toEqual({ ok: false, codigo: code, mensagem, rebuscar });
    }
  });

  it("conta desativada (sem_permissao) encerra a sessão na tela", async () => {
    const r = await mudarPapel(
      servico({ set_team_member_role: { ok: false, code: "sem_permissao" } }).service,
      {
        id: ID,
        papel: "owner",
      },
    );
    expect(r).toMatchObject({ ok: false, codigo: "sem_permissao", sessaoEncerrada: true });
  });
});

describe("salvarConfiguracoes", () => {
  const entrada = {
    nome: "Bar do Vieira",
    virada: "04:00",
    atencaoMinutos: 2,
    atrasoMinutos: 5,
    modoSimples: true,
  };
  const salvo = {
    ok: true,
    changed: true,
    name: "Bar do Vieira",
    business_day_cutoff: "04:00",
    warn_after_s: 120,
    late_after_s: 300,
    simple_mode: true,
  };

  it("manda os minutos como segundos e devolve os valores que ficaram", async () => {
    const { service, call } = servico({ update_restaurant_settings: salvo });
    const r = await salvarConfiguracoes(service, entrada);
    expect(r).toMatchObject({
      ok: true,
      mudou: true,
      mensagem: expect.stringContaining("Configurações salvas"),
      dados: {
        nome: "Bar do Vieira",
        virada: "04:00",
        atencaoSegundos: 120,
        atrasoSegundos: 300,
        modoSimples: true,
      },
    });
    expect(call).toHaveBeenCalledWith("update_restaurant_settings", {
      p_name: "Bar do Vieira",
      p_business_day_cutoff: "04:00",
      p_warn_after_s: 120,
      p_late_after_s: 300,
      p_simple_mode: true,
    });
  });

  it("sem mudança: diz que nada mudou", async () => {
    const { service } = servico({ update_restaurant_settings: { ...salvo, changed: false } });
    expect(await salvarConfiguracoes(service, entrada)).toMatchObject({ ok: true, mudou: false });
  });

  it("atrasado que não passa da atenção é recusado antes de ir ao banco", async () => {
    const { service, call } = servico({});
    const r = await salvarConfiguracoes(service, {
      ...entrada,
      atencaoMinutos: 5,
      atrasoMinutos: 5,
    });
    expect(r).toMatchObject({ ok: false, mensagem: MENSAGENS_DONOS.atrasoMenorQueAtencao });
    expect(call).not.toHaveBeenCalled();
  });

  it("recusas do banco viram frases", async () => {
    for (const code of [
      "somente_dono",
      "atencao_invalida",
      "atraso_invalido",
      "virada_invalida",
    ] as const) {
      const { service } = servico({ update_restaurant_settings: { ok: false, code } });
      const r = await salvarConfiguracoes(service, entrada);
      expect(r).toMatchObject({ ok: false, codigo: code, mensagem: mensagemDaRecusaDonos(code) });
    }
  });

  it("erro do banco vira a frase geral", async () => {
    const { service } = servico({ update_restaurant_settings: new Error("caiu") });
    expect(await salvarConfiguracoes(service, entrada)).toMatchObject({
      ok: false,
      codigo: "erro_interno",
    });
  });
});

describe("mensagens", () => {
  it("todo código de recusa do banco tem uma frase em português, sem código cru", () => {
    for (const code of CODIGOS_RECUSA_DONOS) {
      const frase = mensagemDaRecusaDonos(code);
      expect(frase.length, code).toBeGreaterThan(10);
      expect(frase, code).not.toMatch(/_/);
    }
  });

  it("só pede para a tela se atualizar quando ela estava desatualizada", () => {
    expect(recusaDonosPedeRebusca("nao_encontrado")).toBe(true);
    expect(recusaDonosPedeRebusca("ultimo_dono")).toBe(true);
    expect(recusaDonosPedeRebusca("somente_dono")).toBe(false);
  });
});

describe("definirDelegacao", () => {
  const ATE = "2026-11-25T21:00:00.000Z";

  it("libera por 1 h e por 4 h para cardápio e mesas/QR", async () => {
    const { service: s1, call: c1 } = servico({
      set_staff_delegation: {
        ok: true,
        changed: true,
        area: "menu",
        enabled: true,
        access_until: ATE,
      },
    });
    const r1 = await definirDelegacao(s1, { area: "menu", liberado: true, duracaoMinutos: 60 });
    expect(r1).toEqual({
      ok: true,
      mudou: true,
      mensagem: "Edição do cardápio liberada para o balcão por 1 hora.",
      dados: { area: "menu", liberado: true, ate: ATE },
    });
    expect(c1).toHaveBeenCalledWith("set_staff_delegation", {
      p_area: "menu",
      p_enabled: true,
      p_duration_minutes: 60,
    });

    const { service: s4, call: c4 } = servico({
      set_staff_delegation: {
        ok: true,
        changed: true,
        area: "tables_qr",
        enabled: true,
        access_until: ATE,
      },
    });
    const r4 = await definirDelegacao(s4, {
      area: "tables_qr",
      liberado: true,
      duracaoMinutos: 240,
    });
    expect(r4).toEqual({
      ok: true,
      mudou: true,
      mensagem: "Mesas e QR liberados para o balcão por 4 horas.",
      dados: { area: "tables_qr", liberado: true, ate: ATE },
    });
    expect(c4).toHaveBeenCalledWith("set_staff_delegation", {
      p_area: "tables_qr",
      p_enabled: true,
      p_duration_minutes: 240,
    });
  });

  it("libera até desligar (null ou omitido)", async () => {
    const { service, call } = servico({
      set_staff_delegation: {
        ok: true,
        changed: true,
        area: "menu",
        enabled: true,
        access_until: null,
      },
    });
    const r = await definirDelegacao(service, { area: "menu", liberado: true });
    expect(r).toEqual({
      ok: true,
      mudou: true,
      mensagem: "Edição do cardápio liberada para o balcão até você desligar.",
      dados: { area: "menu", liberado: true, ate: null },
    });
    expect(call).toHaveBeenCalledWith("set_staff_delegation", {
      p_area: "menu",
      p_enabled: true,
      p_duration_minutes: null,
    });

    const { service: sTq } = servico({
      set_staff_delegation: {
        ok: true,
        changed: true,
        area: "tables_qr",
        enabled: true,
        access_until: null,
      },
    });
    const rTq = await definirDelegacao(sTq, {
      area: "tables_qr",
      liberado: true,
      duracaoMinutos: null,
    });
    expect(rTq).toMatchObject({
      ok: true,
      mudou: true,
      mensagem: "Mesas e QR liberados para o balcão até você desligar.",
      dados: { area: "tables_qr", liberado: true, ate: null },
    });
  });

  it("bloqueia agora e força p_duration_minutes como null mesmo se vier duração", async () => {
    const { service, call } = servico({
      set_staff_delegation: {
        ok: true,
        changed: true,
        area: "tables_qr",
        enabled: false,
        access_until: null,
      },
    });
    const r = await definirDelegacao(service, {
      area: "tables_qr",
      liberado: false,
      duracaoMinutos: 60,
    });
    expect(r).toEqual({
      ok: true,
      mudou: true,
      mensagem: "Mesas e QR bloqueados para o balcão.",
      dados: { area: "tables_qr", liberado: false, ate: null },
    });
    expect(call).toHaveBeenCalledWith("set_staff_delegation", {
      p_area: "tables_qr",
      p_enabled: false,
      p_duration_minutes: null,
    });

    const { service: sMenu } = servico({
      set_staff_delegation: {
        ok: true,
        changed: true,
        area: "menu",
        enabled: false,
        access_until: null,
      },
    });
    expect(await definirDelegacao(sMenu, { area: "menu", liberado: false })).toMatchObject({
      ok: true,
      mudou: true,
      mensagem: "Edição do cardápio bloqueada para o balcão.",
    });
  });

  it("sem mudança: devolve mensagem de semMudanca e changed=false", async () => {
    const { service } = servico({
      set_staff_delegation: {
        ok: true,
        changed: false,
        area: "menu",
        enabled: false,
        access_until: null,
      },
    });
    const r = await definirDelegacao(service, { area: "menu", liberado: false });
    expect(r).toEqual({
      ok: true,
      mudou: false,
      mensagem: MENSAGENS_SUCESSO_DONOS.semMudanca,
      dados: { area: "menu", liberado: false, ate: null },
    });
  });

  it("recusas do banco viram frases e sem_permissao encerra a sessão", async () => {
    for (const code of [
      "somente_dono",
      "area_invalida",
      "duracao_invalida",
      "parametros_ausentes",
    ] as const) {
      const { service } = servico({ set_staff_delegation: { ok: false, code } });
      const r = await definirDelegacao(service, {
        area: "menu",
        liberado: true,
        duracaoMinutos: 60,
      });
      expect(r).toEqual({
        ok: false,
        codigo: code,
        mensagem: mensagemDaRecusaDonos(code),
        rebuscar: false,
      });
    }

    const { service } = servico({ set_staff_delegation: { ok: false, code: "sem_permissao" } });
    const rSem = await definirDelegacao(service, { area: "menu", liberado: false });
    expect(rSem).toMatchObject({
      ok: false,
      codigo: "sem_permissao",
      mensagem: MENSAGENS_DONOS.semPermissao,
      sessaoEncerrada: true,
    });
  });

  it("erro do banco ou resposta fora do contrato vira erro_interno", async () => {
    for (const resposta of [new Error("caiu"), { ok: true, area: "outra" }]) {
      const { service } = servico({ set_staff_delegation: resposta });
      const r = await definirDelegacao(service, {
        area: "menu",
        liberado: true,
        duracaoMinutos: 60,
      });
      expect(r).toMatchObject({
        ok: false,
        codigo: "erro_interno",
        mensagem: MENSAGENS_DONOS.falhaInterna,
        rebuscar: false,
      });
    }
  });
});
