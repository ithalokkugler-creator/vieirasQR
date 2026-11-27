import { type Page, type TestInfo } from "@playwright/test";
import { expect, test } from "./base";
import { carregarDados, limparPedidos, supabaseLocal, type Dados } from "./ambiente";
import { painelVivo } from "../tests/apoio/painel-vivo";
import { semRolagemHorizontal, textosSemContraste } from "./apoio";

/**
 * Telas do cliente (checkpoint 3): cardápio (C1), detalhes (C2) e conferir e enviar (C3), com o app
 * de produção (`next start`) e o Supabase local de verdade. Rodam nos dois celulares emulados.
 *
 * Cada celular usa as suas mesas (o limite de 6 pedidos por mesa a cada 10 minutos e o de 3
 * pendentes por aparelho não atrapalham), e a bebida que se esgota no banco é diferente em cada um.
 */

const { admin } = supabaseLocal();

const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";

type Plano = { mesaPrincipal: number; mesaEsgotado: number; bebidaEsgotada: string };
const PLANOS: Record<string, Plano> = {
  "pixel-7": { mesaPrincipal: 11, mesaEsgotado: 13, bebidaEsgotada: "Guaraná Antarctica lata" },
  "iphone-13": { mesaPrincipal: 12, mesaEsgotado: 14, bebidaEsgotada: "Coca-Cola 2 L" },
};
const plano = (info: TestInfo) => PLANOS[info.project.name];
const TODAS_AS_MESAS = Object.values(PLANOS).flatMap((p) => [p.mesaPrincipal, p.mesaEsgotado]);

let dados: Dados;

test.beforeAll(async () => {
  dados = await carregarDados(admin);
  await limparPedidos(admin, dados.restaurantId, TODAS_AS_MESAS);
});

// O seed exige painel vivo (require_live_panel = true): batimento recente antes de cada teste.
test.beforeEach(async () => {
  await painelVivo(admin);
});

test.afterAll(async () => {
  await admin
    .from("restaurants")
    .update({ ordering_paused_until: null })
    .eq("id", dados.restaurantId);
  await admin
    .from("products")
    .update({ is_available: true })
    .eq("restaurant_id", dados.restaurantId);
  await limparPedidos(admin, dados.restaurantId, TODAS_AS_MESAS);
});

// ---------------------------------------------------------------------------------------
// Ajudantes
// ---------------------------------------------------------------------------------------
const urlDaMesa = (numero: number) => `/m/${dados.tokens[numero]}`;

/** Espera o JavaScript da página assumir (antes disso os botões ainda não fazem nada). */
async function esperarHidratar(page: Page, tela: "cardapio" | "conferir") {
  await page.locator(`[data-tela="${tela}"][data-hidratado="true"]`).waitFor({ state: "attached" });
}

async function abrirCardapio(page: Page, mesa: number) {
  await page.goto(urlDaMesa(mesa));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await esperarHidratar(page, "cardapio");
}

const adicionar = (page: Page, bebida: string) =>
  page.getByRole("button", { name: `Adicionar ${bebida}`, exact: true }).first();
const maisUma = (page: Page, bebida: string) =>
  page.getByRole("button", { name: `Adicionar uma unidade de ${bebida}`, exact: true }).first();
const barraDoPedido = (page: Page) => page.getByRole("link", { name: /Ver meu pedido/ });

// ---------------------------------------------------------------------------------------
// C1: cardápio
// ---------------------------------------------------------------------------------------
test.describe("C1: cardápio", () => {
  test("abre pelo token da mesa: topo, categorias, destaques, +18, esgotado e rodapé", async ({
    page,
  }, info) => {
    const { mesaPrincipal } = plano(info);
    await abrirCardapio(page, mesaPrincipal);

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Vieiras");
    await expect(page.getByText(`MESA ${mesaPrincipal}`, { exact: true })).toBeVisible();
    await expect(
      page.getByText('Escolha suas bebidas e toque em "Adicionar". A gente leva até você.'),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();
    await expect(page.getByTestId("botao-minha-comanda")).toBeVisible();
    await expect(page.getByTestId("busca-cardapio")).toBeVisible();
    await expect(page.getByTestId("filtro-sem-alcool")).toBeVisible();

    // faixa de categorias (Destaques + as 11 do seed) e seções
    const faixa = page.getByRole("navigation", { name: "Categorias" });
    await expect(faixa.getByRole("link")).toHaveCount(12);
    await expect(faixa.getByRole("link").first()).toHaveText("Destaques");
    await expect(page.getByRole("heading", { level: 2, name: "Destaques" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Cervejas" })).toBeVisible();
    await expect(page.getByText("para maiores de 18 anos").first()).toBeVisible();

    // cartão: nome, descrição, preço, selo +18 e botão de 48 px
    const botao = adicionar(page, "Heineken long neck");
    await expect(botao).toBeVisible();
    const caixa = await botao.boundingBox();
    expect(caixa!.height).toBeGreaterThanOrEqual(48);
    await expect(page.getByText("330 ml, bem gelada").first()).toBeVisible();
    await expect(page.getByText("+18").first()).toBeVisible();

    // rodapé legal
    await expect(
      page.getByText(
        "Venda de bebida alcoólica proibida para menores de 18 anos. Se beber, não dirija.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Taxa de serviço de 10% (opcional) não incluída nos preços."),
    ).toBeVisible();
    await page.getByText("Privacidade", { exact: true }).click();
    await expect(
      page.getByText(
        "Este cardápio não pede seu nome nem seu telefone. Guardamos no seu aparelho apenas o pedido em andamento.",
      ),
    ).toBeVisible();

    // sem a barra do pedido enquanto não há bebida
    await expect(barraDoPedido(page)).toHaveCount(0);
  });

  test("tocar numa categoria rola até ela e a ativa; a faixa gruda no topo", async ({
    page,
  }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    const faixa = page.getByRole("navigation", { name: "Categorias" });
    await faixa.getByRole("link", { name: "Vinhos" }).click();

    const titulo = page.getByRole("heading", { level: 2, name: "Vinhos" });
    await expect
      .poll(async () => (await titulo.boundingBox())!.y, { timeout: 8000 })
      .toBeLessThan(130);
    await expect(faixa.getByRole("link", { name: "Vinhos" })).toHaveAttribute(
      "aria-current",
      "true",
    );

    // a faixa continua à vista no topo depois de rolar
    const topo = await faixa.boundingBox();
    expect(topo!.y).toBeLessThanOrEqual(1);
    // e o título não ficou escondido atrás dela
    expect((await titulo.boundingBox())!.y).toBeGreaterThanOrEqual(topo!.y + topo!.height - 1);
  });

  test("busca rápida e filtro 'Sem álcool' escondem o que não combina e permitem limpar a busca", async ({
    page,
  }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    const busca = page.getByTestId("busca-cardapio");
    const semAlcool = page.getByTestId("filtro-sem-alcool");

    await busca.fill("heineken");
    await expect(adicionar(page, "Heineken long neck")).toBeVisible();
    await expect(adicionar(page, BRAHMA)).toBeHidden();

    // Heineken é alcoólica: combinar com "Sem álcool" dá estado vazio
    await semAlcool.click();
    await expect(semAlcool).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Nenhuma bebida encontrada.")).toBeVisible();

    await page.getByTestId("limpar-busca-cardapio").click();
    await expect(busca).toHaveValue("");
    await expect(semAlcool).toHaveAttribute("aria-pressed", "false");
    await expect(adicionar(page, BRAHMA)).toBeVisible();

    // Só "Sem álcool": Coca aparece e Brahma some
    await semAlcool.click();
    await expect(adicionar(page, COCA)).toBeVisible();
    await expect(adicionar(page, BRAHMA)).toBeHidden();
  });

  test("legível antes do JavaScript carregar: o cardápio já vem no HTML", async ({
    page,
    vigia,
  }, info) => {
    vigia.permitir(/net::ERR_FAILED/); // os arquivos de JavaScript são recusados de propósito
    // Bloqueia os arquivos de JavaScript do site (como numa rede lenta onde eles ainda não chegaram).
    // Os pedacinhos de script embutidos no HTML, que o React usa para encaixar o conteúdo que chega
    // em seguida, continuam rodando.
    await page.route(/\/_next\/static\/.*\.js/, (route) => route.abort());
    await page.goto(urlDaMesa(plano(info).mesaPrincipal));
    await expect(page.getByRole("heading", { level: 1, name: "Vieiras" })).toBeVisible();
    await expect(page.getByText("Brahma 600 ml").first()).toBeVisible();
    await expect(page.getByText("R$ 14,00").first()).toBeVisible();
    await expect(page.getByText("Venda de bebida alcoólica proibida")).toBeVisible();
    await expect(page.getByText("Heineken long neck").first()).toBeVisible();
    // e nada hidratou: o botão ainda é só HTML
    await expect(page.locator('[data-tela="cardapio"][data-hidratado="true"]')).toHaveCount(0);
  });

  test("vibra de leve ao adicionar, onde o aparelho permite", async ({ page }, info) => {
    await page.addInitScript(() => {
      (window as unknown as { __vibracoes: unknown[] }).__vibracoes = [];
      navigator.vibrate = (padrao) => {
        (window as unknown as { __vibracoes: unknown[] }).__vibracoes.push(padrao);
        return true;
      };
    });
    await abrirCardapio(page, plano(info).mesaPrincipal);
    await adicionar(page, BRAHMA).click();
    await expect(maisUma(page, BRAHMA)).toBeVisible();
    const vibracoes = await page.evaluate(
      () => (window as unknown as { __vibracoes: unknown[] }).__vibracoes,
    );
    expect(vibracoes.length).toBeGreaterThan(0);
  });

  test("token que nem tem formato de QR: 404 de verdade; token bem formado que não existe: tela de aviso", async ({
    page,
    vigia,
  }) => {
    vigia.permitir(/status of 404/); // o 404 de verdade da página é o resultado esperado
    const ruim = await page.goto("/m/abc");
    expect(ruim!.status()).toBe(404);
    await expect(
      page.getByText("Não reconhecemos este código. Chame um atendente, por favor."),
    ).toBeVisible();

    const inexistente = await page.goto("/m/AAAAAAAAAAAA");
    // Com Cache Components a página já começou a responder (200); a tela é a mesma e leva noindex.
    expect(inexistente!.status()).toBeLessThan(500);
    await expect(
      page.getByText("Não reconhecemos este código. Chame um atendente, por favor."),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
  });

  test("pedidos pausados: cardápio visível, sem botão de adicionar e com a mensagem", async ({
    page,
  }, info) => {
    const { mesaPrincipal } = plano(info);
    const ate = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    try {
      await admin
        .from("restaurants")
        .update({ ordering_paused_until: ate })
        .eq("id", dados.restaurantId);

      await page.goto(urlDaMesa(mesaPrincipal));
      await expect(page.getByTestId("pedidos-fechados")).toHaveText(
        "No momento, peça direto com o atendente.",
      );
      await expect(page.getByText("Brahma 600 ml").first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Adicionar / })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();
    } finally {
      await admin
        .from("restaurants")
        .update({ ordering_paused_until: null })
        .eq("id", dados.restaurantId);
    }
  });
});

// ---------------------------------------------------------------------------------------
// C2: detalhes
// ---------------------------------------------------------------------------------------
test.describe("C2: detalhes da bebida", () => {
  test("abre pelo nome, fecha com Fechar, Esc, toque fora e o voltar do navegador; foco volta", async ({
    page,
  }, info) => {
    const { mesaPrincipal } = plano(info);
    await abrirCardapio(page, mesaPrincipal);
    const url = page.url();
    const gatilho = page.getByRole("button", { name: "Heineken long neck" }).first();
    const folha = page.getByRole("dialog");

    // Fechar
    await gatilho.click();
    await expect(folha).toBeVisible();
    await expect(folha).toHaveAttribute("aria-modal", "true");
    await expect(folha.getByRole("heading", { name: "Heineken long neck" })).toBeVisible();
    await expect(folha.getByText("330 ml, bem gelada")).toBeVisible();
    await expect(folha.getByText("R$ 13,50")).toBeVisible();
    await expect(folha.getByRole("button", { name: "Fechar" })).toBeFocused();
    await folha.getByRole("button", { name: "Fechar" }).click();
    await expect(folha).toHaveCount(0);
    await expect(gatilho).toBeFocused();
    expect(page.url()).toBe(url);

    // Esc
    await gatilho.click();
    await expect(folha).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(folha).toHaveCount(0);
    await expect(gatilho).toBeFocused();

    // toque fora (no fundo escurecido, acima da folha)
    await gatilho.click();
    await expect(folha).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(folha).toHaveCount(0);

    // voltar do navegador: fecha a folha e NÃO sai da página
    await gatilho.click();
    await expect(folha).toBeVisible();
    await page.goBack();
    await expect(folha).toHaveCount(0);
    expect(page.url()).toBe(url);
    await expect(page.getByRole("heading", { level: 1, name: "Vieiras" })).toBeVisible();
  });

  test("foco preso dentro da folha e fundo inerte enquanto está aberta", async ({ page }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    await page.getByRole("button", { name: "Heineken long neck" }).first().click();
    const folha = page.getByRole("dialog");
    await expect(folha).toBeVisible();
    await expect(page.locator("#conteudo-cliente")).toHaveAttribute("inert", "");

    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      const dentro = await page.evaluate(() =>
        document.querySelector('[role="dialog"]')!.contains(document.activeElement),
      );
      expect(dentro, `Tab ${i + 1} saiu da folha`).toBe(true);
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Shift+Tab");
      const dentro = await page.evaluate(() =>
        document.querySelector('[role="dialog"]')!.contains(document.activeElement),
      );
      expect(dentro).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(page.locator("#conteudo-cliente")).not.toHaveAttribute("inert", "");
  });

  test("Adicionar ao pedido com contador: soma as unidades e fecha", async ({ page }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    await page.getByRole("button", { name: "Heineken long neck" }).first().click();
    const folha = page.getByRole("dialog");
    await folha
      .getByRole("button", { name: "Adicionar uma unidade de Heineken long neck" })
      .click();
    await folha.getByRole("button", { name: "Adicionar ao pedido" }).click();
    await expect(folha).toHaveCount(0);
    await expect(barraDoPedido(page)).toContainText("2 bebidas");
    await expect(barraDoPedido(page)).toContainText(/R\$\s27,00/);

    // reabrir mostra o que já está no pedido
    await page.getByRole("button", { name: "Heineken long neck" }).first().click();
    await expect(page.getByRole("dialog").getByText("Você já tem 2 no seu pedido.")).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------
// C1 + C3 + envio: o caminho principal
// ---------------------------------------------------------------------------------------
test.describe("C3: conferir e enviar", () => {
  test("adiciona 2 bebidas, recarrega, confere, remove e desfaz, envia (toque duplo) e cai no acompanhamento", async ({
    page,
  }, info) => {
    const { mesaPrincipal } = plano(info);
    await abrirCardapio(page, mesaPrincipal);

    // adicionar: Brahma (x2) e Coca-Cola (x1)
    await adicionar(page, BRAHMA).click();
    await expect(maisUma(page, BRAHMA)).toBeVisible();
    await maisUma(page, BRAHMA).click();
    await adicionar(page, COCA).click();
    await expect(barraDoPedido(page)).toContainText("3 bebidas");
    await expect(barraDoPedido(page)).toContainText(/R\$\s35,50/);
    // a barra tem 64 px de altura
    expect((await barraDoPedido(page).boundingBox())!.height).toBeGreaterThanOrEqual(64);

    // recarregar: o pedido continua lá
    await page.reload();
    await esperarHidratar(page, "cardapio");
    await expect(barraDoPedido(page)).toContainText("3 bebidas");
    await expect(barraDoPedido(page)).toContainText(/R\$\s35,50/);
    await expect(
      page.getByRole("group", { name: `Quantidade de ${BRAHMA}` }).first(),
    ).toContainText("2");

    // conferir
    await barraDoPedido(page).click();
    await expect(page).toHaveURL(new RegExp(`/m/${dados.tokens[mesaPrincipal]}/pedido$`));
    await esperarHidratar(page, "conferir");
    await expect(page.getByRole("heading", { level: 1, name: "Confira seu pedido" })).toBeVisible();
    await expect(page.locator("strong", { hasText: `MESA ${mesaPrincipal}` })).toBeVisible();
    const linhas = page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem");
    await expect(linhas).toHaveCount(2);
    await expect(linhas.nth(0)).toContainText(BRAHMA);
    await expect(linhas.nth(0)).toContainText(/R\$\s14,00 cada/);
    await expect(linhas.nth(0)).toContainText(/R\$\s28,00/);
    await expect(linhas.nth(1)).toContainText(COCA);
    await expect(page.getByTestId("total")).toHaveText(/R\$\s35,50/);
    await expect(page.getByText("Total das bebidas")).toBeVisible();
    await expect(
      page.getByText("Taxa de serviço de 10% (opcional) não incluída", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Você paga no final, com o atendente.")).toBeVisible();
    await expect(
      page.getByText(
        "Bebidas alcoólicas só para maiores de 18 anos. O atendente pode pedir um documento.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "ENVIAR PEDIDO" })).toBeEnabled();
    expect(
      (await page.getByRole("button", { name: "ENVIAR PEDIDO" }).boundingBox())!.height,
    ).toBeGreaterThanOrEqual(56);

    // remover e desfazer: a bebida volta ao mesmo lugar
    await page.getByRole("button", { name: `Remover ${COCA}` }).click();
    await expect(linhas).toHaveCount(1);
    await expect(page.getByTestId("total")).toHaveText(/R\$\s28,00/);
    const aviso = page.getByRole("status").filter({ hasText: "Bebida removida." });
    await expect(aviso).toBeVisible();
    await aviso.getByRole("button", { name: /Desfazer/ }).click();
    await expect(linhas).toHaveCount(2);
    await expect(linhas.nth(1)).toContainText(COCA);
    await expect(page.getByTestId("total")).toHaveText(/R\$\s35,50/);
    await expect(aviso).toHaveCount(0);

    // observação com contador
    await page.getByLabel("Quer avisar alguma coisa? (opcional)").fill("sem gelo");
    await expect(page.getByText("8/140")).toBeVisible();

    // enviar com toque duplo: um pedido só
    await page.getByRole("button", { name: "ENVIAR PEDIDO" }).dblclick();
    await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Pedido enviado!" })).toBeVisible();
    await expect(page.getByTestId("numero-do-pedido")).toHaveText(
      new RegExp(`^Mesa ${mesaPrincipal} · Ficha \\d+ · Pedido nº \\d+$`),
    );
    await expect(page.getByText("Já estamos enviando para a sua mesa.")).toBeVisible();

    // o banco tem UM pedido, com o preço de lá, a observação e os itens
    const mesa = await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("number", mesaPrincipal)
      .single();
    const pedidos = await admin
      .from("orders")
      .select(
        "public_id, note, total_cents, daily_number, order_items(product_name, quantity, unit_price_cents)",
      )
      .eq("table_id", mesa.data!.id);
    expect(pedidos.data).toHaveLength(1);
    const pedido = pedidos.data![0];
    expect(pedido.note).toBe("sem gelo");
    expect(pedido.total_cents).toBe(2 * 1400 + 750);
    expect(
      [...pedido.order_items].sort((a, b) => a.product_name.localeCompare(b.product_name)),
    ).toEqual([
      { product_name: BRAHMA, quantity: 2, unit_price_cents: 1400 },
      { product_name: COCA, quantity: 1, unit_price_cents: 750 },
    ]);
    expect(page.url()).toContain(pedido.public_id);

    // o aparelho guardou o pedido feito e zerou o pedido em montagem
    const guardado = await page.evaluate(
      ({ token }) => ({
        montagem: localStorage.getItem(`vieirasqr:pedido:${token}`),
        feitos: JSON.parse(localStorage.getItem("vieirasqr:pedidos") ?? "[]"),
      }),
      { token: dados.tokens[mesaPrincipal] },
    );
    expect(guardado.montagem).toBeNull();
    expect(guardado.feitos).toHaveLength(1);
    expect(guardado.feitos[0]).toMatchObject({
      public_id: pedido.public_id,
      token: dados.tokens[mesaPrincipal],
    });

    // Fazer outro pedido: volta ao cardápio, sem barra
    await page.getByTestId("fazer-outro-pedido").click();
    await expect(page).toHaveURL(new RegExp(`/m/${dados.tokens[mesaPrincipal]}$`));
    await esperarHidratar(page, "cardapio");
    await expect(barraDoPedido(page)).toHaveCount(0);
  });

  test("chips de observação e 'Limpar pedido' com 'Desfazer'", async ({ page }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    await adicionar(page, BRAHMA).click();
    await adicionar(page, COCA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");

    const chipSemGelo = page.getByTestId("chip-obs-sem-gelo");
    const chipComLimao = page.getByTestId("chip-obs-com-limao");
    const obs = page.getByLabel("Quer avisar alguma coisa? (opcional)");

    await chipSemGelo.click();
    await expect(chipSemGelo).toHaveAttribute("aria-pressed", "true");
    await chipComLimao.click();
    await expect(obs).toHaveValue("Sem gelo, Com limão");

    await chipSemGelo.click();
    await expect(chipSemGelo).toHaveAttribute("aria-pressed", "false");
    await expect(obs).toHaveValue("Com limão");

    await page.getByTestId("limpar-pedido").click();
    await expect(page.getByTestId("pedido-vazio")).toBeVisible();
    const aviso = page.getByRole("status").filter({ hasText: "Pedido limpo." });
    await expect(aviso).toBeVisible();
    await aviso.getByRole("button", { name: /Desfazer/ }).click();

    await expect(
      page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
    ).toHaveCount(2);
    await expect(obs).toHaveValue("Com limão");
  });

  test("'Remover' some depois de 5 segundos e a faixa de desfazer também", async ({
    page,
  }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    await adicionar(page, BRAHMA).click();
    await adicionar(page, COCA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    await page.getByRole("button", { name: `Remover ${COCA}` }).click();
    const aviso = page.getByRole("status").filter({ hasText: "Bebida removida." });
    await expect(aviso).toBeVisible();
    await expect(aviso).toHaveCount(0, { timeout: 8000 });
  });

  test("sem internet: mensagem própria, pedido guardado e 'Tentar de novo' envia um pedido só", async ({
    page,
    context,
  }, info) => {
    const { mesaEsgotado } = plano(info); // mesa própria do teste (13 ou 14)
    await abrirCardapio(page, mesaEsgotado);
    await adicionar(page, COCA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");

    await context.setOffline(true);
    await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
    await expect(
      page.getByText("Sem internet. Confira o Wi-Fi ou os dados do celular."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    await expect(
      page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
    ).toHaveCount(1);

    await context.setOffline(false);
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });

    const mesa = await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("number", mesaEsgotado)
      .single();
    const pedidos = await admin.from("orders").select("id").eq("table_id", mesa.data!.id);
    expect(pedidos.data).toHaveLength(1);
  });

  test("esgotou entre a escolha e o envio: mostra a mensagem, destaca a bebida e pede para tirar", async ({
    page,
  }, info) => {
    const { mesaEsgotado, bebidaEsgotada } = plano(info);
    // limpa o pedido do teste anterior desta mesa para o número de pedidos não atrapalhar
    await limparPedidos(admin, dados.restaurantId, [mesaEsgotado]);

    await abrirCardapio(page, mesaEsgotado);
    await adicionar(page, bebidaEsgotada).click();
    await adicionar(page, BRAHMA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    const linhas = page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem");
    await expect(linhas).toHaveCount(2);

    try {
      // alguém marca "esgotado" no balcão depois que o cliente já montou o pedido
      await admin
        .from("products")
        .update({ is_available: false })
        .eq("id", dados.produtos[bebidaEsgotada]);

      await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
      await expect(
        page.getByText(`${bebidaEsgotada} acabou de esgotar. Tire do pedido para continuar.`),
      ).toBeVisible();

      // a bebida citada fica destacada e a outra não
      const linhaEsgotada = linhas.filter({ hasText: bebidaEsgotada });
      await expect(linhaEsgotada).toContainText("ESGOTADO");
      await expect(linhas.filter({ hasText: BRAHMA })).not.toContainText("ESGOTADO");
      await expect(
        page.getByRole("button", { name: /Tentar de novo|ENVIAR PEDIDO/ }),
      ).toBeDisabled();

      // nada foi gravado
      const mesa = await admin
        .from("tables")
        .select("id")
        .eq("restaurant_id", dados.restaurantId)
        .eq("number", mesaEsgotado)
        .single();
      const antes = await admin.from("orders").select("id").eq("table_id", mesa.data!.id);
      expect(antes.data).toHaveLength(0);

      // tirar do pedido resolve: a mensagem some e o envio volta
      await linhaEsgotada
        .getByRole("button", { name: new RegExp(`Remover ${bebidaEsgotada}`) })
        .click();
      await expect(linhas).toHaveCount(1);
      await expect(page.getByText("acabou de esgotar")).toHaveCount(0);
      const enviar = page.getByRole("button", { name: "ENVIAR PEDIDO" });
      await expect(enviar).toBeEnabled();
      await enviar.click();
      await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    } finally {
      await admin
        .from("products")
        .update({ is_available: true })
        .eq("id", dados.produtos[bebidaEsgotada]);
    }
  });

  test("pedido vazio: abrir a conferência sem bebidas volta ao cardápio", async ({
    page,
  }, info) => {
    await page.goto(`${urlDaMesa(plano(info).mesaPrincipal)}/pedido`);
    await expect(page).toHaveURL(new RegExp(`/m/${dados.tokens[plano(info).mesaPrincipal]}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Vieiras" })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------
// Qualidade: tema escuro e claro, larguras
// ---------------------------------------------------------------------------------------
test.describe("tema claro e escuro: nenhum texto invisível", () => {
  for (const tema of ["dark", "light"] as const) {
    test(`tema ${tema}: contraste de todo texto das três telas (capturas em e2e/capturas)`, async ({
      page,
    }, info) => {
      await page.emulateMedia({ colorScheme: tema });
      const { mesaPrincipal } = plano(info);
      const nome = info.project.name;

      await abrirCardapio(page, mesaPrincipal);
      await adicionar(page, BRAHMA).click();
      await maisUma(page, BRAHMA).click();
      await adicionar(page, COCA).click();
      await expect(barraDoPedido(page)).toContainText("3 bebidas");
      await page.screenshot({ path: `e2e/capturas/${nome}-${tema}-1-cardapio.png` });
      expect(await textosSemContraste(page), "cardápio").toEqual([]);

      await page.getByRole("button", { name: "Heineken long neck" }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.waitForTimeout(400); // fim da animação
      await page.screenshot({ path: `e2e/capturas/${nome}-${tema}-2-detalhes.png` });
      expect(await textosSemContraste(page), "folha de detalhes").toEqual([]);
      await page.keyboard.press("Escape");

      await barraDoPedido(page).click();
      await esperarHidratar(page, "conferir");
      await expect(page.getByTestId("total")).toBeVisible();
      await page.getByLabel("Quer avisar alguma coisa? (opcional)").fill("sem gelo");
      await page.screenshot({
        path: `e2e/capturas/${nome}-${tema}-3-conferir.png`,
        fullPage: true,
      });
      expect(await textosSemContraste(page), "conferir").toEqual([]);

      // o pedido guardado não vaza para os próximos testes
      await page.evaluate(() => localStorage.clear());
    });
  }
});

test.describe("larguras: sem rolagem horizontal", () => {
  for (const largura of [320, 360, 430, 180]) {
    // 180 px é o que sobra num celular de 360 px com o zoom do navegador em 200%
    test(`${largura} px (${largura === 180 ? "zoom de 200%" : "tela normal"})`, async ({
      page,
    }, info) => {
      const { mesaPrincipal } = plano(info);
      await page.setViewportSize({ width: largura, height: 700 });
      await abrirCardapio(page, mesaPrincipal);
      await semRolagemHorizontal(page);

      await adicionar(page, BRAHMA).click();
      await maisUma(page, BRAHMA).click();
      await adicionar(page, COCA).click();
      await semRolagemHorizontal(page);

      await page.getByRole("button", { name: "Heineken long neck" }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await semRolagemHorizontal(page);
      await page.keyboard.press("Escape");

      await barraDoPedido(page).click();
      await esperarHidratar(page, "conferir");
      await expect(page.getByTestId("total")).toBeVisible();
      await semRolagemHorizontal(page);
      await page.screenshot({
        path: `e2e/capturas/${info.project.name}-${largura}px-conferir.png`,
        fullPage: true,
      });

      await page.evaluate(() => localStorage.clear());
    });
  }

  test("alvos de toque de 48 px no cardápio e na conferência", async ({ page }, info) => {
    await abrirCardapio(page, plano(info).mesaPrincipal);
    await adicionar(page, BRAHMA).click();
    await adicionar(page, COCA).click();

    const pequenos = async () =>
      page.evaluate(() => {
        const lista: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(
          "a[href], button, summary, input, textarea",
        )) {
          // tamanho de layout (offset*), sem a escala da animação de 150 ms de "adicionar"
          const caixa = { width: el.offsetWidth, height: el.offsetHeight };
          const estilo = getComputedStyle(el);
          if (caixa.width === 0 || caixa.height === 0 || estilo.visibility === "hidden") continue;
          // o nome do cartão é esticado sobre o cartão inteiro (::after); o alvo real é o cartão
          if (el.closest("h3")) continue;
          if (caixa.height < 47.5 || caixa.width < 47.5) {
            lista.push(
              `${(el.textContent ?? el.getAttribute("aria-label") ?? el.tagName).trim().slice(0, 30)} ${Math.round(caixa.width)}x${Math.round(caixa.height)}`,
            );
          }
        }
        return lista;
      });

    expect(await pequenos(), "cardápio").toEqual([]);
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    await expect(page.getByTestId("total")).toBeVisible();
    expect(await pequenos(), "conferência").toEqual([]);
    await page.evaluate(() => localStorage.clear());
  });
});
