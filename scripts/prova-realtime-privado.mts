// Prova com o Supabase LOCAL de verdade (Realtime incluso) de que o canal privado do balcão funciona e isola.
// Uso (Supabase no ar e com o seed):  npx tsx scripts/prova-realtime-privado.mts
//
// Exige @supabase/supabase-js 2.43 ou mais novo (canal privado: config.private + realtime.setAuth()).
// O projeto usa 2.119.0.
//
// O que prova:
//   1. funcionário do Vieiras assina balcao:<vieiras> (e o dono do Vieiras também);
//   2. dono de um SEGUNDO restaurante (criado aqui) assina o próprio canal;
//   3. cada um é RECUSADO no tópico do outro, e quem não fez login é recusado nos dois;
//   4. pedido novo no Vieiras chega só no canal do Vieiras (com op e public_id, sem dado do cliente);
//   5. mudança de estado (advance_order) chega; pedido do segundo restaurante chega só no dele;
//   6. cliente nenhum consegue PUBLICAR no canal (mensagem forjada pelo funcionário não chega ao dono).
//
// Cria um restaurante e um usuário de teste com nome aleatório (rode `npm run db:reset` depois para limpar).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/database.types";

const ENV_FILE = path.resolve(process.cwd(), ".env.local");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !publishable || !secret) throw new Error("Faltam variáveis no .env.local.");
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) {
  throw new Error(`${url} não é um Supabase local: este script escreve no banco e só roda local.`);
}

// Contas de teste do seed.sql (existem só no banco local)
const BALCAO = { email: "balcao@vieiras.test", password: "N4m7Ug7vAf8vepQ5" };
const DONO = { email: "dono@vieiras.test", password: "sXr4SKNC8vekEK63" };

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient<Database>(url, secret, options);

type Mensagem = { event: string; payload: Record<string, unknown>; em: number };
type Ouvinte = {
  nome: string;
  client: SupabaseClient<Database>;
  channel: RealtimeChannel;
  recebidas: Mensagem[];
  status: string;
  erro?: string;
};

const resultados: { nome: string; ok: boolean; detalhe?: string }[] = [];
function conferir(nome: string, ok: boolean, detalhe?: string) {
  resultados.push({ nome, ok, detalhe });
  console.log(`${ok ? "OK    " : "FALHOU"}  ${nome}${detalhe ? `  (${detalhe})` : ""}`);
}
const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function entrar(conta: { email: string; password: string }) {
  const client = createClient<Database>(url!, publishable!, options);
  const { error } = await client.auth.signInWithPassword(conta);
  if (error) throw new Error(`Login de ${conta.email} falhou: ${error.message}`);
  await client.realtime.setAuth(); // canal privado usa o token do usuário
  return client;
}

/** Assina um tópico privado e espera o resultado (SUBSCRIBED ou erro/recusa). */
async function ouvir(
  nome: string,
  client: SupabaseClient<Database>,
  topic: string,
): Promise<Ouvinte> {
  const ouvinte: Ouvinte = {
    nome,
    client,
    channel: client.channel(topic, { config: { private: true } }),
    recebidas: [],
    status: "pendente",
  };
  for (const event of ["order_changed", "service_call_changed", "forjado"]) {
    ouvinte.channel.on("broadcast", { event }, (m) => {
      ouvinte.recebidas.push({
        event: m.event,
        payload: m.payload as Record<string, unknown>,
        em: Date.now(),
      });
    });
  }
  await new Promise<void>((resolve) => {
    const limite = setTimeout(() => {
      if (ouvinte.status === "pendente") ouvinte.status = "TIMED_OUT";
      resolve();
    }, 8000);
    ouvinte.channel.subscribe((status, err) => {
      ouvinte.status = status;
      if (err) ouvinte.erro = err.message;
      clearTimeout(limite);
      resolve();
    });
  });
  return ouvinte;
}

async function esperarMensagem(o: Ouvinte, aPartirDe: number, ms = 6000) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    const achada = o.recebidas.filter((m) => m.em >= aPartirDe);
    if (achada.length > 0) return achada;
    await esperar(100);
  }
  return [];
}

// ------------------------------------------------------------------------------------------
// Preparação: restaurante B e o dono dele (nomes aleatórios, só no banco local)
// ------------------------------------------------------------------------------------------
const sufixo = randomUUID().slice(0, 8);
const emailB = `prova-${sufixo}@outro.test`;
const senhaB = `P-${randomUUID()}`;

const vieiras = (await admin.from("restaurants").select("id").eq("slug", "vieiras").single()).data!;
const restB = (
  await admin
    .from("restaurants")
    .insert({ name: `Prova ${sufixo}`, slug: `prova-${sufixo}`, require_live_panel: false })
    .select("id")
    .single()
).data!;
const userB = (
  await admin.auth.admin.createUser({ email: emailB, password: senhaB, email_confirm: true })
).data.user!;
await admin
  .from("profiles")
  .insert({ id: userB.id, restaurant_id: restB.id, full_name: "Dono da prova", role: "owner" });
const cat = (
  await admin
    .from("categories")
    .insert({ restaurant_id: restB.id, name: "Bebidas" })
    .select("id")
    .single()
).data!;
const prodB = (
  await admin
    .from("products")
    .insert({
      restaurant_id: restB.id,
      category_id: cat.id,
      name: "Água da prova",
      price_cents: 500,
    })
    .select("id")
    .single()
).data!;
const area = (
  await admin
    .from("floor_areas")
    .insert({ restaurant_id: restB.id, name: "Salão" })
    .select("id")
    .single()
).data!;
const mesaB = (
  await admin
    .from("tables")
    .insert({ restaurant_id: restB.id, area_id: area.id, number: 1, x: 0, y: 0, w: 10, h: 10 })
    .select("id")
    .single()
).data!;

const mesa1 = (
  await admin
    .from("tables")
    .select("qr_token")
    .eq("restaurant_id", vieiras.id)
    .eq("number", 1)
    .single()
).data!;
const brahma = (
  await admin
    .from("products")
    .select("id")
    .eq("restaurant_id", vieiras.id)
    .eq("name", "Brahma 600 ml")
    .single()
).data!;
await admin
  .from("restaurants")
  .update({ require_live_panel: true, panel_last_seen_at: new Date().toISOString() })
  .eq("id", vieiras.id);

const topicoA = `balcao:${vieiras.id}`;
const topicoB = `balcao:${restB.id}`;

const versao = (
  JSON.parse(
    readFileSync(path.resolve("node_modules/@supabase/supabase-js/package.json"), "utf8"),
  ) as { version: string }
).version;
console.log(`supabase-js ${versao}`);
console.log(`Vieiras ${vieiras.id}  |  restaurante da prova ${restB.id}\n`);

const clienteBalcao = await entrar(BALCAO);
const clienteDono = await entrar(DONO);
const clienteB = await entrar({ email: emailB, password: senhaB });
const clienteAnon = createClient<Database>(url, publishable, options); // sem login

// 1 a 3: quem assina o quê
const balcaoA = await ouvir("balcão do Vieiras em A", clienteBalcao, topicoA);
const donoA = await ouvir("dono do Vieiras em A", clienteDono, topicoA);
const donoB = await ouvir("dono do restaurante B em B", clienteB, topicoB);
conferir(
  "funcionário do Vieiras assina o tópico do Vieiras",
  balcaoA.status === "SUBSCRIBED",
  balcaoA.status,
);
conferir("dono do Vieiras assina o tópico do Vieiras", donoA.status === "SUBSCRIBED", donoA.status);
conferir("dono do restaurante B assina o tópico dele", donoB.status === "SUBSCRIBED", donoB.status);

const balcaoEmB = await ouvir("balcão do Vieiras em B", clienteBalcao, topicoB);
const donoBEmA = await ouvir("dono de B em A", clienteB, topicoA);
const anonA = await ouvir("anon em A", clienteAnon, topicoA);
const anonB = await ouvir("anon em B", clienteAnon, topicoB);
conferir(
  "funcionário do Vieiras é RECUSADO no tópico do restaurante B",
  balcaoEmB.status !== "SUBSCRIBED",
  `${balcaoEmB.status} ${balcaoEmB.erro ?? ""}`,
);
conferir(
  "dono do restaurante B é RECUSADO no tópico do Vieiras",
  donoBEmA.status !== "SUBSCRIBED",
  `${donoBEmA.status} ${donoBEmA.erro ?? ""}`,
);
conferir(
  "visitante sem login é recusado no tópico do Vieiras",
  anonA.status !== "SUBSCRIBED",
  `${anonA.status} ${anonA.erro ?? ""}`,
);
conferir(
  "visitante sem login é recusado no tópico do restaurante B",
  anonB.status !== "SUBSCRIBED",
  `${anonB.status} ${anonB.erro ?? ""}`,
);

// 4: pedido novo do cliente no Vieiras (pelo servidor, com a chave secret, como o site faz)
let marca = Date.now();
const pedido = await admin.rpc("place_order", {
  p_token: mesa1.qr_token,
  p_client_id: randomUUID(),
  p_idempotency_key: randomUUID(),
  p_items: [{ product_id: brahma.id, quantity: 2 }],
  p_note: "observação que não pode vazar",
});
const publicId = (pedido.data as { public_id?: string } | null)?.public_id;
conferir(
  "pedido do cliente criado",
  Boolean(publicId),
  JSON.stringify(pedido.data ?? pedido.error),
);
const recebidasA = await esperarMensagem(balcaoA, marca);
conferir(
  "funcionário do Vieiras recebe o pedido novo (order_changed, op insert, public_id)",
  recebidasA.some(
    (m) =>
      m.event === "order_changed" && m.payload.op === "insert" && m.payload.public_id === publicId,
  ),
  JSON.stringify(recebidasA.map((m) => m.payload)),
);
const recebidasDonoA = await esperarMensagem(donoA, marca, 1500);
conferir(
  "dono do Vieiras também recebe",
  recebidasDonoA.some((m) => m.payload.public_id === publicId),
);
const texto = JSON.stringify(recebidasA);
conferir(
  "a mensagem não leva dado do cliente (observação, client_id, itens, total)",
  !/observa|client|note|total|items|Brahma/i.test(texto),
  texto,
);
await esperar(1500);
conferir(
  "o canal do restaurante B NÃO recebeu o pedido do Vieiras",
  donoB.recebidas.length === 0,
  `${donoB.recebidas.length} mensagens`,
);

// 5a: o funcionário avança o pedido (função da equipe, com a sessão dele)
marca = Date.now();
const avancou = await clienteBalcao.rpc("advance_order", {
  p_public_id: publicId!,
  p_expected_status: "pending",
});
conferir(
  "advance_order pelo funcionário funciona",
  (avancou.data as { ok?: boolean } | null)?.ok === true,
  JSON.stringify(avancou.data ?? avancou.error),
);
const mudou = await esperarMensagem(balcaoA, marca);
conferir(
  "a mudança de estado chega (op update)",
  mudou.some((m) => m.payload.op === "update" && m.payload.public_id === publicId),
  JSON.stringify(mudou.map((m) => m.payload)),
);

// 5b: pedido lançado no restaurante B chega só no canal de B
marca = Date.now();
const doB = await clienteB.rpc("staff_place_order", {
  p_table_id: mesaB.id,
  p_items: [{ product_id: prodB.id, quantity: 1 }],
  p_note: "",
  p_idempotency_key: randomUUID(),
});
const publicB = (doB.data as { public_id?: string } | null)?.public_id;
conferir(
  "pedido lançado no restaurante B",
  Boolean(publicB),
  JSON.stringify(doB.data ?? doB.error),
);
const recebidasB = await esperarMensagem(donoB, marca);
conferir(
  "dono de B recebe o pedido de B",
  recebidasB.some((m) => m.payload.public_id === publicB),
);
await esperar(1500);
conferir(
  "o canal do Vieiras NÃO recebeu o pedido de B",
  !balcaoA.recebidas.some((m) => m.payload.public_id === publicB) &&
    !donoA.recebidas.some((m) => m.payload.public_id === publicB),
);

// 6: ninguém publica pelo cliente (funcionário tenta forjar uma mensagem no próprio tópico)
marca = Date.now();
const envio = await balcaoA.channel.send({
  type: "broadcast",
  event: "forjado",
  payload: { op: "insert", public_id: "00000000-0000-4000-8000-000000000000" },
});
await esperar(2500);
const forjadaChegou = donoA.recebidas.some((m) => m.event === "forjado" && m.em >= marca);
conferir(
  "mensagem forjada pelo funcionário NÃO chega a quem ouve o canal",
  !forjadaChegou,
  `resultado do envio: ${envio}`,
);

// ------------------------------------------------------------------------------------------
for (const o of [balcaoA, donoA, donoB, balcaoEmB, donoBEmA, anonA, anonB])
  await o.channel.unsubscribe();
await Promise.all(
  [clienteBalcao, clienteDono, clienteB, clienteAnon].map((c) => c.removeAllChannels()),
);
await admin.from("restaurants").update({ panel_last_seen_at: null }).eq("id", vieiras.id);

const falhas = resultados.filter((r) => !r.ok);
console.log(
  `\n${resultados.length - falhas.length} de ${resultados.length} conferências passaram.`,
);
process.exit(falhas.length === 0 ? 0 : 1);
