import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { criarConta, gerarNovaSenha, mudarSituacao } from "@/lib/donos/acoes";
import { contasDoAuth } from "@/lib/donos/auth-admin";
import { temFormatoDeSenhaProvisoria } from "@/lib/donos/senha";
import { createDonosService, rpcDoDono } from "@/lib/donos/servico";
import { avisos, conectar, type Ambiente } from "./ambiente";

/**
 * Equipe e configurações (etapa 5, CP2) contra o Supabase LOCAL de verdade (GoTrue, PostgREST e Postgres
 * reais): o que o PGlite e a prévia só imitam. Foco no Auth admin (criar usuário com a chave secret, o
 * código do e-mail repetido, trocar a senha) e no efeito de desativar uma conta em todas as camadas, e no
 * aviso de configuração. Usa o MESMO código da Server Action (src/lib/donos/acoes.ts) com o Auth de verdade.
 * Contas do seed.sql (só locais); as contas criadas aqui são apagadas no fim.
 */

const env: Ambiente | null = await conectar();

function contaDoSeed(papel: "dono" | "balcao") {
  const seed = readFileSync(path.resolve(process.cwd(), "supabase", "seed.sql"), "utf8");
  const m = new RegExp(`'(${papel}@[^']+)',\\s*'([^']+)'`).exec(seed);
  if (!m) throw new Error(`conta ${papel} não encontrada no seed`);
  return { email: m[1], password: m[2] };
}

const semSessao = { auth: { persistSession: false, autoRefreshToken: false } };
type Res = { ok: boolean; code?: string; [k: string]: unknown };

let url: string;
let publishable: string;
let dono: SupabaseClient<Database>;
let donoService: ReturnType<typeof createDonosService>;
const criados: string[] = [];
const sufixo = randomUUID().slice(0, 8);
const emailDe = (nome: string) => `${nome}-${sufixo}@equipe-teste.test`;

async function rpc(c: SupabaseClient<Database>, fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await c.rpc(fn as never, args as never);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as unknown as Res;
}

beforeAll(async () => {
  if (!env) return;
  url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  dono = createClient<Database>(url, publishable, semSessao);
  expect((await dono.auth.signInWithPassword(contaDoSeed("dono"))).error).toBeNull();
  donoService = createDonosService(rpcDoDono(dono));
}, 60_000);

afterAll(async () => {
  if (!env) return;
  // o perfil sai junto (cascata em profiles.id -> auth.users)
  for (const id of criados) await env.admin.auth.admin.deleteUser(id);
  // devolve as configurações ao padrão do seed
  await rpc(dono, "update_restaurant_settings", {
    p_name: "Vieiras",
    p_business_day_cutoff: "05:00",
    p_warn_after_s: 180,
    p_late_after_s: 360,
    p_simple_mode: false,
  });
});

describe.skipIf(!env)("equipe contra o Supabase local", () => {
  it("pré-requisito: o Supabase local está no ar", () => {
    if (!env) console.warn(avisos.join("\n"));
    expect(env).not.toBeNull();
  });

  it("cria a conta pelo Auth admin e o perfil pela função do dono; a pessoa entra com a senha mostrada", async () => {
    const contas = contasDoAuth(env!.admin);
    const r = await criarConta(donoService, contas, {
      nome: "Pessoa de Teste",
      email: emailDe("ana").toUpperCase(),
      papel: "staff",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    criados.push(r.dados.id);
    expect(temFormatoDeSenhaProvisoria(r.dados.senha)).toBe(true);

    const pessoa = createClient<Database>(url, publishable, semSessao);
    const entrou = await pessoa.auth.signInWithPassword({
      email: emailDe("ana"),
      password: r.dados.senha,
    });
    expect(entrou.error).toBeNull();
    const perfil = await pessoa
      .from("profiles")
      .select("full_name, role, active")
      .eq("id", r.dados.id)
      .single();
    expect(perfil.data).toEqual({ full_name: "Pessoa de Teste", role: "staff", active: true });
    // funcionária: não lista a equipe, não muda configurações
    expect(await rpc(pessoa, "list_team")).toEqual({ ok: false, code: "somente_dono" });
    // e o dono a vê na lista, com o e-mail
    const lista = await donoService.listTeam();
    expect(lista.ok && lista.members.find((m) => m.id === r.dados.id)).toMatchObject({
      email: emailDe("ana"),
      role: "staff",
      active: true,
    });
  });

  it("e-mail repetido: o código do GoTrue de verdade é reconhecido e nada fica pela metade", async () => {
    const contas = contasDoAuth(env!.admin);
    const antes = await donoService.listTeam();
    const r = await criarConta(donoService, contas, {
      nome: "Repetida",
      email: contaDoSeed("balcao").email.toUpperCase(),
      papel: "staff",
    });
    expect(r).toMatchObject({ ok: false, codigo: "email_repetido" });
    const depois = await donoService.listTeam();
    expect(depois.ok && antes.ok && depois.members.length).toBe(
      antes.ok ? antes.members.length : -1,
    );
  });

  it("gerar nova senha: a antiga deixa de valer e a nova entra", async () => {
    const contas = contasDoAuth(env!.admin);
    const criada = await criarConta(donoService, contas, {
      nome: "Troca de Senha",
      email: emailDe("troca"),
      papel: "staff",
    });
    if (!criada.ok) throw new Error(criada.mensagem);
    criados.push(criada.dados.id);
    const nova = await gerarNovaSenha(donoService, contas, { id: criada.dados.id });
    expect(nova.ok, JSON.stringify(nova)).toBe(true);
    if (!nova.ok) return;
    expect(nova.dados.senha).not.toBe(criada.dados.senha);
    const c = createClient<Database>(url, publishable, semSessao);
    const antiga = await c.auth.signInWithPassword({
      email: emailDe("troca"),
      password: criada.dados.senha,
    });
    expect(antiga.error?.code).toBe("invalid_credentials");
    expect(
      (await c.auth.signInWithPassword({ email: emailDe("troca"), password: nova.dados.senha }))
        .error,
    ).toBeNull();
    // conta de outro restaurante ou inexistente: a função do banco recusa antes de tocar no Auth
    const inexistente = await gerarNovaSenha(donoService, contas, { id: randomUUID() });
    expect(inexistente).toMatchObject({ ok: false, codigo: "nao_encontrado" });
  });

  it("desativar: a sessão que já estava aberta perde o acesso a tudo (perfil, pedidos, funções, estatísticas) e não entra de novo", async () => {
    const contas = contasDoAuth(env!.admin);
    const criada = await criarConta(donoService, contas, {
      nome: "Vai Sair",
      email: emailDe("sair"),
      papel: "staff",
    });
    if (!criada.ok) throw new Error(criada.mensagem);
    criados.push(criada.dados.id);
    const pessoa = createClient<Database>(url, publishable, semSessao);
    expect(
      (
        await pessoa.auth.signInWithPassword({
          email: emailDe("sair"),
          password: criada.dados.senha,
        })
      ).error,
    ).toBeNull();
    expect((await rpc(pessoa, "get_panel_snapshot")).ok).toBe(true);

    const desativada = await mudarSituacao(donoService, { id: criada.dados.id, ativa: false });
    expect(desativada).toMatchObject({ ok: true, mudou: true });

    // a MESMA sessão (token ainda válido no Auth) já não alcança nada
    expect(await rpc(pessoa, "get_panel_snapshot")).toEqual({ ok: false, code: "sem_permissao" });
    expect(await rpc(pessoa, "set_notice", { p_text: "oi", p_active: false })).toEqual({
      ok: false,
      code: "sem_permissao",
    });
    expect(await rpc(pessoa, "stats_report", { p_from: "2026-01-01", p_to: "2026-01-02" })).toEqual(
      { ok: false, code: "sem_permissao" },
    );
    expect((await pessoa.from("profiles").select("id")).data).toEqual([]);
    expect((await pessoa.from("orders").select("id")).data).toEqual([]);
    expect((await pessoa.from("restaurants").select("id")).data).toEqual([]);

    // entrar de novo no Auth ainda funciona (a conta existe), mas o app não a deixa passar: o perfil
    // não aparece e o login da tela confere isso (src/app/entrar/actions.ts)
    const outra = createClient<Database>(url, publishable, semSessao);
    expect(
      (
        await outra.auth.signInWithPassword({
          email: emailDe("sair"),
          password: criada.dados.senha,
        })
      ).error,
    ).toBeNull();
    const perfil = await outra.from("profiles").select("active").eq("id", criada.dados.id);
    expect(perfil.data).toEqual([]);

    // reativada, tudo volta
    expect(await mudarSituacao(donoService, { id: criada.dados.id, ativa: true })).toMatchObject({
      ok: true,
    });
    expect((await rpc(pessoa, "get_panel_snapshot")).ok).toBe(true);
  });

  it("as proteções valem na API de verdade: o dono não se desativa nem se rebaixa", async () => {
    const eu = await dono.auth.getUser();
    const meuId = eu.data.user!.id;
    expect(await rpc(dono, "set_team_member_active", { p_id: meuId, p_active: false })).toEqual({
      ok: false,
      code: "ultimo_dono",
    });
    expect(await rpc(dono, "set_team_member_role", { p_id: meuId, p_role: "staff" })).toEqual({
      ok: false,
      code: "ultimo_dono",
    });
  });

  it("a chave secret e o anônimo não executam as funções da equipe nem das configurações", async () => {
    const anon = createClient<Database>(url, publishable, semSessao);
    for (const [fn, args] of [
      ["list_team", {}],
      ["get_team_member", { p_id: randomUUID() }],
      ["set_team_member_active", { p_id: randomUUID(), p_active: false }],
      [
        "update_restaurant_settings",
        {
          p_name: "X",
          p_business_day_cutoff: "05:00",
          p_warn_after_s: 180,
          p_late_after_s: 360,
          p_simple_mode: false,
        },
      ],
    ] as const) {
      for (const quem of [anon, env!.admin]) {
        const { error } = await quem.rpc(fn as never, args as never);
        expect(error?.code, fn).toBe("42501");
      }
    }
  });

  it("configurações: salva, e o balcão aberto recebe o aviso em tempo real (settings_changed)", async () => {
    const recebidos: string[] = [];
    const restaurante = await env!.admin
      .from("restaurants")
      .select("id")
      .eq("slug", "vieiras")
      .single();
    await dono.realtime.setAuth();
    const canal = dono
      .channel(`balcao:${restaurante.data!.id}`, { config: { private: true } })
      .on("broadcast", { event: "settings_changed" }, () => recebidos.push("settings_changed"));
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("canal não conectou")), 15_000);
      canal.subscribe((estado, erro) => {
        if (estado === "SUBSCRIBED") {
          clearTimeout(t);
          resolve();
        }
        if (estado === "CHANNEL_ERROR" || estado === "TIMED_OUT") {
          clearTimeout(t);
          reject(erro ?? new Error(estado));
        }
      });
    });
    try {
      await new Promise((r) => setTimeout(r, 500)); // a assinatura precisa assentar antes do aviso
      const r = await donoService.updateRestaurantSettings({
        name: "Vieiras",
        businessDayCutoff: "05:00",
        warnAfterS: 120,
        lateAfterS: 300,
        simpleMode: true,
      });
      expect(r).toMatchObject({ ok: true, changed: true, simple_mode: true, warn_after_s: 120 });
      await expect.poll(() => recebidos.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
      const retrato = await rpc(dono, "get_panel_snapshot");
      expect(retrato.restaurant).toMatchObject({
        simple_mode: true,
        warn_after_s: 120,
        late_after_s: 300,
      });
      // recusas pelo banco de verdade
      expect(
        await donoService.updateRestaurantSettings({
          name: "Vieiras",
          businessDayCutoff: "05:00",
          warnAfterS: 300,
          lateAfterS: 300,
          simpleMode: true,
        }),
      ).toEqual({ ok: false, code: "atraso_menor_que_atencao" });
    } finally {
      await dono.removeChannel(canal);
    }
  });
});
