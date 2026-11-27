import { devices, type Browser, type Page } from "@playwright/test";
import { expect } from "./base";
import { osciladores } from "./painel-apoio";
import { pngDeTeste } from "./png";

/**
 * A história do critério de pronto da etapa 4 (seção 17): "um funcionário cadastra uma bebida com foto
 * e ela aparece no celular". Compartilhada pelo teste da PRÉVIA (sem Docker, e2e/previa.spec.ts) e pelo
 * do Supabase local com Docker (e2e/gestao.spec.ts), para as duas provas serem a mesma:
 *
 *   balcão com o turno iniciado -> Cardápio (o turno, o som e a conexão seguem vivos) -> cria a bebida
 *   com uma foto PNG (com um canto transparente) -> recorte -> foto pronta em WebP -> salvar ->
 *   o celular (Pixel 7) vê a bebida com a foto (carrega, é WebP, tamanhos) -> o cliente faz um pedido
 *   ENQUANTO o funcionário está no Cardápio: o selo da barra aparece e o som toca -> trocar a ordem
 *   (botões e arrastar) -> Esgotado some o "Adicionar" no celular -> aviso de alterações não salvas ->
 *   apagar com confirmação.
 */

export type MedidasDaFoto = { miniaturaBytes: number; cheiaBytes: number };

const barra = (page: Page) => page.getByRole("navigation", { name: "Principal" });

export async function pedidoNoCelular(telefone: Page, mesaUrl: string, nomeDaBebida: string) {
  await telefone.goto(mesaUrl);
  await telefone
    .locator('[data-tela="cardapio"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await telefone
    .getByRole("button", { name: `Adicionar ${nomeDaBebida}`, exact: true })
    .first()
    .click();
  await telefone.getByRole("link", { name: /Ver meu pedido/ }).click();
  await telefone
    .locator('[data-tela="conferir"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await telefone.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
  await expect(telefone).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 30_000 });
}

/** Os nomes das bebidas da lista aberta, na ordem em que aparecem. */
const nomesNaLista = (page: Page) => page.getByTestId("nome-da-bebida").allTextContents();

/** A lista com o último item movido `delta` posições (negativo = para cima). */
function moverNoFim(ordem: string[], delta: number): string[] {
  const copia = [...ordem];
  const [ultimo] = copia.splice(copia.length - 1, 1);
  copia.splice(copia.length + delta, 0, ultimo);
  return copia;
}

export async function historiaDaGestao(opcoes: {
  /** O painel do balcão, JÁ com o turno iniciado (S0 respondida) e o áudio instrumentado. */
  page: Page;
  browser: Browser;
  base: string;
  /** Endereço do cardápio de uma mesa (/m/<token>). */
  mesaUrl: string;
  /** Tira uma captura de tela (opcional). */
  capturar?: (page: Page, nome: string) => Promise<unknown>;
}): Promise<MedidasDaFoto> {
  const { page, browser, base, mesaUrl } = opcoes;
  const capturar = opcoes.capturar ?? (async () => {});
  const nome = `Cerveja E2E ${Date.now() % 1_000_000}`;

  // ---- 1. Cardápio, dentro da casca do balcão: o turno segue vivo ---------------------------
  const osciladoresAntes = await osciladores(page);
  await barra(page).getByRole("link", { name: "Cardápio" }).click();
  await expect(page.getByTestId("tela-cardapio")).toBeVisible();
  await expect(page).toHaveURL(/\/gestao\/cardapio$/);
  await expect(page.getByTestId("tela-turno")).toHaveCount(0);
  await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
  await expect(page.getByTestId("estado-conexao").first()).toContainText("Conectado");
  expect(await osciladores(page)).toBe(osciladoresAntes);
  await expect(barra(page).getByRole("link", { name: "Cardápio" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // o menu "Mais" (Mesas e QR, Funcionamento) é só do dono
  await expect(page.getByTestId("abrir-mais")).toHaveCount(0);
  await capturar(page, "g1-lista");

  const semFotoAntes = await page.getByTestId("selo-sem-foto").count();
  await expect(page.getByTestId("contador-sem-foto")).toBeVisible();

  // ---- 2. Nova bebida com foto ----------------------------------------------------------------
  await page.getByTestId("nova-bebida").click();
  const editor = page.getByTestId("editor-bebida");
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("heading", { name: "Nova bebida" })).toBeFocused();

  // erros em frase simples, ao lado do campo
  await page.getByTestId("salvar-bebida").click();
  await expect(editor.getByText("Escreva o nome da bebida.")).toBeVisible();
  await expect(editor.getByText("Coloque o preço da bebida.")).toBeVisible();

  await page.getByTestId("campo-nome").fill(nome);
  await page.getByTestId("campo-descricao").fill("600 ml, bem gelada");
  await page.getByTestId("campo-preco").fill("650");
  await expect(page.getByTestId("campo-preco")).toHaveValue("R$ 6,50");
  await page.getByTestId("campo-alcool").check();
  await page.getByTestId("campo-origem").selectOption("propria");

  // arquivo que não é imagem e arquivo HEIC: frases simples, nada quebra
  await page
    .getByTestId("escolher-foto")
    .setInputFiles({ name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("oi") });
  await expect(editor.getByTestId("erro-da-foto")).toContainText("não é uma foto");
  await page
    .getByTestId("escolher-foto")
    .setInputFiles({ name: "IMG_1.HEIC", mimeType: "image/heic", buffer: Buffer.from("x") });
  await expect(editor.getByTestId("erro-da-foto")).toContainText("HEIC");

  await page
    .getByTestId("escolher-foto")
    .setInputFiles({ name: "cerveja.png", mimeType: "image/png", buffer: pngDeTeste() });
  const canvas = page.getByTestId("recorte-canvas");
  await expect(canvas).toBeVisible();
  // ajuste manual: aproximar e mover pelos controles, arrastar a foto e usar as setas
  await page.getByTestId("recorte-zoom").fill("1.6");
  await page.getByTestId("recorte-x").fill("0.3");
  const caixa = (await canvas.boundingBox())!;
  await page.mouse.move(caixa.x + caixa.width / 2, caixa.y + caixa.height / 2);
  await page.mouse.down();
  await page.mouse.move(caixa.x + caixa.width / 2 + 40, caixa.y + caixa.height / 2 + 10, {
    steps: 4,
  });
  await page.mouse.up();
  await canvas.focus();
  await page.keyboard.press("ArrowLeft");
  await capturar(page, "g2-recorte");

  // "Salvar" no meio do recorte não ignora a foto em silêncio
  await page.getByTestId("salvar-bebida").click();
  await expect(editor.getByTestId("erro-da-foto")).toContainText("Termine o recorte");

  await page.getByTestId("usar-esta-foto").click();
  const pronta = page.getByTestId("foto-pronta");
  await expect(pronta).toBeVisible({ timeout: 30_000 });
  // nada rolou por fora do painel (a tela é uma janela só; só as colunas rolam por dentro)
  expect(await page.evaluate(() => document.querySelector("div.h-dvh")!.scrollTop)).toBe(0);
  const miniaturaBytes = Number(await pronta.getAttribute("data-bytes-miniatura"));
  const cheiaBytes = Number(await pronta.getAttribute("data-bytes-cheia"));
  expect(miniaturaBytes).toBeGreaterThan(500);
  expect(miniaturaBytes).toBeLessThanOrEqual(25 * 1024);
  expect(cheiaBytes).toBeGreaterThan(miniaturaBytes);
  expect(cheiaBytes).toBeLessThanOrEqual(120 * 1024);

  // a prévia ao vivo: o cartão do cliente, em claro e em escuro
  const claro = page.getByTestId("previa-claro");
  const escuro = page.getByTestId("previa-escuro");
  for (const previa of [claro, escuro]) {
    await expect(previa).toContainText(nome);
    await expect(previa).toContainText("R$ 6,50");
    await expect(previa).toContainText("+18");
    await expect(previa.locator("img")).toHaveCount(1);
  }
  const fundo = (l: typeof claro) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await fundo(claro)).toBe("rgb(250, 250, 247)");
  expect(await fundo(escuro)).toBe("rgb(18, 18, 16)");
  await capturar(page, "g2-editor");

  await page.getByTestId("salvar-bebida").click();
  await expect(editor).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId("aviso-acao")).toHaveText(`${nome} adicionada ao cardápio.`);
  const linha = page.locator('[data-testid="linha-de-bebida"]', { hasText: nome });
  await expect(linha).toBeVisible();
  await expect(linha.getByTestId("selo-sem-foto")).toHaveCount(0);
  await expect(linha.locator("img")).toHaveCount(1);
  expect(await page.getByTestId("selo-sem-foto").count()).toBe(semFotoAntes);
  // o foco volta ao botão que abriu o painel
  await expect(page.getByTestId("nova-bebida")).toBeFocused();

  // "Ver como o cliente vê": o cardápio real da mesa, numa moldura de celular
  await page.getByTestId("ver-como-cliente").click();
  const moldura = page.getByTestId("folha-como-o-cliente-ve");
  await expect(moldura).toBeVisible();
  await expect(
    page
      .frameLocator('[data-testid="moldura-iframe"]')
      .locator("article", { hasText: nome })
      .locator("img"),
  ).toBeVisible({ timeout: 30_000 });
  await capturar(page, "g1-como-o-cliente-ve");
  await moldura.getByRole("button", { name: "Fechar" }).click();
  await expect(moldura).toBeHidden();

  // ---- 3. O celular (Pixel 7) vê a bebida com a foto -----------------------------------------
  const contexto = await browser.newContext({
    ...devices["Pixel 7"],
    baseURL: base,
    locale: "pt-BR",
  });
  const telefone = await contexto.newPage();
  const abrirNoCelular = async () => {
    await telefone.goto(mesaUrl);
    await telefone
      .locator('[data-tela="cardapio"][data-hidratado="true"]')
      .waitFor({ state: "attached" });
    return telefone.locator("article", { hasText: nome });
  };
  try {
    const cartao = await abrirNoCelular();
    await expect(cartao).toBeVisible();
    await expect(cartao).toContainText("R$ 6,50");
    await expect(cartao).toContainText("600 ml, bem gelada");
    const foto = cartao.locator("img");
    await expect(foto).toHaveCount(1);
    await foto.scrollIntoViewIfNeeded();
    await expect
      .poll(() => foto.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), {
        timeout: 20_000,
      })
      .toBeGreaterThan(0);
    const src = (await foto.getAttribute("src"))!;
    expect(src).toMatch(
      /\/storage\/v1\/object\/public\/bebidas\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{32}-320\.webp$/,
    );
    expect(await foto.getAttribute("width")).toBe("104");
    expect(await foto.getAttribute("height")).toBe("104");
    // o arquivo é WebP de verdade (RIFF....WEBP), com cache de 1 ano
    const resposta = await telefone.request.get(src);
    expect(resposta.status()).toBe(200);
    expect(resposta.headers()["content-type"]).toBe("image/webp");
    expect(resposta.headers()["cache-control"]).toMatch(/max-age=31536000/);
    const bytes = await resposta.body();
    expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(bytes.length).toBe(miniaturaBytes);
    // a versão cheia só carrega ao abrir os detalhes: a página não pediu nenhuma "-960"
    const pediu960 = await telefone.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .some((r) => (r as PerformanceResourceTiming).name.includes("-960.webp")),
    );
    expect(pediu960).toBe(false);

    // ---- 4. Pedido que chega com o funcionário no Cardápio: aparece na barra e toca -----------
    expect(page.url()).toMatch(/\/gestao\/cardapio$/);
    const sonsAntes = await osciladores(page);
    await expect(page.getByTestId("contador-pedidos")).toHaveCount(0);
    await pedidoNoCelular(telefone, mesaUrl, nome);
    await expect(page.getByTestId("contador-pedidos")).toHaveText("1", { timeout: 15_000 });
    await expect(barra(page).getByRole("link", { name: /^Pedidos 1 novo$/ })).toBeVisible();
    await expect
      .poll(() => osciladores(page), { timeout: 15_000 })
      .toBeGreaterThanOrEqual(sonsAntes + 2);
    await expect(page).toHaveURL(/\/gestao\/cardapio$/);
    await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
    await expect(page.getByTestId("tela-turno")).toHaveCount(0);
    await capturar(page, "g1-pedido-novo");

    // ---- 5. Ordem: botões e arrastar ---------------------------------------------------------
    const ordemInicial = await nomesNaLista(page);
    expect(ordemInicial.at(-1)).toBe(nome);
    await linha.getByTestId("subir-bebida").click();
    await expect.poll(() => nomesNaLista(page)).toEqual(moverNoFim(ordemInicial, -1));
    await expect(linha.getByTestId("subir-bebida")).toBeFocused(); // o foco acompanha a linha
    await expect(page.getByTestId("anuncio-ordem")).toContainText(`${nome}: posição`);
    // o celular vê a nova ordem (a bebida em penúltimo), assim que o servidor grava
    const nomesDoCelular = () =>
      telefone
        .locator("section", { has: telefone.locator("article", { hasText: nome }) })
        .last()
        .locator("article h3")
        .allTextContents();
    await expect
      .poll(
        async () => {
          await abrirNoCelular();
          return (await nomesDoCelular()).at(-2);
        },
        { timeout: 20_000 },
      )
      .toBe(nome);
    // arrastar de volta para o fim
    await linha.dragTo(page.getByTestId("linha-de-bebida").last());
    await expect.poll(() => nomesNaLista(page)).toEqual(ordemInicial);
    await expect
      .poll(
        async () => {
          await abrirNoCelular();
          return (await nomesDoCelular()).at(-1);
        },
        { timeout: 20_000 },
      )
      .toBe(nome);

    // ---- 6. Esgotado: sai o "Adicionar" no celular ----------------------------------------------
    // "Disponível" ligado = bolinha à direita e trilho verde; esgotado = bolinha à esquerda e "ESGOTADO"
    const interruptor = linha.getByTestId("interruptor-disponivel");
    await expect(interruptor).toHaveAttribute("aria-checked", "true");
    await expect(interruptor).toContainText("Disponível");
    await interruptor.click();
    await expect(linha.getByTestId("estado-da-linha")).toHaveText("Salvo");
    await expect(interruptor).toHaveAttribute("aria-checked", "false");
    await expect(interruptor).toContainText("ESGOTADO");
    await expect(page.getByTestId("abrir-esgotados")).toHaveAccessibleName("Esgotados 1");
    await expect
      .poll(
        async () => {
          const c = await abrirNoCelular();
          return c.innerText();
        },
        { timeout: 20_000 },
      )
      .toContain("ESGOTADO");
    await expect(
      telefone.getByRole("button", { name: `Adicionar ${nome}`, exact: true }),
    ).toHaveCount(0);
    await capturar(page, "g1-esgotado");
    // e volta
    await interruptor.click();
    await expect(interruptor).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(
        async () => {
          await abrirNoCelular();
          return telefone.getByRole("button", { name: `Adicionar ${nome}`, exact: true }).count();
        },
        { timeout: 20_000 },
      )
      .toBe(1);

    // ---- 7. Alterações não salvas: o aviso ------------------------------------------------------
    await linha.getByTestId("editar-bebida").click();
    await expect(editor.getByRole("heading", { name: "Editar bebida" })).toBeVisible();
    await expect(page.getByTestId("campo-nome")).toHaveValue(nome);
    await page.getByTestId("campo-nome").fill(`${nome} X`);
    await barra(page)
      .getByRole("link", { name: /^Mesas/ })
      .click(); // sair pela barra
    const saida = page.getByTestId("confirmar-saida");
    await expect(saida).toBeVisible();
    await expect(saida).toContainText("Sair sem salvar?");
    await page.getByTestId("confirmar-saida-voltar").click();
    await expect(saida).toBeHidden();
    await expect(page).toHaveURL(/\/gestao\/cardapio$/);
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("campo-nome")).toHaveValue(`${nome} X`);
    // Cancelar também pergunta; "Sair sem salvar" descarta e fecha, sem mexer na bebida
    await editor.getByRole("button", { name: "Cancelar" }).click();
    await expect(saida).toBeVisible();
    await page.getByTestId("confirmar-saida-confirmar").click();
    await expect(editor).toBeHidden();
    await expect(linha.getByTestId("nome-da-bebida")).toHaveText(nome);
    // sem alteração, Esc fecha direto
    await linha.getByTestId("editar-bebida").click();
    await expect(editor).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await expect(saida).toBeHidden();

    // ---- 8. Apagar, com a confirmação em frase simples -----------------------------------------
    await linha.getByTestId("editar-bebida").click();
    await page.getByTestId("apagar-bebida").click();
    const confirmar = page.getByTestId("confirmar-apagar");
    await expect(confirmar).toContainText(`Apagar “${nome}” do cardápio?`);
    await page.getByTestId("confirmar-apagar-confirmar").click();
    await expect(page.getByTestId("aviso-acao")).toHaveText(`${nome} apagada do cardápio.`);
    await expect(linha).toHaveCount(0);
    await expect(editor).toBeHidden();
    const cartaoApagado = await abrirNoCelular();
    await expect(cartaoApagado).toHaveCount(0);
  } finally {
    await contexto.close().catch(() => {});
  }

  return { miniaturaBytes, cheiaBytes };
}

/** Categorias: criar (com erro de nome), renomear, nome repetido, mover e apagar (só vazia). */
export async function historiaDasCategorias(page: Page) {
  const nome = `Categoria E2E ${Date.now() % 1_000_000}`;
  await barra(page).getByRole("link", { name: "Cardápio" }).click();
  await expect(page.getByTestId("tela-cardapio")).toBeVisible();
  const lista = page.getByTestId("lista-de-categorias");
  const nomesDasCategorias = () => lista.getByTestId("categoria").allInnerTexts();
  const quantas = await lista.getByTestId("categoria").count();

  // nome vazio e nome repetido: frases simples dentro da folha
  await page.getByTestId("nova-categoria").click();
  const folha = page.getByTestId("folha-categoria");
  await expect(folha).toBeVisible();
  await folha.getByTestId("categoria-salvar").click();
  await expect(folha.getByTestId("categoria-erro")).toHaveText("Escreva o nome da categoria.");
  await folha.getByTestId("categoria-nome").fill("Cervejas");
  await folha.getByTestId("categoria-salvar").click();
  await expect(folha.getByTestId("categoria-erro")).toHaveText(
    "Já existe uma categoria com este nome.",
  );

  // criar
  await folha.getByTestId("categoria-nome").fill(nome);
  await folha.getByTestId("categoria-icone").selectOption("coffee");
  await folha.getByTestId("categoria-salvar").click();
  await expect(folha).toBeHidden();
  await expect(page.getByTestId("aviso-acao")).toHaveText(`Categoria “${nome}” criada.`);
  await expect(lista.getByTestId("categoria")).toHaveCount(quantas + 1);
  await expect(page.getByTestId("titulo-da-categoria")).toHaveText(`${nome} (0)`);
  await expect(page.getByTestId("categoria-vazia")).toBeVisible();

  // renomear
  await page.getByTestId("renomear-categoria").click();
  await expect(folha.getByTestId("categoria-nome")).toHaveValue(nome);
  await folha.getByTestId("categoria-nome").fill(`${nome} B`);
  await folha.getByTestId("categoria-salvar").click();
  await expect(folha).toBeHidden();
  await expect(page.getByTestId("titulo-da-categoria")).toHaveText(`${nome} B (0)`);

  // mover para cima (a última sobe uma posição)
  const antes = await nomesDasCategorias();
  expect(antes.at(-1)).toContain(`${nome} B`);
  await page.getByTestId("subir-categoria").click();
  await expect.poll(async () => (await nomesDasCategorias()).at(-2)).toContain(`${nome} B`);
  await expect(page.getByTestId("subir-categoria")).toBeFocused();

  // apagar (só vazia), com a confirmação
  await page.getByTestId("apagar-categoria").click();
  await expect(page.getByTestId("confirmar-apagar")).toContainText(
    `Apagar a categoria “${nome} B”?`,
  );
  await page.getByTestId("confirmar-apagar-confirmar").click();
  await expect(page.getByTestId("aviso-acao")).toHaveText(`Categoria “${nome} B” apagada.`);
  await expect(lista.getByTestId("categoria")).toHaveCount(quantas);
  // com bebidas, não há botão de apagar
  await lista.getByTestId("categoria").first().click();
  await expect(page.getByTestId("apagar-categoria")).toHaveCount(0);
}
