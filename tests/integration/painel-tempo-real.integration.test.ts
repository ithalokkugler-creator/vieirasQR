import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  criarControladorPainel,
  type ClienteRealtimeLike,
  type ConfigPainel,
  type ControladorPainel,
} from "@/lib/balcao/conexao";
import { createBalcaoService, rpcDoUsuario } from "@/lib/balcao/servico";
import type { Database } from "@/lib/database.types";
import { painelVivo } from "../apoio/painel-vivo";
import { avisos, conectar, siteNoAr, type Ambiente } from "./ambiente";

/**
 * Painel do balcão (etapa 3, CP2) contra o Supabase LOCAL de verdade, com o MÓDULO REAL de conexão
 * (src/lib/balcao/conexao.ts), o funcionário logado (Auth real) e o Realtime real:
 *   - um pedido feito pela rota /api/pedidos chega como AVISO em até 2 s e a rebusca o traz;
 *   - derrubar e restabelecer a conexão: a rebusca ao ficar SUBSCRIBED traz o que foi criado no intervalo;
 *   - o funcionário de OUTRO restaurante não recebe;
 *   - pausa, bloqueio de mesa e fechar mesa (migração do CP2) avisam os painéis abertos.
 *
 * Para provar que foi o aviso (ou a rebusca da reconexão) e não a rebusca periódica, esta suíte usa
 * rebusca periódica de 10 minutos. Usa as mesas 9 a 14 do Vieiras e apaga o que cria. O teste HTTP
 * precisa do site no ar (INTEGRATION_APP_URL; padrão http://localhost:3000); sem ele, esse teste se pula.
 */

const env: Ambiente | null = await conectar();
const APP_URL = process.env.INTEGRATION_APP_URL ?? "http://localhost:3000";
const siteLigado = env ? await siteNoAr(APP_URL) : false;

const BALCAO = { email: "balcao@vieiras.test", password: "N4m7Ug7vAf8vepQ5" };
const BRAHMA = "Brahma 600 ml";

const CONFIG_RAPIDA: Partial<ConfigPainel> = {
  intervaloRebuscaMs: 600_000, // só aviso e reconexão podem trazer dados novos
  intervaloSaudeMs: 400,
  reabrirCanalAposMs: 2_500,
  limiteSemConexaoMs: 10_000,
  novaTentativaMs: 500,
  reconectadoMs: 1_000,
};

let restaurantId: string;
let brahma: string;
const tableId: Record<number, string> = {};
const tokens: Record<number, string> = {};
const criados: string[] = [];
const painelAberto: ControladorPainel[] = [];
const clientes: SupabaseClient<Database>[] = [];

const opcoesAuth = { auth: { persistSession: false, autoRefreshToken: true } };
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function esperarAte(cond: () => boolean, ms: number, descricao: string): Promise<number> {
  const inicio = Date.now();
  while (Date.now() - inicio < ms) {
    if (cond()) return Date.now() - inicio;
    await espera(25);
  }
  throw new Error(`Não aconteceu em ${ms} ms: ${descricao}`);
}

async function logar(conta: { email: string; password: string }) {
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    opcoesAuth,
  );
  const login = await client.auth.signInWithPassword(conta);
  if (login.error) throw new Error(`Login de ${conta.email} falhou: ${login.error.message}`);
  clientes.push(client);
  return client;
}

/** O módulo real de conexão ligado a um cliente real. */
function abrirPainel(
  client: SupabaseClient<Database>,
  restaurante: string,
  config: Partial<ConfigPainel> = CONFIG_RAPIDA,
) {
  const servico = createBalcaoService(rpcDoUsuario(client));
  let rebuscas = 0;
  const painel = criarControladorPainel({
    restaurantId: restaurante,
    obterCliente: () => client as unknown as ClienteRealtimeLike,
    buscarSnapshot: (signal) => {
      rebuscas++;
      return servico.getPanelSnapshot(signal);
    },
    registrarBatimento: (signal) => servico.recordPanelHeartbeat(signal),
    config,
  });
  painel.iniciar();
  painelAberto.push(painel);
  return { painel, client, rebuscas: () => rebuscas };
}

const temPedido = (p: ControladorPainel, publicId: string) =>
  p.getEstado().snapshot?.orders.some((o) => o.public_id === publicId) ?? false;

async function pedidoPeloBanco(table: number): Promise<string> {
  const r = await env!.admin.rpc("place_order", {
    p_token: tokens[table],
    p_client_id: randomUUID(),
    p_idempotency_key: randomUUID(),
    p_items: [{ product_id: brahma, quantity: 1 }],
  });
  const data = r.data as { ok: boolean; public_id: string };
  expect(data.ok, JSON.stringify(r)).toBe(true);
  criados.push(data.public_id);
  return data.public_id;
}

beforeAll(async () => {
  if (!env) return;
  const restaurante = await env.admin
    .from("restaurants")
    .select("id")
    .eq("slug", "vieiras")
    .single();
  restaurantId = restaurante.data!.id;
  const mesas = await env.admin
    .from("tables")
    .select("id, number, qr_token")
    .eq("restaurant_id", restaurantId);
  for (const t of mesas.data ?? []) {
    tableId[t.number] = t.id;
    tokens[t.number] = t.qr_token;
  }
  const produto = await env.admin
    .from("products")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("name", BRAHMA)
    .single();
  brahma = produto.data!.id;
  await painelVivo(env.admin);
}, 60_000);

afterAll(async () => {
  for (const p of painelAberto) await p.parar();
  for (const c of clientes) await c.removeAllChannels();
  if (!env) return;
  await env.admin.from("orders").delete().in("public_id", criados);
  await env.admin.from("orders").delete().eq("restaurant_id", restaurantId).eq("source", "test");
  const mesas = Object.entries(tableId)
    .filter(([n]) => Number(n) >= 9)
    .map(([, id]) => id);
  await env.admin.from("service_calls").delete().in("table_id", mesas);
  await env.admin.from("table_sessions").delete().in("table_id", mesas);
  await env.admin.from("tables").update({ ordering_blocked: false }).in("id", mesas);
  await env.admin
    .from("restaurants")
    .update({ ordering_paused_until: null })
    .eq("id", restaurantId);
}, 60_000);

it("pré-requisitos do painel: Supabase local no ar e, para o teste HTTP, o site (senão pulam com aviso)", () => {
  for (const aviso of avisos) console.warn(aviso);
  if (env && !siteLigado) {
    console.warn(
      `[integração] O teste do POST /api/pedidos foi PULADO: o site não respondeu em ${APP_URL}. ` +
        "Suba `npm run build && npx next start -p 3200` e rode com INTEGRATION_APP_URL=http://127.0.0.1:3200.",
    );
  }
  expect(true).toBe(true);
});

describe.skipIf(!env)("tempo real do painel com o Supabase local", () => {
  it.skipIf(!siteLigado)(
    "pedido feito pela rota /api/pedidos chega como aviso em até 2 s e a rebusca traz o pedido",
    async () => {
      const client = await logar(BALCAO);
      const { painel, rebuscas } = abrirPainel(client, restaurantId);
      await esperarAte(
        () => painel.getEstado().conexao === "conectado",
        15_000,
        "painel conectado",
      );
      const rebuscasAntes = rebuscas();
      const versaoAntes = painel.getEstado().versaoDoRetrato;

      await painelVivo(env!.admin);
      const inicio = Date.now();
      const resposta = await fetch(`${APP_URL}/api/pedidos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: tokens[9],
          client_id: randomUUID(),
          idempotency_key: randomUUID(),
          items: [{ product_id: brahma, quantity: 1 }],
        }),
      });
      expect(resposta.status, await resposta.clone().text()).toBe(201);
      const { public_id } = (await resposta.json()) as { public_id: string };
      criados.push(public_id);

      const ms = await esperarAte(() => temPedido(painel, public_id), 2_000, "pedido na tela");
      console.log(
        `[painel] pedido do /api/pedidos visível ${Date.now() - inicio} ms depois (rebusca em ${ms} ms)`,
      );
      expect(rebuscas()).toBe(rebuscasAntes + 1); // uma rebusca, disparada pelo aviso
      expect(painel.getEstado().versaoDoRetrato).toBe(versaoAntes + 1);

      const pedido = painel.getEstado().snapshot!.orders.find((o) => o.public_id === public_id)!;
      expect(pedido).toMatchObject({
        table_number: 9,
        status: "pending",
        seen_at: null,
        source: "qr",
      });
      expect(painel.sinais()!.pedidosNovosNaoVistos).toContain(public_id); // o som tocaria
      await painel.parar();
    },
    40_000,
  );

  it("pedido criado pelo banco, mudança de estado e chamado chegam por aviso; a rebusca traz tudo", async () => {
    const client = await logar(BALCAO);
    const { painel } = abrirPainel(client, restaurantId);
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");

    const id = await pedidoPeloBanco(10);
    await esperarAte(() => temPedido(painel, id), 2_000, "pedido novo");

    // outro painel (outro cliente logado) avança o pedido: este painel vê a mudança por aviso
    const outro = await logar(BALCAO);
    const servicoOutro = createBalcaoService(rpcDoUsuario(outro));
    await servicoOutro.advanceOrder(id, "pending");
    await esperarAte(
      () =>
        painel.getEstado().snapshot?.orders.find((o) => o.public_id === id)?.status === "preparing",
      2_000,
      "pedido em preparo",
    );

    const chamadoBanco = await env!.admin.rpc("create_service_call", {
      p_token: tokens[11],
      p_client_id: randomUUID(),
      p_kind: "waiter",
    });
    expect((chamadoBanco.data as { ok: boolean }).ok).toBe(true);
    await esperarAte(
      () => (painel.getEstado().snapshot?.service_calls.length ?? 0) >= 1,
      2_000,
      "chamado aberto",
    );
    expect(painel.sinais()!.haChamadoAberto).toBe(true);
    await painel.parar();
  }, 40_000);

  it("pausa e bloqueio de mesa feitos em OUTRO painel avisam este (aviso settings_changed)", async () => {
    const client = await logar(BALCAO);
    const { painel, rebuscas } = abrirPainel(client, restaurantId);
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");
    expect(painel.getEstado().snapshot!.restaurant.paused_until).toBeNull();

    const outro = createBalcaoService(rpcDoUsuario(await logar(BALCAO)));
    const antes = rebuscas();
    await outro.setOrderingPaused(10);
    await esperarAte(
      () => painel.getEstado().snapshot?.restaurant.paused_until != null,
      2_000,
      "pausa visível",
    );
    expect(rebuscas()).toBeGreaterThan(antes);

    await outro.setOrderingPaused(0);
    await esperarAte(
      () => painel.getEstado().snapshot?.restaurant.paused_until === null,
      2_000,
      "retomada visível",
    );

    await outro.setTableOrderingBlocked(tableId[12], true);
    await esperarAte(
      () =>
        painel.getEstado().snapshot?.tables.find((t) => t.number === 12)?.ordering_blocked === true,
      2_000,
      "mesa bloqueada",
    );
    await outro.setTableOrderingBlocked(tableId[12], false);
    await esperarAte(
      () =>
        painel.getEstado().snapshot?.tables.find((t) => t.number === 12)?.ordering_blocked ===
        false,
      2_000,
      "mesa liberada",
    );
    await painel.parar();
  }, 40_000);

  it("fechar mesa em outro painel avisa este (table_session_changed)", async () => {
    const client = await logar(BALCAO);
    const { painel } = abrirPainel(client, restaurantId);
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");
    const id = await pedidoPeloBanco(13);
    await esperarAte(
      () => painel.getEstado().snapshot?.tables.find((t) => t.number === 13)?.session != null,
      2_000,
      "comanda aberta",
    );
    const outro = createBalcaoService(rpcDoUsuario(await logar(BALCAO)));
    await outro.advanceOrder(id, "pending");
    await outro.advanceOrder(id, "preparing");
    await esperarAte(
      () => painel.getEstado().snapshot?.orders.find((o) => o.public_id === id) === undefined,
      2_000,
      "pedido entregue",
    );
    const fechada = await outro.closeTableSession(tableId[13]);
    expect(fechada).toMatchObject({ ok: true, closed: true });
    await esperarAte(
      () => painel.getEstado().snapshot?.tables.find((t) => t.number === 13)?.session === null,
      2_000,
      "comanda fechada",
    );
    await painel.parar();
  }, 40_000);

  it("derrubar o soquete e restabelecer: a rebusca ao ficar SUBSCRIBED traz o que foi criado no intervalo", async () => {
    const client = await logar(BALCAO);
    const { painel, rebuscas } = abrirPainel(client, restaurantId);
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");

    // Rede fora do ar: o soquete cai e as tentativas de reconectar não passam (o aviso desse período se perde)
    const reconectar = client.realtime.connect.bind(client.realtime);
    client.realtime.connect = () => {};
    await client.realtime.disconnect();
    expect(client.realtime.isConnected()).toBe(false);
    await esperarAte(() => !painel.getEstado().canalInscrito, 5_000, "canal fora");

    const noIntervalo = await pedidoPeloBanco(11);
    await espera(1_500);
    expect(temPedido(painel, noIntervalo)).toBe(false);

    const antes = rebuscas();
    client.realtime.connect = reconectar; // a rede volta
    // a verificação de saúde reconecta o soquete e o canal volta; sem aviso nenhum, só a rebusca da inscrição
    await esperarAte(() => temPedido(painel, noIntervalo), 15_000, "pedido do intervalo na tela");
    expect(rebuscas()).toBeGreaterThan(antes);
    await esperarAte(() => painel.getEstado().canalInscrito, 5_000, "canal inscrito de novo");
    await esperarAte(
      () => ["conectado", "reconectado"].includes(painel.getEstado().conexao),
      5_000,
      "conectado",
    );

    // e o aviso em tempo real voltou a funcionar
    const depois = await pedidoPeloBanco(12);
    await esperarAte(() => temPedido(painel, depois), 2_000, "pedido depois da reconexão");
    await painel.parar();
  }, 60_000);

  it("removeAllChannels (canal perdido): o painel refaz o canal e a rebusca traz o que foi criado no intervalo", async () => {
    const client = await logar(BALCAO);
    const { painel } = abrirPainel(client, restaurantId);
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");

    await client.removeAllChannels();
    const noIntervalo = await pedidoPeloBanco(14);
    expect(temPedido(painel, noIntervalo)).toBe(false);

    await esperarAte(() => temPedido(painel, noIntervalo), 15_000, "pedido do intervalo na tela");
    await esperarAte(() => painel.getEstado().canalInscrito, 5_000, "canal inscrito de novo");

    const depois = await pedidoPeloBanco(9);
    await esperarAte(() => temPedido(painel, depois), 2_000, "pedido depois de refazer o canal");
    await painel.parar();
  }, 60_000);

  it("renovar a sessão (token novo) não derruba o canal privado", async () => {
    const client = await logar(BALCAO);
    const { painel } = abrirPainel(client, restaurantId);
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");

    const renovada = await client.auth.refreshSession();
    expect(renovada.error).toBeNull();
    await espera(1_000);

    const id = await pedidoPeloBanco(10);
    await esperarAte(() => temPedido(painel, id), 2_000, "pedido depois de renovar o token");
    expect(painel.getEstado().canalInscrito).toBe(true);
    await painel.parar();
  }, 40_000);

  it("batimento: com o turno iniciado grava panel_last_seen_at; sem turno não", async () => {
    const client = await logar(BALCAO);
    await env!.admin
      .from("restaurants")
      .update({ panel_last_seen_at: null })
      .eq("id", restaurantId);
    const { painel } = abrirPainel(client, restaurantId, {
      ...CONFIG_RAPIDA,
      intervaloBatimentoMs: 500,
    });
    await esperarAte(() => painel.getEstado().conexao === "conectado", 15_000, "painel conectado");
    await espera(900);
    const semTurno = await env!.admin
      .from("restaurants")
      .select("panel_last_seen_at")
      .eq("id", restaurantId)
      .single();
    expect(semTurno.data!.panel_last_seen_at).toBeNull();

    painel.iniciarTurno();
    await esperarAte(() => painel.getEstado().batimento.enviados >= 2, 5_000, "dois batimentos");
    const comTurno = await env!.admin
      .from("restaurants")
      .select("panel_last_seen_at")
      .eq("id", restaurantId)
      .single();
    expect(Date.now() - Date.parse(comTurno.data!.panel_last_seen_at!)).toBeLessThan(5_000);
    painel.pararTurno();
    await painel.parar();
    await painelVivo(env!.admin);
  }, 40_000);
});

describe.skipIf(!env)("funcionário de OUTRO restaurante", () => {
  const sufixo = randomUUID().slice(0, 8);
  const contaB = { email: `painel-${sufixo}@outro.test`, password: `P-${randomUUID()}` };
  let restB = "";
  let userB = "";

  beforeAll(async () => {
    const r = await env!.admin
      .from("restaurants")
      .insert({ name: `Painel ${sufixo}`, slug: `painel-${sufixo}`, require_live_panel: false })
      .select("id")
      .single();
    restB = r.data!.id;
    const u = await env!.admin.auth.admin.createUser({ ...contaB, email_confirm: true });
    userB = u.data.user!.id;
    await env!.admin
      .from("profiles")
      .insert({ id: userB, restaurant_id: restB, full_name: "Funcionário B", role: "staff" });
  }, 60_000);

  afterAll(async () => {
    // melhor esforço: o `npm run db:reset` do fim da sessão limpa o resto
    try {
      await env!.admin.from("audit_log").delete().eq("restaurant_id", restB);
      await env!.admin.from("profiles").delete().eq("id", userB);
      await env!.admin.auth.admin.deleteUser(userB);
      await env!.admin.from("restaurants").delete().eq("id", restB);
    } catch {
      // ignorado
    }
  }, 60_000);

  it("não consegue assinar o canal do Vieiras e não recebe aviso nenhum; o dele segue funcionando", async () => {
    const clienteB = await logar(contaB);

    // 1) tenta o canal do VIEIRAS: nunca fica inscrito
    const intruso = abrirPainel(clienteB, restaurantId);
    await espera(4_000);
    expect(intruso.painel.getEstado().canalInscrito).toBe(false);
    expect(intruso.painel.getEstado().conexao).not.toBe("conectado");
    await intruso.painel.parar();

    // 2) o canal DELE: conecta, e pedidos do Vieiras não geram aviso nem rebusca
    const dele = abrirPainel(clienteB, restB);
    await esperarAte(() => dele.painel.getEstado().conexao === "conectado", 15_000, "painel de B");
    const rebuscasAntes = dele.rebuscas();
    const id = await pedidoPeloBanco(10);
    await espera(2_500);
    expect(dele.rebuscas()).toBe(rebuscasAntes); // nenhum aviso chegou
    expect(temPedido(dele.painel, id)).toBe(false);
    expect(dele.painel.getEstado().snapshot!.orders).toEqual([]); // e o retrato é só do restaurante dele
    expect(dele.painel.getEstado().snapshot!.restaurant.id).toBe(restB);

    // 3) um painel do Vieiras, ao mesmo tempo, recebe normalmente
    const clienteA = await logar(BALCAO);
    const vieiras = abrirPainel(clienteA, restaurantId);
    await esperarAte(
      () => vieiras.painel.getEstado().conexao === "conectado",
      15_000,
      "painel do Vieiras",
    );
    expect(temPedido(vieiras.painel, id)).toBe(true);
    await vieiras.painel.parar();
    await dele.painel.parar();
  }, 90_000);
});
