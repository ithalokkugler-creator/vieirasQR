import { readFileSync } from "node:fs";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { ehErroAuth } from "./auth.mts";
import { BancoPrevia } from "./banco.mts";
import { CHAVE_PUBLICAVEL, CHAVE_SECRETA, SEED_PATH } from "./config.mts";
import { iniciarServidorSimulado, type ServidorSimulado } from "./servidor.mts";

/**
 * Realtime simulado, testado com o supabase-js de verdade (o mesmo canal privado do painel) e com o
 * protocolo cru (heartbeat, access_token, phx_leave), incluindo o isolamento entre restaurantes.
 */

const OUTRO_ID = "22222222-2222-4222-8222-222222222222";
const OUTRO_FUNC_ID = "b0000000-0000-4000-8000-000000000002";

let banco: BancoPrevia;
let servidor: ServidorSimulado;
let restauranteId: string;
const clientes: SupabaseClient[] = [];

function senhaDoSeed(papel: "dono" | "balcao") {
  const seed = readFileSync(SEED_PATH, "utf8");
  const m = new RegExp(`'(${papel}@[^']+)',\\s*'([^']+)'`).exec(seed);
  if (!m) throw new Error(`conta ${papel} não encontrada no seed`);
  return { email: m[1], password: m[2] };
}

/** Cliente com sessão do funcionário do Vieiras (login de verdade). */
async function funcionario(): Promise<SupabaseClient> {
  const c = createClient(servidor.url, CHAVE_PUBLICAVEL, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword(senhaDoSeed("balcao"));
  expect(error).toBeNull();
  clientes.push(c);
  return c;
}

/** Cliente com sessão do funcionário do "Outro Bar" (sessão emitida pelo servidor, sem senha). */
async function funcionarioDeOutro(): Promise<SupabaseClient> {
  const sessao = await servidor.auth.emitirSessao(OUTRO_FUNC_ID);
  if (ehErroAuth(sessao)) throw new Error(sessao.corpo.msg);
  const c = createClient(servidor.url, CHAVE_PUBLICAVEL, { auth: { persistSession: false } });
  const { error } = await c.auth.setSession({
    access_token: sessao.access_token,
    refresh_token: sessao.refresh_token,
  });
  expect(error).toBeNull();
  clientes.push(c);
  return c;
}

type Assinatura = {
  canal: RealtimeChannel;
  estado: Promise<string>;
  recebidos: { event: string; payload: Record<string, unknown> }[];
};

/** Assina `balcao:<id>` como o painel faz (canal privado, token antes) e guarda o que chega. */
async function assinar(c: SupabaseClient, restaurante: string): Promise<Assinatura> {
  await c.realtime.setAuth();
  const canal = c.channel(`balcao:${restaurante}`, { config: { private: true } });
  const recebidos: Assinatura["recebidos"] = [];
  for (const evento of ["order_changed", "service_call_changed"]) {
    canal.on("broadcast", { event: evento }, (p) => {
      recebidos.push({ event: p.event, payload: p.payload as Record<string, unknown> });
    });
  }
  const estado = new Promise<string>((resolver) => {
    canal.subscribe((status) => {
      if (status !== "CLOSED") resolver(status);
    });
  });
  return { canal, estado, recebidos };
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ate(condicao: () => boolean, limiteMs = 4000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim && !condicao()) await esperar(25);
  return condicao();
}

/** Aviso publicado pelo próprio banco, como o gatilho faz. */
async function publicar(topico: string, evento = "order_changed") {
  await banco.admin((q) =>
    q.query("select realtime.send($1::jsonb, $2, $3, true)", [
      JSON.stringify({ op: "insert", id: "teste" }),
      evento,
      topico,
    ]),
  );
  await servidor.realtime.varrer();
}

beforeAll(async () => {
  banco = await BancoPrevia.abrir();
  servidor = await iniciarServidorSimulado({
    banco,
    segredoJwt: "segredo-de-teste-da-previa",
    chavePublicavel: CHAVE_PUBLICAVEL,
    chaveSecreta: CHAVE_SECRETA,
  });
  restauranteId = await banco.admin(async (q) => {
    const { rows } = await q.query<{ id: string }>(
      "select id from public.restaurants where slug = 'vieiras'",
    );
    return rows[0].id;
  });
  // segundo restaurante, com um funcionário
  await banco.admin(async (q) => {
    await q.exec(`
      insert into public.restaurants (id, name, slug) values ('${OUTRO_ID}', 'Outro Bar', 'outro-bar');
      insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
        values ('${OUTRO_FUNC_ID}', 'authenticated', 'authenticated', 'balcao@outro.test', now(), '{}', '{}');
      insert into public.profiles (id, restaurant_id, full_name, role)
        values ('${OUTRO_FUNC_ID}', '${OUTRO_ID}', 'Balcão do Outro Bar', 'staff');
    `);
  });
});

afterAll(async () => {
  for (const c of clientes) await c.removeAllChannels();
  await servidor?.fechar();
  await banco?.fechar();
});

describe("canal privado do balcão (supabase-js)", () => {
  it("o funcionário se inscreve e recebe o aviso do pedido criado por ele, em menos de 2 s", async () => {
    const c = await funcionario();
    const a = await assinar(c, restauranteId);
    expect(await a.estado).toBe("SUBSCRIBED");

    const antes = Date.now();
    const r = await c.rpc("create_test_order");
    expect(r.error).toBeNull();
    expect(await ate(() => a.recebidos.length > 0, 2000)).toBe(true);
    expect(Date.now() - antes).toBeLessThan(2000);
    expect(a.recebidos[0].event).toBe("order_changed");
    expect(a.recebidos[0].payload).toMatchObject({ op: "insert" });
    expect(typeof a.recebidos[0].payload.public_id).toBe("string");

    // mudança de status por outra aba (mesma conta): chega também
    const publicId = a.recebidos[0].payload.public_id as string;
    const outraAba = await funcionario();
    const antes2 = a.recebidos.length;
    const av = await outraAba.rpc("advance_order", { p_public_id: publicId });
    expect(av.error).toBeNull();
    expect(await ate(() => a.recebidos.length > antes2, 2000)).toBe(true);
    expect(a.recebidos.at(-1)?.payload).toMatchObject({ op: "update", public_id: publicId });
  });

  it("sair do canal (unsubscribe) para de receber", async () => {
    const c = await funcionario();
    const a = await assinar(c, restauranteId);
    expect(await a.estado).toBe("SUBSCRIBED");
    await publicar(`balcao:${restauranteId}`);
    expect(await ate(() => a.recebidos.length === 1)).toBe(true);
    await a.canal.unsubscribe();
    await esperar(150);
    await publicar(`balcao:${restauranteId}`);
    await esperar(300);
    expect(a.recebidos).toHaveLength(1);
  });
});

describe("isolamento entre restaurantes e acesso anônimo", () => {
  it("outro restaurante e anônimo são recusados no canal; quem é do restaurante entra", async () => {
    const vieiras = await funcionario();
    const outro = await funcionarioDeOutro();
    const anonimo = createClient(servidor.url, CHAVE_PUBLICAVEL, {
      auth: { persistSession: false },
    });
    clientes.push(anonimo);

    expect(await (await assinar(vieiras, restauranteId)).estado).toBe("SUBSCRIBED");
    expect(await (await assinar(outro, OUTRO_ID)).estado).toBe("SUBSCRIBED");

    // o funcionário de um não assina o tópico do outro
    expect(await (await assinar(outro, restauranteId)).estado).toBe("CHANNEL_ERROR");
    expect(await (await assinar(vieiras, OUTRO_ID)).estado).toBe("CHANNEL_ERROR");
    // anônimo (só a chave publicável) não assina canal privado de ninguém
    expect(await (await assinar(anonimo, restauranteId)).estado).toBe("CHANNEL_ERROR");
  });

  it("os avisos de um restaurante não vazam para o outro", async () => {
    const vieiras = await funcionario();
    const outro = await funcionarioDeOutro();
    const a = await assinar(vieiras, restauranteId);
    const b = await assinar(outro, OUTRO_ID);
    expect(await a.estado).toBe("SUBSCRIBED");
    expect(await b.estado).toBe("SUBSCRIBED");

    await publicar(`balcao:${restauranteId}`, "order_changed");
    expect(await ate(() => a.recebidos.length === 1)).toBe(true);
    await esperar(300);
    expect(b.recebidos).toHaveLength(0);

    await publicar(`balcao:${OUTRO_ID}`, "service_call_changed");
    expect(await ate(() => b.recebidos.length === 1)).toBe(true);
    await esperar(300);
    expect(a.recebidos).toHaveLength(1);
    expect(b.recebidos[0].event).toBe("service_call_changed");
  });

  it("um tópico malformado também é recusado", async () => {
    const c = await funcionario();
    expect(await (await assinar(c, "nao-e-uuid")).estado).toBe("CHANNEL_ERROR");
  });
});

describe("protocolo cru (vsn 2.0.0)", () => {
  type Quadro = [string | null, string | null, string, string, Record<string, unknown>];

  function conectar(chave: string | null = CHAVE_PUBLICAVEL) {
    const base = servidor.url.replace("http", "ws");
    const url = `${base}/realtime/v1/websocket?${chave ? `apikey=${chave}&` : ""}vsn=2.0.0`;
    const ws = new WebSocket(url);
    const fila: Quadro[] = [];
    ws.on("message", (d) => fila.push(JSON.parse(d.toString()) as Quadro));
    const abrir = new Promise<void>((resolver, rejeitar) => {
      ws.once("open", () => resolver());
      ws.once("error", rejeitar);
      ws.once("unexpected-response", (_req, res) => rejeitar(new Error(`HTTP ${res.statusCode}`)));
    });
    const proximo = async (filtro: (q: Quadro) => boolean, limiteMs = 3000): Promise<Quadro> => {
      const fim = Date.now() + limiteMs;
      while (Date.now() < fim) {
        const i = fila.findIndex(filtro);
        if (i >= 0) return fila.splice(i, 1)[0];
        await esperar(15);
      }
      throw new Error("quadro esperado não chegou");
    };
    return { ws, abrir, proximo, fila };
  }

  it("sem apikey ou com apikey errada o handshake é recusado", async () => {
    await expect(conectar(null).abrir).rejects.toThrow("HTTP 401");
    await expect(conectar("sb_publishable_errada").abrir).rejects.toThrow("HTTP 401");
  });

  it("heartbeat, join privado, renovação de token e saída", async () => {
    const sessao = await servidor.auth.emitirSessao(
      (await banco.admin(async (q) => {
        const { rows } = await q.query<{ id: string }>(
          "select id from public.profiles where role = 'staff' and restaurant_id = $1 limit 1",
          [restauranteId],
        );
        return rows[0].id;
      })) as string,
    );
    if (ehErroAuth(sessao)) throw new Error(sessao.corpo.msg);

    const { ws, abrir, proximo } = conectar();
    await abrir;
    const topic = `realtime:balcao:${restauranteId}`;

    ws.send(JSON.stringify([null, "1", "phoenix", "heartbeat", {}]));
    const bat = await proximo((q) => q[2] === "phoenix");
    expect(bat[3]).toBe("phx_reply");
    expect(bat[4]).toMatchObject({ status: "ok" });

    // sem token: recusado, com a razão
    ws.send(JSON.stringify(["j0", "2", topic, "phx_join", { config: { private: true } }]));
    const semToken = await proximo((q) => q[1] === "2");
    expect(semToken[4]).toMatchObject({ status: "error" });

    // token de lixo
    ws.send(
      JSON.stringify([
        "j0",
        "3",
        topic,
        "phx_join",
        { config: { private: true }, access_token: "x.y.z" },
      ]),
    );
    expect((await proximo((q) => q[1] === "3"))[4]).toMatchObject({ status: "error" });

    // token bom
    ws.send(
      JSON.stringify([
        "j1",
        "4",
        topic,
        "phx_join",
        { config: { private: true }, access_token: sessao.access_token },
      ]),
    );
    const ok = await proximo((q) => q[1] === "4");
    expect(ok[0]).toBe("j1");
    expect(ok[4]).toMatchObject({ status: "ok", response: { postgres_changes: [] } });

    // aviso entregue com o join_ref do canal
    await publicar(`balcao:${restauranteId}`);
    const aviso = await proximo((q) => q[3] === "broadcast");
    expect(aviso[0]).toBe("j1");
    expect(aviso[2]).toBe(topic);
    expect(aviso[4]).toMatchObject({ type: "broadcast", event: "order_changed" });

    // renovação com token bom: ok
    ws.send(
      JSON.stringify(["j1", "5", topic, "access_token", { access_token: sessao.access_token }]),
    );
    expect((await proximo((q) => q[1] === "5"))[4]).toMatchObject({ status: "ok" });

    // renovação com token inválido: erro e o canal é fechado
    ws.send(JSON.stringify(["j1", "6", topic, "access_token", { access_token: "lixo" }]));
    expect((await proximo((q) => q[1] === "6"))[4]).toMatchObject({ status: "error" });
    await proximo((q) => q[3] === "phx_close");
    await publicar(`balcao:${restauranteId}`);
    await expect(proximo((q) => q[3] === "broadcast", 400)).rejects.toThrow("não chegou");

    // entra de novo e sai (phx_leave)
    ws.send(
      JSON.stringify([
        "j2",
        "7",
        topic,
        "phx_join",
        { config: { private: true }, access_token: sessao.access_token },
      ]),
    );
    expect((await proximo((q) => q[1] === "7"))[4]).toMatchObject({ status: "ok" });
    ws.send(JSON.stringify(["j2", "8", topic, "phx_leave", {}]));
    expect((await proximo((q) => q[1] === "8"))[4]).toMatchObject({ status: "ok" });
    await proximo((q) => q[3] === "phx_close");
    ws.close();
  });
});
