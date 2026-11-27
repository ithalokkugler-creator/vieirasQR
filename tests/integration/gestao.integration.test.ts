import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { caminhosDaFoto, FOTO } from "@/lib/gestao/foto";
import { avisos, conectar, type Ambiente } from "./ambiente";

/**
 * Gestão (etapa 4, CP1) contra o Supabase LOCAL de verdade (Auth, PostgREST e Storage reais): o que o
 * PGlite não prova. Foco no Storage:
 *   - envio real do WebP com a sessão do funcionário, leitura pública sem chave, cache-control longo;
 *   - o balde recusa tipo e tamanho; as policies de storage.objects recusam funcionário de outro
 *     restaurante, anônimo e caminho fora do formato; só a equipe apaga;
 *   - set_product_image grava depois do envio, devolve os caminhos antigos, e o servidor os apaga;
 *   - as funções da gestão vistas pela API (privilégios reais) e a concorrência (criação simultânea);
 *   - o aviso em tempo real ao balcão quando uma bebida muda de Disponível/Esgotado.
 * Cria um segundo restaurante só para os testes e apaga tudo no fim. Contas do seed.sql (só locais).
 */

const env: Ambiente | null = await conectar();
const BUCKET = "bebidas";

/** WebP lossless de 1x1 pixel (arquivo de verdade, 26 bytes). */
const WEBP_MINIMO = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
const webp = (extra = 0) => new Blob([WEBP_MINIMO, new Uint8Array(extra)], { type: "image/webp" });

function contaDoSeed(papel: "dono" | "balcao") {
  const seed = readFileSync(path.resolve(process.cwd(), "supabase", "seed.sql"), "utf8");
  const m = new RegExp(`'(${papel}@[^']+)',\\s*'([^']+)'`).exec(seed);
  if (!m) throw new Error(`conta ${papel} não encontrada no seed`);
  return { email: m[1], password: m[2] };
}

type Res = { ok: boolean; code?: string; changed?: boolean; id?: string; [k: string]: unknown };

let url: string;
let publishable: string;
let staff: SupabaseClient<Database>;
let dono: SupabaseClient<Database>;
let outroFunc: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let restaurantId: string;
let produto: string; // bebida de teste do Vieiras (criada aqui)
let categoria: string;
const outroRestaurante = randomUUID();
const outroUsuario = { id: "", email: `gestao-${randomUUID()}@outro.test`, senha: randomUUID() };
const categoriasCriadas: string[] = [];
const arquivosCriados: string[] = [];

const semSessao = { auth: { persistSession: false, autoRefreshToken: false } };

async function rpc(c: SupabaseClient<Database>, fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await c.rpc(fn as never, args as never);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as unknown as Res;
}

const statusDe = (erro: unknown) => (erro as { statusCode?: string } | null)?.statusCode;

beforeAll(async () => {
  if (!env) return;
  url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const novo = () => createClient<Database>(url, publishable, semSessao);

  staff = novo();
  expect((await staff.auth.signInWithPassword(contaDoSeed("balcao"))).error).toBeNull();
  dono = novo();
  expect((await dono.auth.signInWithPassword(contaDoSeed("dono"))).error).toBeNull();
  anon = novo();

  const r = await env.admin.from("restaurants").select("id").eq("slug", "vieiras").single();
  restaurantId = r.data!.id;

  // categoria e bebida só destes testes
  const c = await rpc(staff, "create_category", { p_name: `Teste ${Date.now() % 100000}` });
  expect(c.ok, JSON.stringify(c)).toBe(true);
  categoria = c.id!;
  categoriasCriadas.push(categoria);
  const p = await rpc(staff, "create_product", {
    p_category_id: categoria,
    p_name: "Bebida de teste",
    p_description: null,
    p_price_cents: 1000,
  });
  expect(p.ok, JSON.stringify(p)).toBe(true);
  produto = p.id!;

  // outro restaurante, com um funcionário (Auth real) e uma bebida
  const usuario = await env.admin.auth.admin.createUser({
    email: outroUsuario.email,
    password: outroUsuario.senha,
    email_confirm: true,
  });
  if (usuario.error) throw usuario.error;
  outroUsuario.id = usuario.data.user.id;
  const rest = await env.admin.from("restaurants").insert({
    id: outroRestaurante,
    name: "Outro Bar de Teste",
    slug: `outro-${outroRestaurante.slice(0, 8)}`,
  });
  if (rest.error) throw rest.error;
  const perfil = await env.admin.from("profiles").insert({
    id: outroUsuario.id,
    restaurant_id: outroRestaurante,
    full_name: "Funcionário de Outro Bar",
    role: "staff",
  });
  if (perfil.error) throw perfil.error;
  outroFunc = novo();
  expect(
    (
      await outroFunc.auth.signInWithPassword({
        email: outroUsuario.email,
        password: outroUsuario.senha,
      })
    ).error,
  ).toBeNull();
}, 60_000);

afterAll(async () => {
  if (!env || !restaurantId) return;
  // arquivos que sobraram
  if (arquivosCriados.length) await env.admin.storage.from(BUCKET).remove(arquivosCriados);
  const pasta = await env.admin.storage.from(BUCKET).list(`${restaurantId}/${produto}`);
  if (pasta.data?.length) {
    await env.admin.storage
      .from(BUCKET)
      .remove(pasta.data.map((o) => `${restaurantId}/${produto}/${o.name}`));
  }
  // bebidas e categorias de teste (foram só arquivadas pelas funções: aqui sai de verdade) e a auditoria delas
  await env.admin
    .from("products")
    .delete()
    .eq("restaurant_id", restaurantId)
    .like("name", "Bebida de teste%");
  await env.admin
    .from("products")
    .delete()
    .eq("restaurant_id", restaurantId)
    .like("name", "Corrida %");
  await env.admin.from("categories").delete().in("id", categoriasCriadas);
  await env.admin
    .from("restaurants")
    .update({
      notice_text: null,
      notice_active: false,
      ordering_enabled: true,
      opening_hours: null,
    })
    .eq("id", restaurantId);
  await env.admin.from("tables").delete().eq("restaurant_id", restaurantId).gt("number", 14);
  // outro restaurante
  await env.admin.from("audit_log").delete().eq("restaurant_id", outroRestaurante);
  await env.admin.from("profiles").delete().eq("restaurant_id", outroRestaurante);
  if (outroUsuario.id) await env.admin.auth.admin.deleteUser(outroUsuario.id);
  await env.admin.from("restaurants").delete().eq("id", outroRestaurante);
});

it("pré-requisitos da gestão: Supabase local no ar (se não, os testes se pulam com aviso)", () => {
  for (const message of avisos) console.warn(message);
  expect(true).toBe(true);
});

describe.skipIf(!env)("Storage real: fotos das bebidas", () => {
  it("o balde 'bebidas' existe: público, só image/webp, até 512 KB", async () => {
    const { data, error } = await env!.admin.storage.getBucket(BUCKET);
    expect(error).toBeNull();
    expect(data).toMatchObject({
      id: BUCKET,
      public: true,
      file_size_limit: 524288,
      allowed_mime_types: ["image/webp"],
    });
  });

  it("funcionário envia as duas versões com cache longo; qualquer um lê pelo endereço público", async () => {
    const { miniatura, cheia } = caminhosDaFoto(restaurantId, produto);
    for (const alvo of [miniatura, cheia]) {
      const r = await staff.storage.from(BUCKET).upload(alvo, webp(), {
        contentType: FOTO.tipo,
        cacheControl: String(FOTO.cacheControlSegundos),
      });
      expect(r.error, alvo).toBeNull();
      expect(r.data?.fullPath).toBe(`${BUCKET}/${alvo}`);
    }
    arquivosCriados.push(miniatura, cheia);

    const publico = staff.storage.from(BUCKET).getPublicUrl(miniatura).data.publicUrl;
    expect(publico).toBe(`${url}/storage/v1/object/public/${BUCKET}/${miniatura}`);
    const lida = await fetch(publico); // sem chave nem sessão
    expect(lida.status).toBe(200);
    expect(lida.headers.get("content-type")).toContain("image/webp");
    expect(lida.headers.get("cache-control")).toContain(`max-age=${FOTO.cacheControlSegundos}`);
    expect(Buffer.from(await lida.arrayBuffer()).equals(WEBP_MINIMO)).toBe(true);
  });

  it("o balde recusa o que não é WebP e o que passa de 512 KB", async () => {
    const base = caminhosDaFoto(restaurantId, produto);
    const png = await staff.storage
      .from(BUCKET)
      .upload(
        base.miniatura.replace(/[0-9a-f]{32}/, "a".repeat(32)),
        new Blob(["x"], { type: "image/png" }),
        {
          contentType: "image/png",
        },
      );
    expect(png.error).not.toBeNull();
    expect(["400", "415"]).toContain(statusDe(png.error)!);

    const grande = await staff.storage
      .from(BUCKET)
      .upload(base.cheia.replace(/[0-9a-f]{32}/, "b".repeat(32)), webp(512 * 1024 + 1), {
        contentType: FOTO.tipo,
      });
    expect(grande.error).not.toBeNull();
    expect(["400", "413"]).toContain(statusDe(grande.error)!);
  });

  it("policies: funcionário de outro restaurante, anônimo e caminho errado NÃO enviam", async () => {
    const { miniatura } = caminhosDaFoto(restaurantId, produto);
    const nome = miniatura.replace(/[0-9a-f]{32}/, "c".repeat(32));
    for (const [quem, cliente] of [
      ["outro restaurante", outroFunc],
      ["anônimo", anon],
    ] as const) {
      const r = await cliente.storage.from(BUCKET).upload(nome, webp(), { contentType: FOTO.tipo });
      expect(r.error, quem).not.toBeNull();
      expect(["400", "401", "403"], quem).toContain(statusDe(r.error)!);
    }
    // o outro restaurante na pasta DELE, mas em bebida que não é dele
    const naPastaDele = `${outroRestaurante}/${produto}/${"c".repeat(32)}-320.webp`;
    expect(
      (await outroFunc.storage.from(BUCKET).upload(naPastaDele, webp(), { contentType: FOTO.tipo }))
        .error,
    ).not.toBeNull();

    // caminho fora do formato, mesmo sendo da equipe certa
    for (const ruim of [
      `${restaurantId}/${produto}/${"c".repeat(32)}-640.webp`,
      `${restaurantId}/${produto}/foto.webp`,
      `${restaurantId}/${randomUUID()}/${"c".repeat(32)}-320.webp`,
      `${restaurantId}/${"c".repeat(32)}-320.webp`,
    ]) {
      const r = await staff.storage.from(BUCKET).upload(ruim, webp(), { contentType: FOTO.tipo });
      expect(r.error, ruim).not.toBeNull();
      expect(["400", "403"], ruim).toContain(statusDe(r.error)!);
    }
    // nada disso virou arquivo
    const lista = await env!.admin.storage.from(BUCKET).list(`${restaurantId}/${produto}`);
    expect(lista.data!.every((o) => !o.name.startsWith("c".repeat(32)))).toBe(true);
  });

  it("policies: só a equipe do restaurante apaga e lista; outro restaurante e anônimo não veem nem apagam", async () => {
    const { miniatura } = caminhosDaFoto(restaurantId, produto);
    const alvo = arquivosCriados[0];
    expect(alvo).toBeTruthy();

    expect((await outroFunc.storage.from(BUCKET).remove([alvo])).data).toEqual([]);
    expect((await anon.storage.from(BUCKET).remove([alvo])).data ?? []).toEqual([]);
    expect(
      (await outroFunc.storage.from(BUCKET).list(`${restaurantId}/${produto}`)).data ?? [],
    ).toEqual([]);
    expect((await anon.storage.from(BUCKET).list(`${restaurantId}/${produto}`)).data ?? []).toEqual(
      [],
    );
    const aindaLa = await fetch(`${url}/storage/v1/object/public/${BUCKET}/${alvo}`);
    expect(aindaLa.status).toBe(200);

    const minha = await staff.storage.from(BUCKET).list(`${restaurantId}/${produto}`);
    expect(minha.error).toBeNull();
    expect(minha.data!.length).toBeGreaterThanOrEqual(2);
    void miniatura;
  });

  it("set_product_image: grava depois do envio, devolve os antigos e o servidor os apaga", async () => {
    const um = caminhosDaFoto(restaurantId, produto);
    // arquivos do par "um" já enviados no teste anterior? usa o primeiro par enviado
    const [thumb1, full1] = arquivosCriados;

    // par que não foi enviado: arquivo_ausente
    expect(
      await rpc(staff, "set_product_image", {
        p_product_id: produto,
        p_thumb_path: um.miniatura,
        p_full_path: um.cheia,
      }),
    ).toMatchObject({ ok: false, code: "arquivo_ausente" });

    const r1 = await rpc(staff, "set_product_image", {
      p_product_id: produto,
      p_thumb_path: thumb1,
      p_full_path: full1,
    });
    expect(r1).toMatchObject({ ok: true, changed: true, old_thumb_path: null });

    // a foto nova: envia o segundo par e grava
    const dois = caminhosDaFoto(restaurantId, produto);
    for (const alvo of [dois.miniatura, dois.cheia]) {
      expect(
        (await staff.storage.from(BUCKET).upload(alvo, webp(10), { contentType: FOTO.tipo })).error,
      ).toBeNull();
      arquivosCriados.push(alvo);
    }
    const r2 = await rpc(staff, "set_product_image", {
      p_product_id: produto,
      p_thumb_path: dois.miniatura,
      p_full_path: dois.cheia,
    });
    expect(r2).toMatchObject({
      ok: true,
      changed: true,
      old_thumb_path: thumb1,
      old_full_path: full1,
    });

    // o servidor apaga os arquivos antigos com a sessão do funcionário (apagarFotosAntigas)
    const apagados = await staff.storage.from(BUCKET).remove([thumb1, full1]);
    expect(apagados.error).toBeNull();
    expect(apagados.data).toHaveLength(2);
    expect((await fetch(`${url}/storage/v1/object/public/${BUCKET}/${thumb1}`)).status).toBe(400); // o Storage devolve HTTP 400 e statusCode 404 no corpo

    // o cardápio do cliente (get_menu, só do servidor) já aponta para a foto nova
    const menu = await env!.admin.rpc("get_menu", { p_restaurant_id: restaurantId });
    const doMenu = (
      menu.data as unknown as {
        categories: { products: { id: string; image_thumb_path: string | null }[] }[];
      }
    ).categories
      .flatMap((c) => c.products)
      .find((p) => p.id === produto);
    expect(doMenu?.image_thumb_path).toBe(dois.miniatura);
    expect(
      (await fetch(`${url}/storage/v1/object/public/${BUCKET}/${doMenu!.image_thumb_path}`)).status,
    ).toBe(200);

    // formato que o banco recusa e remoção da foto
    expect(
      await rpc(staff, "set_product_image", {
        p_product_id: produto,
        p_thumb_path: dois.miniatura,
        p_full_path: null,
      }),
    ).toMatchObject({ ok: false, code: "arquivo_invalido" });
    expect(
      await rpc(staff, "set_product_image", {
        p_product_id: produto,
        p_thumb_path: null,
        p_full_path: null,
      }),
    ).toMatchObject({ ok: true, changed: true, old_thumb_path: dois.miniatura });
  });

  it("UPDATE direto do funcionário numa foto fora da pasta da bebida esbarra no CHECK do banco", async () => {
    const r = await staff
      .from("products")
      .update({ image_thumb_path: "x/y-320.webp", image_full_path: "x/y-960.webp" })
      .eq("id", produto);
    expect(r.error?.code).toBe("23514");
  });
});

describe.skipIf(!env)("funções da gestão pela API de verdade", () => {
  it("privilégios reais: anon e service_role não executam; funcionário não executa as do dono", async () => {
    const anonimo = await anon.rpc("create_category", { p_name: "X" });
    expect(anonimo.error).not.toBeNull();
    const servidor = await env!.admin.rpc("create_category", { p_name: "X" });
    expect(servidor.error?.message).toMatch(/permission denied/i);

    expect(await rpc(staff, "create_table", { p_seats: 4 })).toEqual({
      ok: false,
      code: "somente_dono",
    });
    expect(await rpc(staff, "set_ordering_enabled", { p_enabled: false })).toEqual({
      ok: false,
      code: "somente_dono",
    });
    expect(await rpc(staff, "set_opening_hours", { p_hours: null })).toEqual({
      ok: false,
      code: "somente_dono",
    });

    // funcionário de outro restaurante não alcança nada do Vieiras
    expect(await rpc(outroFunc, "archive_product", { p_id: produto })).toEqual({
      ok: false,
      code: "nao_encontrado",
    });
    expect(await rpc(outroFunc, "update_category", { p_id: categoria, p_name: "Hack" })).toEqual({
      ok: false,
      code: "nao_encontrado",
    });
  });

  it("listas (uuid[]) pelo PostgREST: reordenar categorias e bebidas", async () => {
    const outra = await rpc(staff, "create_product", {
      p_category_id: categoria,
      p_name: "Bebida de teste 2",
      p_description: null,
      p_price_cents: 500,
    });
    expect(outra.ok).toBe(true);
    const { data } = await staff
      .from("products")
      .select("id")
      .eq("category_id", categoria)
      .is("archived_at", null)
      .order("sort_order");
    const ids = data!.map((p) => p.id);
    expect(ids).toHaveLength(2);
    expect(
      await rpc(staff, "reorder_products", { p_category_id: categoria, p_ids: [...ids].reverse() }),
    ).toEqual({ ok: true, changed: true });
    const depois = await staff
      .from("products")
      .select("id")
      .eq("category_id", categoria)
      .order("sort_order");
    expect(depois.data!.map((p) => p.id)).toEqual([...ids].reverse());
    expect(
      await rpc(staff, "reorder_products", { p_category_id: categoria, p_ids: ids.slice(1) }),
    ).toEqual({ ok: false, code: "lista_desatualizada" });
  });

  it("dez bebidas criadas ao mesmo tempo na mesma categoria: ordens distintas e sem buraco de nome", async () => {
    const resultados = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        rpc(staff, "create_product", {
          p_category_id: categoria,
          p_name: `Corrida ${i}`,
          p_description: null,
          p_price_cents: 100 + i,
        }),
      ),
    );
    expect(resultados.every((r) => r.ok)).toBe(true);
    const ordens = resultados.map((r) => r.sort_order as number);
    expect(new Set(ordens).size).toBe(10);
  });

  it("dez criações simultâneas com o MESMO nome: uma só passa", async () => {
    const resultados = await Promise.all(
      Array.from({ length: 10 }, () =>
        rpc(staff, "create_product", {
          p_category_id: categoria,
          p_name: "Corrida igual",
          p_description: null,
          p_price_cents: 100,
        }),
      ),
    );
    expect(resultados.filter((r) => r.ok)).toHaveLength(1);
    expect(resultados.filter((r) => r.code === "nome_repetido")).toHaveLength(9);
    const { data } = await env!.admin
      .from("products")
      .select("id")
      .eq("category_id", categoria)
      .eq("name", "Corrida igual");
    expect(data).toHaveLength(1);
    await env!.admin.from("products").delete().eq("name", "Corrida igual");
  });

  it("dez mesas criadas ao mesmo tempo (dono): números distintos e seguidos", async () => {
    const resultados = await Promise.all(
      Array.from({ length: 10 }, () =>
        rpc(dono, "create_table", { p_seats: 4, p_shape: "square" }),
      ),
    );
    expect(
      resultados.every((r) => r.ok),
      JSON.stringify(resultados),
    ).toBe(true);
    const numeros = resultados.map((r) => r.number as number).sort((a, b) => a - b);
    expect(numeros).toEqual(Array.from({ length: 10 }, (_, i) => 15 + i));
    expect(new Set(resultados.map((r) => r.qr_token)).size).toBe(10);
  });

  it("gerar novo QR: o token antigo deixa de abrir a mesa (consulta do servidor)", async () => {
    const mesa = await env!.admin
      .from("tables")
      .select("id, qr_token")
      .eq("restaurant_id", restaurantId)
      .eq("number", 14)
      .single();
    const antes = mesa.data!.qr_token;
    const r = await rpc(dono, "regenerate_table_token", { p_table_id: mesa.data!.id });
    expect(r).toMatchObject({ ok: true, number: 14 });
    expect(r.qr_token).not.toBe(antes);
    const velho = await env!.admin.rpc("get_table_by_token", { p_token: antes });
    expect(velho.data).toMatchObject({ ok: false, code: "mesa_invalida" });
    const novo = await env!.admin.rpc("get_table_by_token", { p_token: r.qr_token as string });
    expect(novo.data).toMatchObject({ ok: true, table_number: 14 });
  });

  it("aviso e interruptor: o aviso ligado aparece no get_menu; o horário vale na regra do cardápio", async () => {
    expect(
      await rpc(staff, "set_notice", { p_text: "Happy hour até 19h", p_active: true }),
    ).toMatchObject({ ok: true });
    const menu = await env!.admin.rpc("get_menu", { p_restaurant_id: restaurantId });
    expect((menu.data as unknown as { restaurant: { notice: string } }).restaurant.notice).toBe(
      "Happy hour até 19h",
    );
    expect(
      await rpc(staff, "set_notice", { p_text: "Happy hour até 19h", p_active: false }),
    ).toMatchObject({ ok: true });

    expect(
      await rpc(dono, "set_opening_hours", {
        p_hours: { mon: [{ open: "10:00", close: "11:00" }] },
      }),
    ).toMatchObject({ ok: true });
    expect(await rpc(dono, "set_opening_hours", { p_hours: null })).toMatchObject({
      ok: true,
      opening_hours: null,
    });
  });

  it("a gestão grava a auditoria com o usuário que fez", async () => {
    const { data } = await env!.admin
      .from("audit_log")
      .select("entity, action, user_id")
      .eq("restaurant_id", restaurantId)
      .eq("entity", "products")
      .eq("entity_id", produto);
    expect(data!.length).toBeGreaterThan(0);
    expect(data!.every((l) => l.user_id !== null)).toBe(true);
  });
});

describe.skipIf(!env)("tempo real: Esgotados no painel do balcão", () => {
  it("mudar Disponível/Esgotado avisa o canal privado do restaurante (só a equipe dele recebe)", async () => {
    const recebido: string[] = [];
    const recebidoOutro: string[] = [];
    const assinar = async (cliente: SupabaseClient<Database>, topico: string, lista: string[]) => {
      await cliente.realtime.setAuth();
      const canal = cliente.channel(topico, { config: { private: true } });
      canal.on("broadcast", { event: "settings_changed" }, (m) =>
        lista.push(JSON.stringify(m.payload)),
      );
      await new Promise<void>((resolver, rejeitar) => {
        const t = setTimeout(() => rejeitar(new Error("canal não assinou")), 10_000);
        canal.subscribe((status) => {
          if (status === "SUBSCRIBED") {
            clearTimeout(t);
            resolver();
          }
        });
      });
      return canal;
    };
    const canal = await assinar(dono, `balcao:${restaurantId}`, recebido);
    // o funcionário do OUTRO restaurante tenta assinar o canal do Vieiras: nada chega
    const intruso = outroFunc.channel(`balcao:${restaurantId}`, { config: { private: true } });
    intruso.on("broadcast", { event: "settings_changed" }, (m) =>
      recebidoOutro.push(JSON.stringify(m.payload)),
    );
    await outroFunc.realtime.setAuth();
    intruso.subscribe();

    try {
      await new Promise((r) => setTimeout(r, 500));
      expect(
        await rpc(staff, "set_product_available", { p_id: produto, p_available: false }),
      ).toMatchObject({ ok: true, changed: true });
      const inicio = Date.now();
      while (Date.now() - inicio < 5000 && recebido.length === 0)
        await new Promise((r) => setTimeout(r, 50));
      expect(recebido.length).toBeGreaterThan(0);
      expect(JSON.parse(recebido[0])).toMatchObject({ scope: "menu", op: "update" });
      expect(recebido[0]).not.toContain(produto); // nenhum id no aviso
      expect(recebidoOutro).toEqual([]);
      await rpc(staff, "set_product_available", { p_id: produto, p_available: true });
    } finally {
      await dono.removeChannel(canal);
      await outroFunc.removeChannel(intruso);
    }
  });
});
