import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import os from "node:os";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BancoPrevia } from "./banco.mts";
import { CHAVE_PUBLICAVEL, CHAVE_SECRETA, SEED_PATH } from "./config.mts";
import { iniciarServidorSimulado, type ServidorSimulado } from "./servidor.mts";

/**
 * O servidor simulado da prévia, testado de fora para dentro: com o supabase-js de verdade (o mesmo
 * cliente que o app usa) contra um banco PGlite em memória com migrações e seed.
 */

let banco: BancoPrevia;
let servidor: ServidorSimulado;

/** As contas de teste vêm do próprio seed.sql (nada de senha copiada para cá). */
function contaDoSeed(papel: "dono" | "balcao") {
  const seed = readFileSync(SEED_PATH, "utf8");
  const m = new RegExp(`'(${papel}@[^']+)',\\s*'([^']+)'`).exec(seed);
  if (!m) throw new Error(`conta ${papel} não encontrada no seed`);
  return { email: m[1], password: m[2] };
}

function cliente(chave = CHAVE_PUBLICAVEL): SupabaseClient {
  return createClient(servidor.url, chave, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function entrarComo(papel: "dono" | "balcao") {
  const c = cliente();
  const { data, error } = await c.auth.signInWithPassword(contaDoSeed(papel));
  expect(error).toBeNull();
  return { c, userId: data.user!.id, sessao: data.session! };
}

beforeAll(async () => {
  banco = await BancoPrevia.abrir();
  servidor = await iniciarServidorSimulado({
    banco,
    segredoJwt: "segredo-de-teste-da-previa",
    chavePublicavel: CHAVE_PUBLICAVEL,
    chaveSecreta: CHAVE_SECRETA,
    urlApp: "http://127.0.0.1:3999",
    log: (linha) => console.error(linha),
  });
});

afterAll(async () => {
  await servidor?.fechar();
  await banco?.fechar();
});

describe("auth (o que o app usa do GoTrue)", () => {
  it("recusa senha errada e e-mail desconhecido com invalid_credentials", async () => {
    const c = cliente();
    const conta = contaDoSeed("dono");
    const errada = await c.auth.signInWithPassword({
      email: conta.email,
      password: "errada-errada",
    });
    expect(errada.error?.code).toBe("invalid_credentials");
    expect(errada.error?.status).toBe(400);
    const desconhecido = await c.auth.signInWithPassword({
      email: "ninguem@x.test",
      password: "x",
    });
    expect(desconhecido.error?.code).toBe("invalid_credentials");
  });

  it("entra com a conta do seed e o getClaims() valida o token", async () => {
    const { c, userId, sessao } = await entrarComo("dono");
    expect(sessao.expires_in).toBe(3600);
    const { data, error } = await c.auth.getClaims();
    expect(error).toBeNull();
    expect(data?.claims.sub).toBe(userId);
    expect(data?.claims.email).toBe(contaDoSeed("dono").email);
    expect(data?.claims.role).toBe("authenticated");
  });

  it("getClaims recusa token adulterado ou de outro segredo", async () => {
    const { sessao } = await entrarComo("dono");
    const [h, p] = sessao.access_token.split(".");
    const falso = `${h}.${p}.${Buffer.from("assinatura-falsa").toString("base64url")}`;
    const c = cliente();
    const { data, error } = await c.auth.getClaims(falso);
    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });

  it("renova a sessão com o refresh token", async () => {
    const { c, userId } = await entrarComo("balcao");
    const renovada = await c.auth.refreshSession();
    expect(renovada.error).toBeNull();
    expect(renovada.data.user?.id).toBe(userId);
    expect(renovada.data.session?.access_token).toBeTruthy();
  });

  it("signOut encerra a sessão: o token antigo deixa de valer", async () => {
    const { c, sessao } = await entrarComo("balcao");
    expect((await c.auth.signOut({ scope: "local" })).error).toBeNull();
    const outro = cliente();
    const depois = await outro.auth.getUser(sessao.access_token);
    expect(depois.error).not.toBeNull();
    const rest = await fetch(`${servidor.url}/rest/v1/profiles?select=id`, {
      headers: { apikey: CHAVE_PUBLICAVEL, authorization: `Bearer ${sessao.access_token}` },
    });
    expect(rest.status).toBe(401);
  });
});

describe("auth admin (a tela Equipe cria contas e troca senhas com a chave secret)", () => {
  const admin = () => cliente(CHAVE_SECRETA).auth.admin;
  const SENHA = "Provisoria-2026";

  it("cria um usuário confirmado: ele entra com a senha, o e-mail vai em minúsculas e o nome nos metadados", async () => {
    const criado = await admin().createUser({
      email: "Nova.Pessoa@Vieiras.TEST",
      password: SENHA,
      email_confirm: true,
      user_metadata: { full_name: "Nova Pessoa" },
    });
    expect(criado.error).toBeNull();
    expect(criado.data.user?.email).toBe("nova.pessoa@vieiras.test");
    expect(criado.data.user?.user_metadata).toEqual({ full_name: "Nova Pessoa" });
    expect(criado.data.user?.email_confirmed_at).toBeTruthy();

    const c = cliente();
    const entrou = await c.auth.signInWithPassword({
      email: "nova.pessoa@vieiras.test",
      password: SENHA,
    });
    expect(entrou.error).toBeNull();
    expect(entrou.data.user?.id).toBe(criado.data.user?.id);
    // sem perfil ainda: o app a trata como "sem acesso" (a função do banco cria o perfil depois)
    const perfil = await c.from("profiles").select("id").eq("id", criado.data.user!.id);
    expect(perfil.data ?? []).toEqual([]);
  });

  it("e-mail repetido: 422 email_exists (mesmo com maiúsculas), como o GoTrue", async () => {
    const conta = contaDoSeed("dono");
    const r = await admin().createUser({
      email: conta.email.toUpperCase(),
      password: SENHA,
      email_confirm: true,
    });
    expect(r.error?.code).toBe("email_exists");
    expect(r.error?.status).toBe(422);
  });

  it("recusa e-mail mal formado e senha curta", async () => {
    const mal = await admin().createUser({ email: "sem-arroba", password: SENHA });
    expect(mal.error?.code).toBe("email_address_invalid");
    const curta = await admin().createUser({ email: "curta@vieiras.test", password: "1234567" });
    expect(curta.error?.code).toBe("weak_password");
    expect(curta.error?.status).toBe(422);
  });

  it("troca a senha: a antiga deixa de valer e a nova entra", async () => {
    const { data } = await admin().createUser({
      email: "troca@vieiras.test",
      password: SENHA,
      email_confirm: true,
    });
    const id = data.user!.id;
    const trocada = await admin().updateUserById(id, { password: "Outra-Senha-2026" });
    expect(trocada.error).toBeNull();
    const c = cliente();
    const antiga = await c.auth.signInWithPassword({
      email: "troca@vieiras.test",
      password: SENHA,
    });
    expect(antiga.error?.code).toBe("invalid_credentials");
    const nova = await c.auth.signInWithPassword({
      email: "troca@vieiras.test",
      password: "Outra-Senha-2026",
    });
    expect(nova.error).toBeNull();
    const curta = await admin().updateUserById(id, { password: "curta" });
    expect(curta.error?.code).toBe("weak_password");
    const inexistente = await admin().updateUserById("00000000-0000-4000-8000-00000000dead", {
      password: SENHA,
    });
    expect(inexistente.error?.code).toBe("user_not_found");
  });

  it("apaga o usuário (e o perfil vai junto): ele deixa de entrar", async () => {
    const { data } = await admin().createUser({
      email: "apagar@vieiras.test",
      password: SENHA,
      email_confirm: true,
    });
    const id = data.user!.id;
    await banco.admin((q) =>
      q.query(
        "insert into public.profiles (id, restaurant_id, full_name, role) select $1, id, 'Apagar', 'staff' from public.restaurants limit 1",
        [id],
      ),
    );
    expect((await admin().deleteUser(id)).error).toBeNull();
    const entrou = await cliente().auth.signInWithPassword({
      email: "apagar@vieiras.test",
      password: SENHA,
    });
    expect(entrou.error?.code).toBe("invalid_credentials");
    const sobrou = await banco.admin((q) =>
      q.query("select 1 from public.profiles where id = $1", [id]),
    );
    expect(sobrou.rows).toHaveLength(0);
    expect((await admin().deleteUser(id)).error?.code).toBe("user_not_found");
  });

  it("bloquear (ban_duration) impede o login e 'none' libera", async () => {
    const { data } = await admin().createUser({
      email: "banir@vieiras.test",
      password: SENHA,
      email_confirm: true,
    });
    const id = data.user!.id;
    await admin().updateUserById(id, { ban_duration: "876000h" });
    const barrado = await cliente().auth.signInWithPassword({
      email: "banir@vieiras.test",
      password: SENHA,
    });
    expect(barrado.error?.code).toBe("user_banned");
    await admin().updateUserById(id, { ban_duration: "none" });
    const liberado = await cliente().auth.signInWithPassword({
      email: "banir@vieiras.test",
      password: SENHA,
    });
    expect(liberado.error).toBeNull();
  });

  it("só a chave secreta alcança o admin: a publicável e um usuário logado levam 403", async () => {
    const publicavel = await cliente().auth.admin.createUser({
      email: "intruso@vieiras.test",
      password: SENHA,
    });
    expect(publicavel.error?.status).toBe(403);
    expect(publicavel.error?.code).toBe("not_admin");
    const { sessao } = await entrarComo("dono");
    const resposta = await fetch(`${servidor.url}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: CHAVE_PUBLICAVEL,
        authorization: `Bearer ${sessao.access_token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "intruso2@vieiras.test", password: SENHA }),
    });
    expect(resposta.status).toBe(403);
    const semChave = await fetch(`${servidor.url}/auth/v1/admin/users`, { method: "POST" });
    expect(semChave.status).toBe(401);
    const existe = await banco.admin((q) =>
      q.query("select 1 from auth.users where email like 'intruso%'"),
    );
    expect(existe.rows).toHaveLength(0);
  });

  it("o perfil criado pela função do banco com a sessão do dono funciona de ponta a ponta", async () => {
    const criado = await admin().createUser({
      email: "ponta@vieiras.test",
      password: SENHA,
      email_confirm: true,
    });
    const { c: dono } = await entrarComo("dono");
    const perfil = await dono.rpc("create_team_member", {
      p_user_id: criado.data.user!.id,
      p_full_name: "Ponta a Ponta",
      p_role: "staff",
    });
    expect(perfil.error).toBeNull();
    expect(perfil.data).toMatchObject({ ok: true, full_name: "Ponta a Ponta", role: "staff" });

    // a pessoa entra e enxerga o próprio perfil; o dono desativa; a mesma sessão deixa de enxergar
    const pessoa = cliente();
    expect(
      (await pessoa.auth.signInWithPassword({ email: "ponta@vieiras.test", password: SENHA }))
        .error,
    ).toBeNull();
    const antes = await pessoa.from("profiles").select("active").eq("id", criado.data.user!.id);
    expect(antes.data).toEqual([{ active: true }]);
    const desativa = await dono.rpc("set_team_member_active", {
      p_id: criado.data.user!.id,
      p_active: false,
    });
    expect(desativa.data).toMatchObject({ ok: true, active: false });
    const depois = await pessoa.from("profiles").select("active").eq("id", criado.data.user!.id);
    expect(depois.data ?? []).toEqual([]);
    const snapshot = await pessoa.rpc("get_panel_snapshot");
    expect(snapshot.data).toMatchObject({ ok: false, code: "sem_permissao" });
  });
});

describe("rest e rpc, com o papel e a RLS certos", () => {
  it("o dono lê o próprio perfil e o restaurante (maybeSingle); anônimo não lê nada", async () => {
    const { c, userId } = await entrarComo("dono");
    const perfil = await c.from("profiles").select("role, active").eq("id", userId).maybeSingle();
    expect(perfil.error).toBeNull();
    expect(perfil.data).toEqual({ role: "owner", active: true });

    const restaurante = await c.from("restaurants").select("id, name, slug").maybeSingle();
    expect(restaurante.data?.slug).toBe("vieiras");

    const anon = await cliente().from("profiles").select("id");
    // sem permissão ou sem linhas visíveis: nunca devolve o perfil de alguém
    expect(anon.data ?? []).toEqual([]);
  });

  it("maybeSingle sem linha devolve null, sem erro", async () => {
    const { c } = await entrarComo("dono");
    const r = await c
      .from("profiles")
      .select("id")
      .eq("id", "00000000-0000-4000-8000-00000000dead")
      .maybeSingle();
    expect(r.error).toBeNull();
    expect(r.data).toBeNull();
  });

  it("a chave secret (service_role) chama as funções do cliente; a publicável é recusada", async () => {
    const { data: mesa } = await banco
      .admin((q) =>
        q.query<{ qr_token: string }>("select qr_token from public.tables where number = 1"),
      )
      .then((r) => ({ data: r.rows[0] }));
    const admin = cliente(CHAVE_SECRETA);
    const ok = await admin.rpc("get_table_by_token", { p_token: mesa.qr_token });
    expect(ok.error).toBeNull();
    expect((ok.data as { ok?: boolean }).ok).toBe(true);

    const anon = await cliente().rpc("get_table_by_token", { p_token: mesa.qr_token });
    expect(anon.error).not.toBeNull();
    expect(anon.error?.code).toBe("42501");
  });

  it("função sem argumentos e conversão de tipos: o balcão lê o retrato do painel", async () => {
    const { c } = await entrarComo("balcao");
    const retrato = await c.rpc("get_panel_snapshot");
    expect(retrato.error).toBeNull();
    const dados = retrato.data as { ok: boolean; server_time?: string };
    expect(dados.ok).toBe(true);
    expect(dados.server_time).toBeTruthy();
  });

  it("função que não existe: 404 PGRST202", async () => {
    const { c } = await entrarComo("balcao");
    const r = await c.rpc("nao_existe", { x: 1 } as never);
    expect(r.error?.code).toBe("PGRST202");
  });

  it("update com select().maybeSingle() (esgotar bebida) e a RLS do restaurante", async () => {
    const { c } = await entrarComo("balcao");
    const bebida = await c.from("products").select("id, name, is_available").limit(1).single();
    expect(bebida.error).toBeNull();
    const id = bebida.data!.id as string;

    const esgotar = await c
      .from("products")
      .update({ is_available: false })
      .eq("id", id)
      .is("archived_at", null)
      .select("id, name, restaurant_id")
      .maybeSingle();
    expect(esgotar.error).toBeNull();
    expect(esgotar.data?.id).toBe(id);

    const estado = await banco.admin((q) =>
      q.query<{ is_available: boolean }>("select is_available from public.products where id = $1", [
        id,
      ]),
    );
    expect(estado.rows[0].is_available).toBe(false);

    const voltar = await c
      .from("products")
      .update({ is_available: true })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    expect(voltar.data?.id).toBe(id);
  });

  it("filtros, ordem, limite, in e contagem exata", async () => {
    const admin = cliente(CHAVE_SECRETA);
    const r = await admin
      .from("tables")
      .select("number", { count: "exact" })
      .in("number", [3, 1, 2])
      .order("number", { ascending: false })
      .limit(2);
    expect(r.error).toBeNull();
    expect(r.data).toEqual([{ number: 3 }, { number: 2 }]);
    expect(r.count).toBe(3);
  });

  it("recusa com 400 o que não suporta (recurso embutido), sem derrubar o servidor", async () => {
    const admin = cliente(CHAVE_SECRETA);
    const r = await admin.from("orders").select("id, order_items(quantity)");
    expect(r.error?.code).toBe("PGRST100");
    expect((await admin.from("tables").select("number").limit(1)).error).toBeNull();
  });

  it("sem chave de API: 401", async () => {
    const r = await fetch(`${servidor.url}/rest/v1/tables?select=number`);
    expect(r.status).toBe(401);
    const falsa = await fetch(`${servidor.url}/rest/v1/tables?select=number`, {
      headers: { apikey: "sb_publishable_qualquer" },
    });
    expect(falsa.status).toBe(401);
  });

  it("não deixa injetar SQL por nome de coluna, tabela ou filtro", async () => {
    const admin = cliente(CHAVE_SECRETA);
    const r = await admin.from("tables").select('number"; drop table public.tables; --');
    expect(r.error?.code).toBe("PGRST100");
    const f = await fetch(`${servidor.url}/rest/v1/tables?select=number&number=eq.1;drop`, {
      headers: { apikey: CHAVE_SECRETA },
    });
    expect(f.status).toBe(400);
    const tabelas = await banco.admin((q) => q.query("select 1 from public.tables limit 1"));
    expect(tabelas.rows).toHaveLength(1);
  });

  it("CORS: responde ao preflight do navegador", async () => {
    const r = await fetch(`${servidor.url}/rest/v1/rpc/get_panel_snapshot`, {
      method: "OPTIONS",
      headers: {
        origin: "http://127.0.0.1:3000",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,apikey,content-type,x-client-info",
      },
    });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(r.headers.get("access-control-allow-headers")).toContain("authorization");
  });
});

describe("storage fora do escopo; o realtime exige a chave de API", () => {
  it("o que o Storage simulado não faz (URL assinada) responde 501 em português; o WebSocket sem apikey é recusado com 401", async () => {
    const r = await fetch(`${servidor.url}/storage/v1/object/sign/bebidas/x.webp`, {
      method: "POST",
      headers: { apikey: CHAVE_PUBLICAVEL },
    });
    expect(r.status).toBe(501);
    expect(((await r.json()) as { message: string }).message).toContain("não implementa");
    const status = await new Promise<number>((resolver, rejeitar) => {
      const pedido = httpRequest(`${servidor.url}/realtime/v1/websocket`, {
        headers: { connection: "Upgrade", upgrade: "websocket" },
      });
      pedido.once("response", (r) => {
        resolver(r.statusCode ?? 0);
        r.resume();
      });
      pedido.once("upgrade", () => rejeitar(new Error("o servidor aceitou o upgrade")));
      pedido.once("error", rejeitar);
      pedido.end();
    });
    expect(status).toBe(401);
  });
});

describe("página de controle", () => {
  const origem = "http://127.0.0.1:3999";

  it("lista as mesas, avisa que os dados são fictícios e funciona sem JavaScript", async () => {
    const r = await fetch(`${servidor.url}/__previa`, { headers: { origin: origem } });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Prévia local · dados fictícios");
    expect(html).toContain("Entrar como dono");
    expect(html).toContain("Entrar como balcão");
    expect(html).toContain("Restaurar dados");
    expect(html).toMatch(/http:\/\/127\.0\.0\.1:3999\/m\/[A-Za-z0-9]{12}/);
  });

  it("entrar como dono/balcão grava o cookie de sessão do app e vai para a área certa", async () => {
    for (const [quem, destino] of [
      ["dono", "/dono"],
      ["balcao", "/balcao"],
    ] as const) {
      const r = await fetch(`${servidor.url}/__previa/entrar/${quem}`, {
        method: "POST",
        redirect: "manual",
        headers: { origin: origem },
      });
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe(`http://127.0.0.1:3999${destino}`);
      const cookies = r.headers.getSetCookie();
      expect(cookies.length).toBeGreaterThan(0);
      expect(cookies.join(";")).toMatch(/sb-127-auth-token(\.0)?=base64-/);
    }
  });

  it("recusa pedido vindo de outro site (CSRF) e de outro Host", async () => {
    const fora = await fetch(`${servidor.url}/__previa/restaurar`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: "https://site-malicioso.example" },
    });
    expect(fora.status).toBe(403);
  });
});

describe("página de controle: acesso (Host, Origin e chave da rede)", () => {
  const abrir = (headers: Record<string, string>, caminho = "/__previa") =>
    new Promise<{ status: number; set: string | undefined }>((resolver, rejeitar) => {
      const pedido = httpRequest(`${servidor.url}${caminho}`, { headers }, (r) => {
        resolver({ status: r.statusCode ?? 0, set: r.headers["set-cookie"]?.join(";") });
        r.resume();
      });
      pedido.once("error", rejeitar);
      pedido.end();
    });

  it("outro Host (DNS rebinding) é recusado; o local passa", async () => {
    expect((await abrir({ host: "meu-site.example" })).status).toBe(403);
    expect((await abrir({ host: "127.0.0.1:1234" })).status).toBe(200);
    expect((await abrir({ host: "localhost" })).status).toBe(200);
  });

  it("Origin de outro site é recusada, até em GET", async () => {
    expect((await abrir({ origin: "https://site-malicioso.example" })).status).toBe(403);
    expect((await abrir({ origin: "null" })).status).toBe(403);
  });

  it("com --rede (chave): sem a chave 403; com ?chave= abre e grava o cookie; o IP da rede é aceito", async () => {
    const banco2 = banco;
    const redeServ = await iniciarServidorSimulado({
      banco: banco2,
      segredoJwt: "segredo-de-teste-da-previa",
      chavePublicavel: CHAVE_PUBLICAVEL,
      chaveSecreta: CHAVE_SECRETA,
      acessoControle: {
        hosts: ["127.0.0.1", "localhost", "192.168.0.50"],
        chave: "chave-de-teste-123",
      },
    });
    try {
      const pedir = (headers: Record<string, string>, caminho: string, metodo = "GET") =>
        new Promise<{ status: number; set: string | undefined }>((resolver, rejeitar) => {
          const p = httpRequest(`${redeServ.url}${caminho}`, { method: metodo, headers }, (r) => {
            resolver({ status: r.statusCode ?? 0, set: r.headers["set-cookie"]?.join(";") });
            r.resume();
          });
          p.once("error", rejeitar);
          p.end();
        });
      expect((await pedir({}, "/__previa")).status).toBe(403);
      expect((await pedir({}, "/__previa?chave=errada")).status).toBe(403);
      const com = await pedir({ host: "192.168.0.50:3000" }, "/__previa?chave=chave-de-teste-123");
      expect(com.status).toBe(200);
      expect(com.set).toMatch(/previa-chave=chave-de-teste-123.*HttpOnly.*SameSite=Strict/i);
      // com o cookie, abre sem a chave na URL; uma ação (POST) exige o mesmo
      const cookie = { cookie: "previa-chave=chave-de-teste-123" };
      expect((await pedir(cookie, "/__previa")).status).toBe(200);
      expect(
        (await pedir({ ...cookie, origin: "http://192.168.0.50:3000" }, "/__previa/sair", "POST"))
          .status,
      ).toBe(303);
      expect(
        (await pedir({ origin: "http://192.168.0.50:3000" }, "/__previa/sair", "POST")).status,
      ).toBe(403);
      // Host de fora da lista continua recusado mesmo com a chave
      expect((await pedir({ ...cookie, host: "192.168.0.99" }, "/__previa")).status).toBe(403);
    } finally {
      await redeServ.fechar();
    }
  });
});

describe("restaurar", () => {
  it("apaga o que foi criado e volta ao estado da semente", async () => {
    const { c } = await entrarComo("balcao");
    const teste = await c.rpc("create_test_order");
    expect(teste.error).toBeNull();
    const antes = await banco.admin((q) =>
      q.query<{ n: number }>("select count(*)::int as n from public.orders"),
    );
    expect(antes.rows[0].n).toBeGreaterThan(0);

    const r = await fetch(`${servidor.url}/__previa/restaurar`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: "http://127.0.0.1:3999" },
    });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("http://127.0.0.1:3999/__previa?msg=restaurado");

    const depois = await banco.admin((q) =>
      q.query<{ n: number }>("select count(*)::int as n from public.orders"),
    );
    expect(depois.rows[0].n).toBe(0);
    // a semente voltou: contas e mesas
    const contas = await banco.admin((q) =>
      q.query<{ n: number }>("select count(*)::int as n from auth.users"),
    );
    expect(contas.rows[0].n).toBe(2);
    // e a sessão continua valendo (mesmos ids de conta)
    expect((await c.rpc("get_panel_snapshot")).error).toBeNull();
  });
});

describe("gerar pedidos de exemplo (botão da página de controle)", () => {
  const origem = "http://127.0.0.1:3999";
  const iso = (deslocamentoEmDias: number) =>
    new Date(Date.now() + deslocamentoEmDias * 86_400_000).toISOString().slice(0, 10);

  it("a página tem o botão; o POST grava o histórico; o dono lê as estatísticas e o balcão não; restaurar apaga", async () => {
    const pagina = await (
      await fetch(`${servidor.url}/__previa`, { headers: { origin: origem } })
    ).text();
    expect(pagina).toContain("Gerar 30 dias de pedidos de exemplo");

    const r = await fetch(`${servidor.url}/__previa/exemplo`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: origem },
    });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toMatch(
      /^http:\/\/127\.0\.0\.1:3999\/__previa\?msg=exemplo&pedidos=\d+&dias=30$/,
    );

    // o supabase-js (como o app) chama a função com datas pelo PostgREST simulado
    const periodo = { p_from: iso(-40), p_to: iso(1) };
    const { c: dono } = await entrarComo("dono");
    const relatorio = await dono.rpc("stats_report", periodo);
    expect(relatorio.error).toBeNull();
    expect(relatorio.data).toMatchObject({ ok: true });
    expect(relatorio.data.overview.current.orders).toBeGreaterThan(250);
    const planilha = await dono.rpc("stats_export", periodo);
    expect(planilha.error).toBeNull();
    expect(planilha.data.rows.length).toBeGreaterThan(500);

    const { c: balcao } = await entrarComo("balcao");
    expect((await balcao.rpc("stats_report", periodo)).data).toEqual({
      ok: false,
      code: "somente_dono",
    });
    expect((await cliente().rpc("stats_report", periodo)).error).not.toBeNull(); // sem login

    // restaurar apaga o exemplo junto
    await fetch(`${servidor.url}/__previa/restaurar`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: origem },
    });
    const depois = await banco.admin((q) =>
      q.query<{ n: number }>("select count(*)::int as n from public.orders"),
    );
    expect(depois.rows[0].n).toBe(0);
  });
});

describe("banco em disco", () => {
  it("guarda os dados entre uma execução e outra e não repete migrações nem semente", async () => {
    const pasta = mkdtempSync(path.join(os.tmpdir(), "previa-teste-"));
    const dir = path.join(pasta, "banco");
    try {
      const primeiro = await BancoPrevia.abrir({ dir });
      await primeiro.admin((q) =>
        q.query("update public.restaurants set name = 'Nome mudado' where slug = 'vieiras'"),
      );
      await primeiro.fechar();

      const avisos: string[] = [];
      const segundo = await BancoPrevia.abrir({ dir, aviso: (t) => avisos.push(t) });
      const nome = await segundo.admin((q) =>
        q.query<{ name: string }>("select name from public.restaurants where slug = 'vieiras'"),
      );
      expect(nome.rows[0].name).toBe("Nome mudado");
      expect(avisos).toEqual([]); // nada de "criando", "aplicando" nem "carregando a semente"
      const contas = await segundo.admin((q) =>
        q.query<{ n: number }>("select count(*)::int as n from auth.users"),
      );
      expect(contas.rows[0].n).toBe(2);

      await segundo.restaurar();
      const volta = await segundo.admin((q) =>
        q.query<{ name: string }>("select name from public.restaurants where slug = 'vieiras'"),
      );
      expect(volta.rows[0].name).toBe("Vieiras");
      await segundo.fechar();
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  });
});

describe("rpc com argumento de lista (uuid[]), como o PostgREST", () => {
  it("reorder_categories recebe a lista de ids; lista incompleta é recusada pela função", async () => {
    const { c } = await entrarComo("dono");
    const { data: categorias } = await c.from("categories").select("id").order("sort_order");
    const ids = categorias!.map((x) => x.id as string);
    expect(ids.length).toBeGreaterThan(2);

    const invertida = [...ids].reverse();
    const ok = await c.rpc("reorder_categories", { p_ids: invertida });
    expect(ok.error).toBeNull();
    expect(ok.data).toEqual({ ok: true, changed: true });
    const { data: depois } = await c.from("categories").select("id").order("sort_order");
    expect(depois!.map((x) => x.id)).toEqual(invertida);

    const incompleta = await c.rpc("reorder_categories", { p_ids: ids.slice(1) });
    expect(incompleta.data).toEqual({ ok: false, code: "lista_desatualizada" });
    const vazia = await c.rpc("reorder_categories", { p_ids: [] });
    expect(vazia.data).toEqual({ ok: false, code: "lista_desatualizada" });
    await c.rpc("reorder_categories", { p_ids: ids }); // devolve a ordem original
  });
});
