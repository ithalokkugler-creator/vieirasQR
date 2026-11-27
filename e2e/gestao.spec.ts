import { expect, test } from "./base";
import { historiaDaGestao, historiaDasCategorias } from "./gestao-apoio";
import {
  historiaDaImpressaoDeQr,
  historiaDasMesas,
  historiaDoAviso,
  historiaDoCardapioImpresso,
  historiaDoFuncionamento,
} from "./gestao-cp3-apoio";
import {
  historiaDaAcessibilidade,
  historiaDaAcessibilidadeDasFolhas,
  historiaDaBarraEmUmaLinha,
} from "./gestao-cp4-apoio";
import { BALCAO, DONO, entrar, entrarEIniciar, instrumentarAudio } from "./painel-apoio";
import { painelVivo } from "../tests/apoio/painel-vivo";
import { carregarDados, limparPedidos, supabaseLocal, type Dados } from "./ambiente";

/**
 * Gestão do cardápio (etapa 4, checkpoint 2) com o Supabase local de verdade (Docker) e o app de
 * produção: o critério de pronto da seção 17, "um funcionário cadastra uma bebida com foto e ela
 * aparece no celular", com o Storage real (envio do WebP, leitura pública com cache longo). A história é a
 * mesma da prévia (e2e/gestao-apoio.ts). Usa a mesa 8 e apaga o que cria (a bebida é arquivada pela
 * própria tela).
 */

const { admin } = supabaseLocal();
const MESA = 8;
let dados: Dados;

test.beforeAll(async () => {
  dados = await carregarDados(admin);
});

async function limpar() {
  await limparPedidos(admin, dados.restaurantId, [MESA]);
  await admin
    .from("restaurants")
    .update({
      staff_can_manage_menu: false,
      staff_menu_access_until: null,
      staff_can_manage_tables_qr: false,
      staff_tables_qr_access_until: null,
    })
    .eq("id", dados.restaurantId);
  await painelVivo(admin);
}
test.beforeEach(limpar);
test.afterAll(limpar);

async function liberarCardapioTemporario() {
  const { error } = await admin
    .from("restaurants")
    .update({ staff_can_manage_menu: true, staff_menu_access_until: null })
    .eq("id", dados.restaurantId);
  if (error) throw error;
}

test("o funcionário cadastra uma bebida com foto e ela aparece no celular (Storage real)", async ({
  browser,
  page,
  context,
}, info) => {
  await liberarCardapioTemporario();
  await instrumentarAudio(context);
  await entrarEIniciar(page);
  const base = info.project.use.baseURL!;
  const medidas = await historiaDaGestao({
    page,
    browser,
    base,
    mesaUrl: `/m/${dados.tokens[MESA]}`,
    capturar: (p, nome) => p.screenshot({ path: `e2e/capturas/gestao-${nome}.png` }),
  });
  console.log(
    `[gestão] foto: miniatura ${medidas.miniaturaBytes} B, cheia ${medidas.cheiaBytes} B`,
  );
});

test("categorias: criar, renomear, nome repetido, mover e apagar (Supabase local)", async ({
  page,
}) => {
  await liberarCardapioTemporario();
  await entrarEIniciar(page);
  await historiaDasCategorias(page);
});

// ---------------------------------------------------------------------------------------
// Checkpoint 3: aviso, funcionamento, mesas, QR e cardápio impresso (as mesmas histórias da prévia)
// ---------------------------------------------------------------------------------------
async function restaurarFuncionamento() {
  const { error } = await admin
    .from("restaurants")
    .update({
      notice_text: null,
      notice_active: false,
      ordering_enabled: true,
      opening_hours: null,
      ordering_paused_until: null,
    })
    .eq("id", dados.restaurantId);
  if (error) throw error;
}

async function entrarComoDono(page: import("@playwright/test").Page) {
  await entrar(page, DONO);
}

test("aviso no cardápio (funcionário): o celular acompanha (Supabase local)", async ({
  browser,
  page,
  context,
}, info) => {
  await liberarCardapioTemporario();
  await instrumentarAudio(context);
  await entrarEIniciar(page);
  try {
    await historiaDoAviso({
      page,
      browser,
      base: info.project.use.baseURL!,
      mesaUrl: `/m/${dados.tokens[MESA]}`,
    });
  } finally {
    await restaurarFuncionamento();
  }
});

test("funcionamento (dono): aceitar pedidos e horário por dia (Supabase local)", async ({
  browser,
  page,
  context,
}, info) => {
  await instrumentarAudio(context);
  await entrarComoDono(page);
  try {
    await historiaDoFuncionamento({
      dono: page,
      browser,
      base: info.project.use.baseURL!,
      mesaUrl: `/m/${dados.tokens[MESA]}`,
      capturar: (p, nome) => p.screenshot({ path: `e2e/capturas/gestao-cp3-${nome}.png` }),
    });
  } finally {
    await restaurarFuncionamento();
  }
});

test("mesas (dono): nova mesa, novo QR, desativar e pedido aberto (Supabase local)", async ({
  browser,
  page,
  context,
}, info) => {
  await instrumentarAudio(context);
  await entrarComoDono(page);
  const antes = (
    await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("is_technical", false)
  ).data!.length;
  let numeroNovo: number | null = null;
  try {
    const r = await historiaDasMesas({
      dono: page,
      browser,
      base: info.project.use.baseURL!,
      mesasAntes: antes,
    });
    numeroNovo = r.numeroNovo;
  } finally {
    // apaga a mesa criada e os pedidos dela (a semente volta a ter só as suas mesas)
    const criada = await admin
      .from("tables")
      .select("id, number")
      .eq("restaurant_id", dados.restaurantId)
      .eq("is_technical", false)
      .gt("number", antes);
    for (const m of criada.data ?? []) {
      await limparPedidos(admin, dados.restaurantId, [m.number]);
      await admin.from("session_tabs").delete().eq("table_id", m.id);
      await admin.from("table_sessions").delete().eq("table_id", m.id);
      const apagou = await admin.from("tables").delete().eq("id", m.id);
      if (apagou.error) throw apagou.error;
    }
    expect(numeroNovo).not.toBeNull();
  }
});

test("imprimir QR codes e cardápio: mm, QR decodificado, preto no branco e PDF (Supabase local)", async ({
  page,
  context,
}, info) => {
  await instrumentarAudio(context);
  await entrar(page, DONO);
  const base = info.project.use.baseURL!;
  const origem = new URL(base).origin;
  const ativas = (
    await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("is_technical", false)
      .eq("active", true)
  ).data!.length;
  const contar = async (disponivel?: boolean) => {
    let q = admin
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", dados.restaurantId)
      .is("archived_at", null);
    if (disponivel !== undefined) q = q.eq("is_available", disponivel);
    return (await q).count!;
  };
  const bebidas = await contar();
  const primeira = (
    await admin
      .from("products")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .is("archived_at", null)
      .eq("is_available", true)
      .limit(1)
      .single()
  ).data!;
  try {
    await admin.from("products").update({ is_available: false }).eq("id", primeira.id);
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
    await historiaDaImpressaoDeQr({
      dono: page,
      restaurante: "Vieiras",
      enderecoEsperado: async (n) => `${siteUrl || origem}/m/${dados.tokens[n]}`,
      mesasAtivas: ativas,
      avisoDeDominio: siteUrl
        ? null
        : `Atenção: este QR aponta para ${origem}, que só funciona neste computador. Antes de imprimir para o salão, configure o domínio próprio.`,
    });
    await historiaDoCardapioImpresso({
      page,
      restaurante: "Vieiras",
      bebidas,
      esgotadas: await contar(false),
    });
  } finally {
    await admin.from("products").update({ is_available: true }).eq("id", primeira.id);
  }
});

// ---------------------------------------------------------------------------------------
// Checkpoint 4: barra em uma linha e acessibilidade das telas novas (as mesmas histórias da prévia)
// ---------------------------------------------------------------------------------------
test("barra do topo em uma linha a 1280x720 e 1366x768, para funcionário e dono (Supabase local)", async ({
  browser,
  page,
  context,
}, info) => {
  const base = info.project.use.baseURL!;
  await instrumentarAudio(context);
  await entrarEIniciar(page); // funcionário
  const contextoDoDono = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  await instrumentarAudio(contextoDoDono);
  const dono = await contextoDoDono.newPage();
  try {
    await entrarComoDono(dono);
    await historiaDaBarraEmUmaLinha({
      funcionario: page,
      dono,
      browser,
      base,
      mesaUrl: `/m/${dados.tokens[MESA]}`,
      bebida: "Brahma 600 ml",
      capturar: (p, nome) => p.screenshot({ path: `e2e/capturas/gestao-cp4-${nome}.png` }),
    });
  } finally {
    await restaurarFuncionamento();
    await contextoDoDono.close();
  }
});

test("acessibilidade e temas das telas novas (axe, contraste, foco, Tab, texto cortado e zoom de 200%) (Supabase local)", async ({
  browser,
  page,
  context,
}, info) => {
  test.setTimeout(240_000);
  await instrumentarAudio(context);
  await entrar(page, DONO, "/gestao/cardapio");
  const ctxFunc = await browser.newContext({ baseURL: info.project.use.baseURL!, locale: "pt-BR" });
  const funcS0 = await ctxFunc.newPage();
  await entrar(funcS0, BALCAO);
  try {
    await historiaDaAcessibilidade({
      dono: page,
      funcionarioS0: funcS0,
      capturar: (p, nome) => p.screenshot({ path: `e2e/capturas/gestao-cp4-${nome}.png` }),
    });
    await historiaDaAcessibilidadeDasFolhas(page);
  } finally {
    await ctxFunc.close();
    await admin
      .from("products")
      .update({ is_available: true })
      .eq("restaurant_id", dados.restaurantId);
    await restaurarFuncionamento();
  }
});
