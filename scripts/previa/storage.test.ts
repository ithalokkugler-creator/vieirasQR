import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BancoPrevia } from "./banco.mts";
import { CHAVE_PUBLICAVEL, CHAVE_SECRETA, SEED_PATH } from "./config.mts";
import { iniciarServidorSimulado, type ServidorSimulado } from "./servidor.mts";

/**
 * O Storage simulado da prévia (scripts/previa/storage.mts), testado de fora para dentro com o
 * supabase-js de verdade (o mesmo cliente que o app usa): envio, leitura pública, apagar e listar,
 * as policies de storage.objects valendo (funcionário de outro restaurante, anônimo, caminho
 * errado), limites do balde (tipo e tamanho), e os arquivos em disco.
 */

const BUCKET = "bebidas";
const VIEIRAS = "11111111-1111-4111-8111-111111111111";
const OUTRO = "22222222-2222-4222-8222-222222222222";
const OUTRO_PRODUTO = "d0000000-0000-4000-8000-000000000001";
const SENHA_OUTRO = "senha-so-do-teste-1";

let pasta: string;
let banco: BancoPrevia;
let servidor: ServidorSimulado;
let brahma: string;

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

async function entrar(conta: { email: string; password: string }) {
  const c = cliente();
  const { error } = await c.auth.signInWithPassword(conta);
  expect(error).toBeNull();
  return c;
}

const hex = (c: string) => c.repeat(32);
const caminho = (produto: string, h: string, lado: 320 | 960, restaurante = VIEIRAS) =>
  `${restaurante}/${produto}/${h}-${lado}.webp`;

/** Bytes que parecem um WebP (a prévia não decodifica imagem, só guarda). */
function webp(tamanho = 2000, preenchimento = 7): Blob {
  const bytes = new Uint8Array(tamanho).fill(preenchimento);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  return new Blob([bytes], { type: "image/webp" });
}

beforeAll(async () => {
  pasta = mkdtempSync(path.join(os.tmpdir(), "previa-storage-"));
  banco = await BancoPrevia.abrir();
  servidor = await iniciarServidorSimulado({
    banco,
    segredoJwt: "segredo-de-teste-da-previa",
    chavePublicavel: CHAVE_PUBLICAVEL,
    chaveSecreta: CHAVE_SECRETA,
    urlApp: "http://127.0.0.1:3999",
    pastaDeDados: pasta,
  });
  brahma = (await banco.admin(
    async (q) =>
      (
        await q.query<{ id: string }>(
          "select id from public.products where restaurant_id = $1 and name = 'Brahma 600 ml'",
          [VIEIRAS],
        )
      ).rows[0].id,
  ))!;
  // um segundo restaurante, com dono e uma bebida
  await banco.admin((q) =>
    q.exec(`
      insert into public.restaurants (id, name, slug) values ('${OUTRO}', 'Outro Bar', 'outro-bar');
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
        values ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
                'dono@outro.test', extensions.crypt('${SENHA_OUTRO}', extensions.gen_salt('bf')), now(), '{}'::jsonb, '{}'::jsonb, now(), now());
      insert into public.profiles (id, restaurant_id, full_name, role)
        values ('b0000000-0000-4000-8000-000000000001', '${OUTRO}', 'Dono do Outro Bar', 'owner');
      insert into public.categories (id, restaurant_id, name) values ('c0000000-0000-4000-8000-000000000001', '${OUTRO}', 'Cervejas');
      insert into public.products (id, restaurant_id, category_id, name, price_cents)
        values ('${OUTRO_PRODUTO}', '${OUTRO}', 'c0000000-0000-4000-8000-000000000001', 'Cerveja do Outro Bar', 1000);
    `),
  );
}, 120_000);

afterAll(async () => {
  await servidor?.fechar();
  await banco?.fechar();
  rmSync(pasta, { recursive: true, force: true });
});

describe("envio e leitura pública", () => {
  it("dono envia a miniatura e a foto cheia; qualquer um lê pelo endereço público, com cache longo", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const h = hex("a");
    const miniatura = caminho(brahma, h, 320);
    const cheia = caminho(brahma, h, 960);

    for (const [alvo, tam] of [
      [miniatura, 3000],
      [cheia, 9000],
    ] as const) {
      const r = await dono.storage
        .from(BUCKET)
        .upload(alvo, webp(tam), { contentType: "image/webp", cacheControl: "31536000" });
      expect(r.error, alvo).toBeNull();
      expect(r.data).toMatchObject({ path: alvo, fullPath: `${BUCKET}/${alvo}` });
      expect(r.data?.id).toBeTruthy();
    }

    // leitura pública: sem chave, sem sessão (é o que o <img> do cardápio faz)
    const url = `${servidor.url}/storage/v1/object/public/${BUCKET}/${miniatura}`;
    const lida = await fetch(url);
    expect(lida.status).toBe(200);
    expect(lida.headers.get("content-type")).toBe("image/webp");
    expect(lida.headers.get("cache-control")).toBe("max-age=31536000");
    expect((await lida.arrayBuffer()).byteLength).toBe(3000);
    const etag = lida.headers.get("etag")!;
    expect(etag).toBeTruthy();
    expect((await fetch(url, { headers: { "if-none-match": etag } })).status).toBe(304);
    const head = await fetch(url, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("3000");

    // o endereço que o app monta com drinkImageUrl() é o mesmo
    expect(dono.storage.from(BUCKET).getPublicUrl(miniatura).data.publicUrl).toBe(url);
  });

  it("os bytes ficam em disco, com o id do objeto como nome (nunca o caminho do usuário)", async () => {
    const arquivos = readdirSync(path.join(pasta, "storage"));
    expect(arquivos.length).toBeGreaterThanOrEqual(2);
    expect(arquivos.every((a) => /^[0-9a-f-]{36}$/.test(a))).toBe(true);
  });

  it("leitura pública de objeto que não existe: 404; balde inexistente: 404; sem chave também lê", async () => {
    const naoExiste = await fetch(
      `${servidor.url}/storage/v1/object/public/${BUCKET}/${caminho(brahma, hex("f"), 320)}`,
    );
    // como o Storage de verdade: HTTP 400 e o 404 no corpo
    expect(naoExiste.status).toBe(400);
    expect(await naoExiste.json()).toMatchObject({
      statusCode: "404",
      error: "not_found",
      code: "NoSuchKey",
    });
    const semBalde = await fetch(`${servidor.url}/storage/v1/object/public/nao-existe/x.webp`);
    expect(semBalde.status).toBe(400);
    expect(await semBalde.json()).toMatchObject({ statusCode: "404", code: "NoSuchBucket" });
  });

  it("o dono também envia; repetir o mesmo caminho dá 409, e com upsert substitui o arquivo", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const alvo = caminho(brahma, hex("b"), 320);
    expect(
      (await dono.storage.from(BUCKET).upload(alvo, webp(1000, 1), { contentType: "image/webp" }))
        .error,
    ).toBeNull();
    const repetido = await dono.storage
      .from(BUCKET)
      .upload(alvo, webp(1000, 2), { contentType: "image/webp" });
    expect(repetido.error).not.toBeNull();
    expect((repetido.error as unknown as { statusCode: string }).statusCode).toBe("409");

    const troca = await dono.storage
      .from(BUCKET)
      .upload(alvo, webp(1500, 3), { contentType: "image/webp", upsert: true });
    expect(troca.error).toBeNull();
    const lida = await fetch(`${servidor.url}/storage/v1/object/public/${BUCKET}/${alvo}`);
    expect((await lida.arrayBuffer()).byteLength).toBe(1500);
  });

  it("aceita também corpo cru (ArrayBuffer) com content-type e cache-control", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const alvo = caminho(brahma, hex("c"), 320);
    const r = await dono.storage
      .from(BUCKET)
      .upload(alvo, new Uint8Array(800).buffer, { contentType: "image/webp", cacheControl: "600" });
    expect(r.error).toBeNull();
    const lida = await fetch(`${servidor.url}/storage/v1/object/public/${BUCKET}/${alvo}`);
    expect(lida.headers.get("cache-control")).toBe("max-age=600");
  });
});

describe("limites do balde e policies de storage.objects", () => {
  it("só image/webp e até 512 KB (o balde confere antes de gravar)", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const png = await dono.storage
      .from(BUCKET)
      .upload(caminho(brahma, hex("1"), 320), new Blob(["x"], { type: "image/png" }), {
        contentType: "image/png",
      });
    expect((png.error as unknown as { statusCode: string }).statusCode).toBe("415");

    const grande = await dono.storage
      .from(BUCKET)
      .upload(caminho(brahma, hex("2"), 960), webp(512 * 1024 + 1), { contentType: "image/webp" });
    expect((grande.error as unknown as { statusCode: string }).statusCode).toBe("413");

    const limite = await dono.storage
      .from(BUCKET)
      .upload(caminho(brahma, hex("3"), 960), webp(512 * 1024), { contentType: "image/webp" });
    expect(limite.error).toBeNull();
  });

  it("caminho fora do formato ou de bebida que não existe: 403 (a policy de INSERT decide)", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    for (const ruim of [
      `${VIEIRAS}/${brahma}/${hex("4")}-640.webp`,
      `${VIEIRAS}/${brahma}/foto.webp`,
      `${VIEIRAS}/${randomUUID()}/${hex("4")}-320.webp`,
      `${VIEIRAS}/${hex("4")}-320.webp`,
      `qualquer/coisa-320.webp`,
    ]) {
      const r = await dono.storage.from(BUCKET).upload(ruim, webp(), { contentType: "image/webp" });
      expect((r.error as unknown as { statusCode: string })?.statusCode, ruim).toBe("403");
    }
  });

  it("caminho com .. ou barra repetida é recusado antes de qualquer gravação (400)", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const r = await fetch(
      `${servidor.url}/storage/v1/object/${BUCKET}/${VIEIRAS}/x%2F..%2Fy-320.webp`,
      {
        method: "POST",
        headers: {
          apikey: CHAVE_PUBLICAVEL,
          authorization: `Bearer ${(await dono.auth.getSession()).data.session!.access_token}`,
          "content-type": "image/webp",
        },
        body: new Uint8Array(10),
      },
    );
    expect(r.status).toBe(400);
  });

  it("balcão sem delegação não envia (403), não apaga e lista []; com delegação de cardápio passa a gerenciar", async () => {
    const balcao = await entrar(contaDoSeed("balcao"));
    const dono = await entrar(contaDoSeed("dono"));
    const existente = caminho(brahma, hex("a"), 320);
    const novo = caminho(brahma, hex("9"), 320);

    const envioNegado = await balcao.storage
      .from(BUCKET)
      .upload(novo, webp(), { contentType: "image/webp" });
    expect((envioNegado.error as unknown as { statusCode: string }).statusCode).toBe("403");

    const apagarNegado = await balcao.storage.from(BUCKET).remove([existente]);
    expect(apagarNegado.error).toBeNull();
    expect(apagarNegado.data).toEqual([]);
    expect(
      (await fetch(`${servidor.url}/storage/v1/object/public/${BUCKET}/${existente}`)).status,
    ).toBe(200);

    const listaNegada = await balcao.storage.from(BUCKET).list(`${VIEIRAS}/${brahma}`);
    expect(listaNegada.error).toBeNull();
    expect(listaNegada.data).toEqual([]);

    let revogado = false;
    try {
      const liberar = await dono.rpc("set_staff_delegation", {
        p_area: "menu",
        p_enabled: true,
        p_duration_minutes: 60,
      });
      expect(liberar.error).toBeNull();
      expect(liberar.data).toMatchObject({ ok: true, area: "menu", enabled: true });

      const envioLiberado = await balcao.storage
        .from(BUCKET)
        .upload(novo, webp(1200), { contentType: "image/webp" });
      expect(envioLiberado.error).toBeNull();

      const listaLiberada = await balcao.storage.from(BUCKET).list(`${VIEIRAS}/${brahma}`);
      expect(listaLiberada.error).toBeNull();
      expect(listaLiberada.data!.map((o) => o.name)).toContain(`${hex("9")}-320.webp`);

      const apagarLiberado = await balcao.storage.from(BUCKET).remove([novo]);
      expect(apagarLiberado.error).toBeNull();
      expect(apagarLiberado.data).toHaveLength(1);

      const revogar = await dono.rpc("set_staff_delegation", {
        p_area: "menu",
        p_enabled: false,
      });
      expect(revogar.error).toBeNull();
      revogado = true;
    } finally {
      if (!revogado) {
        await dono.rpc("set_staff_delegation", { p_area: "menu", p_enabled: false });
      }
    }

    const envioRevogado = await balcao.storage
      .from(BUCKET)
      .upload(novo, webp(), { contentType: "image/webp" });
    expect((envioRevogado.error as unknown as { statusCode: string }).statusCode).toBe("403");
  });

  it("anônimo (chave publicável, sem sessão) não envia nem apaga (403); sem apikey: 401", async () => {
    const anon = cliente();
    const alvo = caminho(brahma, hex("5"), 320);
    const r = await anon.storage.from(BUCKET).upload(alvo, webp(), { contentType: "image/webp" });
    expect((r.error as unknown as { statusCode: string }).statusCode).toBe("403");
    const outro = await anon.storage.from(BUCKET).remove([caminho(brahma, hex("a"), 320)]);
    expect(outro.error).toBeNull();
    expect(outro.data).toEqual([]); // nenhuma linha visível para apagar
    const semChave = await fetch(`${servidor.url}/storage/v1/object/${BUCKET}/${alvo}`, {
      method: "POST",
      headers: { "content-type": "image/webp" },
      body: new Uint8Array(10),
    });
    expect(semChave.status).toBe(401);
  });

  it("dono de OUTRO restaurante não envia na pasta do Vieiras e não apaga arquivo dele; na própria pasta pode", async () => {
    const outro = await entrar({ email: "dono@outro.test", password: SENHA_OUTRO });
    const naPastaDoVieiras = await outro.storage
      .from(BUCKET)
      .upload(caminho(brahma, hex("6"), 320), webp(), { contentType: "image/webp" });
    expect((naPastaDoVieiras.error as unknown as { statusCode: string }).statusCode).toBe("403");
    // pasta do próprio restaurante, mas bebida do Vieiras
    const bebidaAlheia = await outro.storage
      .from(BUCKET)
      .upload(caminho(brahma, hex("6"), 320, OUTRO), webp(), { contentType: "image/webp" });
    expect((bebidaAlheia.error as unknown as { statusCode: string }).statusCode).toBe("403");

    const apagar = await outro.storage.from(BUCKET).remove([caminho(brahma, hex("a"), 320)]);
    expect(apagar.data).toEqual([]);
    const aindaLa = await fetch(
      `${servidor.url}/storage/v1/object/public/${BUCKET}/${caminho(brahma, hex("a"), 320)}`,
    );
    expect(aindaLa.status).toBe(200);

    const meu = caminho(OUTRO_PRODUTO, hex("7"), 320, OUTRO);
    expect(
      (await outro.storage.from(BUCKET).upload(meu, webp(), { contentType: "image/webp" })).error,
    ).toBeNull();
  });

  it("a chave secreta (servidor) ignora as policies", async () => {
    const admin = cliente(CHAVE_SECRETA);
    const alvo = caminho(randomUUID(), hex("8"), 320);
    const r = await admin.storage.from(BUCKET).upload(alvo, webp(), { contentType: "image/webp" });
    expect(r.error).toBeNull();
    expect((await admin.storage.from(BUCKET).remove([alvo])).data).toHaveLength(1);
  });
});

describe("apagar, listar e ler com a sessão", () => {
  it("dono apaga os arquivos da própria pasta: some o objeto e o arquivo em disco", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const h = hex("d");
    const a = caminho(brahma, h, 320);
    const b = caminho(brahma, h, 960);
    await dono.storage.from(BUCKET).upload(a, webp(), { contentType: "image/webp" });
    await dono.storage.from(BUCKET).upload(b, webp(), { contentType: "image/webp" });
    const antes = readdirSync(path.join(pasta, "storage")).length;

    const r = await dono.storage.from(BUCKET).remove([a, b, caminho(brahma, hex("e"), 320)]);
    expect(r.error).toBeNull();
    expect(r.data?.map((o) => o.name).sort()).toEqual([a, b].sort());
    expect(readdirSync(path.join(pasta, "storage")).length).toBe(antes - 2);
    expect((await fetch(`${servidor.url}/storage/v1/object/public/${BUCKET}/${a}`)).status).toBe(
      400,
    ); // como o Storage de verdade: HTTP 400, 404 no corpo
  });

  it("lista a pasta da bebida (só com sessão autorizada a gerir o cardápio do restaurante)", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const lista = await dono.storage.from(BUCKET).list(`${VIEIRAS}/${brahma}`);
    expect(lista.error).toBeNull();
    expect(lista.data!.length).toBeGreaterThan(0);
    expect(lista.data!.every((o) => /-(320|960)\.webp$/.test(o.name))).toBe(true);
    const pastas = await dono.storage.from(BUCKET).list(VIEIRAS);
    expect(pastas.data!.map((o) => o.name)).toContain(brahma);

    const anon = await cliente().storage.from(BUCKET).list(`${VIEIRAS}/${brahma}`);
    expect(anon.data).toEqual([]);
    const outro = await entrar({ email: "dono@outro.test", password: SENHA_OUTRO });
    expect((await outro.storage.from(BUCKET).list(`${VIEIRAS}/${brahma}`)).data).toEqual([]);
  });

  it("download autenticado: a policy de SELECT vale", async () => {
    const dono = await entrar(contaDoSeed("dono"));
    const alvo = caminho(brahma, hex("a"), 320);
    const ok = await dono.storage.from(BUCKET).download(alvo);
    expect(ok.error).toBeNull();
    expect(ok.data!.size).toBe(3000);
    const anon = await cliente().storage.from(BUCKET).download(alvo);
    expect(anon.error).not.toBeNull();
  });

  it("baldes: só a chave secret lê; a prévia não cria baldes pela API", async () => {
    const admin = cliente(CHAVE_SECRETA);
    const baldes = await admin.storage.listBuckets();
    expect(baldes.error).toBeNull();
    expect(baldes.data!.map((b) => b.id)).toContain(BUCKET);
    const balcao = await entrar(contaDoSeed("balcao"));
    expect((await balcao.storage.listBuckets()).error).not.toBeNull();
    const criar = await admin.storage.createBucket("novo");
    expect(criar.error).not.toBeNull();
  });
});

describe("restaurar dados", () => {
  it("limpar() apaga os arquivos em disco", async () => {
    const dir = path.join(pasta, "storage");
    expect(existsSync(dir)).toBe(true);
    // o servidor expõe a limpeza por "Restaurar dados"; aqui chamamos o mesmo caminho do código
    const { ArmazenamentoSimulado } = await import("./storage.mts");
    new ArmazenamentoSimulado({ banco, dir: pasta }).limpar();
    expect(existsSync(dir)).toBe(false);
  });
});
