import { expect, test, devices, type Browser, type Page } from "@playwright/test";
import { historiaDaGestao, historiaDasCategorias, pedidoNoCelular } from "./gestao-apoio";
import {
  abrirCardapioNoCelular,
  caminhoDoQr,
  historiaDaImpressaoDeQr,
  historiaDasMesas,
  historiaDoAviso,
  historiaDoCardapioImpresso,
  historiaDoFuncionamento,
  irPeloMais,
} from "./gestao-cp3-apoio";
import {
  historiaDaAcessibilidade,
  historiaDaAcessibilidadeDasFolhas,
  historiaDaBarraEmUmaLinha,
} from "./gestao-cp4-apoio";
import {
  BALCAO,
  DONO,
  assumirBalcaoComoDono,
  instrumentarAudio,
  osciladores,
} from "./painel-apoio";

/**
 * Prévia local SEM Docker (`npm run test:previa`): o app de verdade, no ar com o Supabase simulado
 * (PGlite) que `npm run previa` sobe. Uma história só, em ordem:
 *
 *   restaurar dados -> login real (dono e balcão; balcão leva 403 em /dono) -> entrar com um clique ->
 *   um cliente no celular monta e envia um pedido -> o balcão vê em tempo real (Realtime
 *   simulado, poucos segundos), começa o preparo, um segundo painel vê a mudança na hora, entrega ->
 *   restaurar volta tudo à semente.
 *
 * Não depende de .env.local nem de Docker. Veja playwright.previa.config.ts.
 */

test.describe.configure({ mode: "serial" });

const BEBIDA_1 = "Brahma 600 ml";
const BEBIDA_2 = "Coca-Cola lata 350 ml";

async function restaurar(page: Page) {
  await page.goto("/__previa");
  page.once("dialog", (dialogo) => void dialogo.accept());
  await page.getByRole("button", { name: "Restaurar dados" }).click();
  await expect(page.getByRole("status")).toContainText("os dados voltaram ao estado da semente");
  await expect(page.getByTestId("total-pedidos")).toHaveText("0");
}

/** Login real, pela tela /entrar, com as contas do seed. */
async function entrarPeloFormulario(
  page: Page,
  conta: { email: string; password: string },
  ir: string,
) {
  await page.goto(`/entrar?next=${ir}`);
  await page.getByLabel("E-mail").fill(conta.email);
  await page.getByLabel("Senha").fill(conta.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(`**${ir}`);
}

async function urlDaMesa(page: Page, numero: number): Promise<string> {
  await page.goto("/__previa");
  const href = await page
    .getByRole("link", { name: `Mesa ${numero}`, exact: true })
    .getAttribute("href");
  expect(href).toMatch(/\/m\/[A-Za-z0-9]{12}$/);
  return href!;
}

async function iniciarTurno(page: Page) {
  await page.getByTestId("iniciar-turno").click();
  await expect(page.getByRole("heading", { name: "Ouviu o som?" })).toBeVisible();
  await page.getByRole("button", { name: "Sim, ouvi" }).click();
  await expect(page.getByTestId("barra-balcao")).toBeVisible();
}

/** Dono entra em /dono/equipe e libera a gestão do cardápio para o funcionário (1 h). */
async function liberarCardapioParaBalcao(page: Page) {
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como dono" }).click();
  await page.waitForURL("**/dono");
  await page.goto("/dono/equipe");
  await page.getByTestId("liberar-1h-menu").click();
  await expect(page.getByTestId("status-delegacao-menu")).toHaveText("Liberado");
}

async function celular(browser: Browser, baseURL: string) {
  const contexto = await browser.newContext({ ...devices["Pixel 7"], baseURL, locale: "pt-BR" });
  return { contexto, page: await contexto.newPage() };
}

const baseDe = (url: string | undefined) => url ?? "http://127.0.0.1:3200";

test("a página de controle avisa que os dados são fictícios e restaurar deixa o banco vazio de pedidos", async ({
  page,
}) => {
  await restaurar(page);
  await expect(page.getByText("Prévia local · dados fictícios").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar como dono" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar como balcão" })).toBeVisible();
  for (const n of [1, 2, 3]) {
    await expect(page.getByRole("link", { name: `Mesa ${n}`, exact: true })).toBeVisible();
  }
});

test("login real em /entrar: o dono entra em /dono e o balcão recebe 403 nele", async ({
  browser,
}, info) => {
  const base = baseDe(info.project.use.baseURL);

  // senha errada: mensagem em português, sem entrar
  const ctxErro = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const erro = await ctxErro.newPage();
  await erro.goto("/entrar");
  await erro.getByLabel("E-mail").fill(DONO.email);
  await erro.getByLabel("Senha").fill("senha-errada-123");
  await erro.getByRole("button", { name: "Entrar" }).click();
  await expect(erro.getByText("E-mail ou senha incorretos.")).toBeVisible();
  await ctxErro.close();

  // dono
  const ctxDono = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const dono = await ctxDono.newPage();
  await entrarPeloFormulario(dono, DONO, "/dono");
  await expect(dono.getByRole("heading", { level: 1 })).toBeVisible();
  const respostaDono = await dono.goto("/dono");
  expect(respostaDono?.status()).toBe(200);
  await ctxDono.close();

  // balcão (staff): entra no painel, mas /dono responde 403 de verdade
  const ctxBalcao = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const balcao = await ctxBalcao.newPage();
  await entrarPeloFormulario(balcao, BALCAO, "/balcao");
  await expect(balcao.getByTestId("iniciar-turno")).toBeVisible();
  const proibido = await balcao.goto("/dono");
  expect(proibido?.status()).toBe(403);
  await expect(balcao.getByText("Acesso negado").first()).toBeVisible();
  // o balcão dele segue funcionando
  await balcao.goto("/balcao");
  await expect(balcao.getByTestId("iniciar-turno")).toBeVisible();
  await ctxBalcao.close();
});

test("entrar com um clique pela página de controle (sem digitar senha)", async ({ page }) => {
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como dono" }).click();
  await page.waitForURL("**/dono");
  expect((await page.goto("/dono"))?.status()).toBe(200);

  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como balcão" }).click();
  await page.waitForURL("**/balcao");
  await expect(page.getByTestId("iniciar-turno")).toBeVisible();
  expect((await page.goto("/dono"))?.status()).toBe(403);

  // Sair limpa a sessão: /balcao volta a pedir login
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("status")).toContainText("Sessão encerrada");
  await page.goto("/balcao");
  await expect(page).toHaveURL(/\/entrar/);
});

/** O selo "N issues" do indicador do Next em desenvolvimento (vazio quando não há problema). */
const seloDeIssues = (page: Page) =>
  page.evaluate(() => {
    const raiz = document.querySelector("nextjs-portal")?.shadowRoot;
    if (!raiz) return "";
    for (const el of raiz.querySelectorAll("*")) {
      const texto = el.childElementCount === 0 ? (el.textContent ?? "") : "";
      if (/^\s*\d+\s+issues?\s*$/i.test(texto)) return texto.trim();
    }
    return "";
  });

test("rotas do app em next dev: console limpo e nenhum selo de issues do Next", async ({
  page,
}) => {
  const problemas: string[] = [];
  page.on("console", (m) => {
    // o 404 de documento (QR inválido, rota inexistente) também aparece como "Failed to load resource"
    if (m.type() === "error" && !/status of 404/.test(m.text()))
      problemas.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => problemas.push(String(e).slice(0, 200)));
  const conferir = async (rota: string) => {
    await page.waitForTimeout(1_500); // dá tempo de o Next dev validar e mostrar o selo
    expect(await seloDeIssues(page), `selo de issues em ${rota}`).toBe("");
    expect(problemas, `console em ${rota}`).toEqual([]);
  };

  await page.goto("/entrar");
  await conferir("/entrar");
  const mesa1 = await urlDaMesa(page, 1);

  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como dono" }).click();
  await page.waitForURL("**/dono");
  await conferir("/dono");
  await page.goto("/dono/equipe");
  await page.getByTestId("tela-equipe").waitFor();
  await conferir("/dono/equipe (D2)");
  await page.goto("/dono/configuracoes");
  await page.getByTestId("tela-configuracoes").waitFor();
  await conferir("/dono/configuracoes (D3)");

  // telas do dono: entra direto (sem S0) em Mesas e QR, Funcionamento, Cardápio (G1/G2) e impressão
  await page.goto("/gestao/mesas");
  await expect(page.getByTestId("iniciar-turno")).toHaveCount(0);
  await page.getByTestId("tela-mesas-da-gestao").waitFor();
  await conferir("/gestao/mesas (G3)");
  await irPeloMais(page, "Funcionamento");
  await page.getByTestId("tela-funcionamento").waitFor();
  await conferir("/gestao/funcionamento (G5)");
  await page.goto("/gestao/cardapio");
  await page.getByTestId("tela-cardapio").waitFor();
  await conferir("/gestao/cardapio (G1)");
  await page.getByTestId("nova-bebida").click();
  await expect(page.getByTestId("editor-bebida")).toBeVisible();
  await conferir("/gestao/cardapio (G2 aberto)");
  await page.keyboard.press("Escape");
  await page.goto("/gestao/mesas/qr");
  await page.getByTestId("folha-do-qr").first().waitFor();
  await conferir("/gestao/mesas/qr (G4)");
  await page.goto("/gestao/cardapio/imprimir");
  await page.getByTestId("cardapio-impresso").waitFor();
  await conferir("/gestao/cardapio/imprimir");

  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como balcão" }).click();
  await page.waitForURL("**/balcao");
  await conferir("/balcao (S0)");
  await iniciarTurno(page);
  await conferir("/balcao (turno)");
  for (const nome of ["Mesas", "Histórico", "Pedidos"]) {
    await page
      .getByRole("link", { name: new RegExp(`^${nome}`) })
      .first()
      .click();
    await conferir(`link ${nome}`);
  }
  await page.goto("/balcao/mesas");
  await conferir("/balcao/mesas");
  await page.goto("/balcao/historico");
  await conferir("/balcao/historico");

  await page.goto(mesa1);
  await page
    .locator('[data-tela="cardapio"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await conferir("/m/<token>");
  await page.goto("/dev/design");
  await conferir("/dev/design");
  await page.goto("/");
  await conferir("/");
});

test("pedido do celular até a entrega no balcão, e restaurar volta à semente", async ({
  browser,
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);

  // 1. balcão: um clique e "Iniciar turno"
  await page.goto("/__previa");
  const mesa1 = await urlDaMesa(page, 1);
  await page.getByRole("button", { name: "Entrar como balcão" }).click();
  await page.waitForURL("**/balcao");
  await iniciarTurno(page);
  // o tempo real está ligado: a barra do painel mostra "Conectado"
  await expect(page.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 15_000,
  });
  await expect(page.getByTestId("pedido")).toHaveCount(0);

  // 2. cliente no celular: abre a mesa, monta e envia
  const { contexto, page: telefone } = await celular(browser, base);
  await telefone.goto(mesa1);
  await expect(telefone.getByRole("heading", { level: 1 })).toHaveText("Vieiras");
  await expect(telefone.getByText("MESA 1", { exact: true })).toBeVisible();
  await telefone
    .locator('[data-tela="cardapio"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await telefone
    .getByRole("button", { name: `Adicionar ${BEBIDA_1}`, exact: true })
    .first()
    .click();
  await telefone
    .getByRole("button", { name: `Adicionar uma unidade de ${BEBIDA_1}`, exact: true })
    .first()
    .click();
  await telefone
    .getByRole("button", { name: `Adicionar ${BEBIDA_2}`, exact: true })
    .first()
    .click();
  const barra = telefone.getByRole("link", { name: /Ver meu pedido/ });
  await expect(barra).toContainText("3 bebidas");
  await barra.click();
  await telefone
    .locator('[data-tela="conferir"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await telefone.getByLabel("Quer avisar alguma coisa? (opcional)").fill("sem gelo");
  await telefone.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
  await expect(telefone).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const pedidoId = telefone.url().split("/").pop()!;
  await expect(telefone.getByRole("heading", { name: "Pedido enviado!" })).toBeVisible();
  await expect(telefone.getByText("Já estamos enviando para a sua mesa.")).toBeVisible();
  await expect(telefone.getByTestId("numero-do-pedido")).toHaveText(
    /Mesa 1 · Ficha 1 · Pedido nº \d+/,
  );
  await expect(telefone.getByTestId("fazer-outro-pedido")).toHaveText("FAZER OUTRO PEDIDO");
  await expect(telefone.getByTestId("ver-minha-comanda")).toHaveText("Ver minha comanda");
  await expect(telefone.getByRole("list", { name: "Andamento do pedido" })).toHaveCount(0);
  await expect(telefone.getByRole("button", { name: "Cancelar pedido" })).toHaveCount(0);
  const cancelarDesativado = await telefone.request.post(`/api/pedidos/${pedidoId}/cancelar`);
  expect(cancelarDesativado.status()).toBe(410);

  // 3. balcão: o pedido aparece em TEMPO REAL (poucos segundos, sem esperar a rebusca de 20 s)
  const cartao = page.getByTestId("pedido");
  await expect(cartao).toHaveCount(1, { timeout: 5_000 });
  await expect(cartao.first()).toContainText("MESA 1");
  await expect(cartao.first().getByTestId("cartao-observacao")).toContainText("Obs.: sem gelo");
  await cartao.first().click();
  await expect(page.getByTestId("detalhe-titulo")).toHaveText(/PEDIDO Nº \d+ · MESA 1/);
  await expect(page.getByTestId("detalhe-observacao")).toContainText("sem gelo");

  // um segundo painel (outra aba da mesma conta) já abre mostrando o pedido
  const outra = await page.context().newPage();
  await outra.goto("/balcao");
  await iniciarTurno(outra);
  await expect(outra.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 15_000,
  });
  await expect(outra.getByTestId("pedido")).toHaveCount(1);
  const cartaoOutra = outra.getByTestId("pedido");

  // este painel começa o preparo: o OUTRO painel vê a mudança em tempo real, sem recarregar
  await expect(page.getByTestId("avancar")).toHaveText("Começar preparo");
  await page.getByTestId("avancar").click();
  await expect(page.getByTestId("aviso-acao")).toHaveText("Pedido em preparo.");
  await expect(cartao.first()).toHaveAttribute("data-status", "preparing");
  await expect(cartaoOutra.first()).toHaveAttribute("data-status", "preparing", {
    timeout: 5_000,
  });

  // o outro painel entrega: ESTE painel vê o pedido sair da fila em tempo real
  await cartaoOutra.first().click();
  await expect(outra.getByTestId("avancar")).toHaveText("Marcar como entregue");
  await outra.getByTestId("avancar").click();
  await expect(outra.getByTestId("aviso-acao")).toContainText("Pedido entregue.");
  await expect(outra.getByTestId("aviso-acao-botao")).toHaveText("Desfazer");
  await expect(page.getByTestId("pedido")).toHaveCount(0, { timeout: 5_000 });
  await outra.close();

  // 4. o celular abre "Ver minha comanda" e confere sua ficha e os itens enviados
  await telefone.getByTestId("ver-minha-comanda").click();
  await expect(telefone).toHaveURL(new RegExp(`/m/[A-Za-z0-9]{12}(\\?comanda=1)?$`));
  const comandaCliente = telefone.getByRole("dialog", { name: "Minha comanda" });
  await expect(comandaCliente).toBeVisible();
  await expect(comandaCliente.getByTestId("selo-minha-ficha")).toContainText("Ficha 1");
  await expect(comandaCliente).toContainText(`2× ${BEBIDA_1}`);
  await expect(comandaCliente).toContainText(`1× ${BEBIDA_2}`);

  // 5. restaurar: pedidos zerados e os códigos de QR antigos deixam de valer
  await page.goto("/__previa");
  await expect(page.getByTestId("total-pedidos")).toHaveText("1");
  await restaurar(page);
  await telefone.goto(mesa1);
  await expect(telefone.getByText("Não reconhecemos este código")).toBeVisible();
  const mesa1Nova = await urlDaMesa(page, 1);
  expect(mesa1Nova).not.toBe(mesa1);
  await telefone.goto(mesa1Nova);
  await expect(telefone.getByText("MESA 1", { exact: true })).toBeVisible();
  await contexto.close();

  // o painel do balcão (mesma sessão) volta a ver a fila vazia
  await page.goto("/balcao");
  await expect(page.getByTestId("iniciar-turno")).toBeVisible();
});

test("gestão: funcionário sem delegação leva 403 e marca Esgotado pelo HUD; dono entra direto sem S0 e ativa 'Atender como balcão'", async ({
  browser,
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);

  // funcionário sem delegação: não vê Cardápio nem Mais, leva 403 em gestão, mas marca Esgotado no HUD
  const ctxBalcao = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const balcao = await ctxBalcao.newPage();
  await entrarPeloFormulario(balcao, BALCAO, "/balcao");
  await expect(balcao.getByTestId("iniciar-turno")).toBeVisible();
  await expect(balcao.getByTestId("so-editar-cardapio")).toHaveCount(0);
  await iniciarTurno(balcao);
  await expect(balcao.getByRole("navigation", { name: "Principal" }).getByRole("link")).toHaveText([
    "Pedidos",
    "Mesas",
    "Histórico",
  ]);
  await expect(balcao.getByTestId("abrir-mais")).toHaveCount(0);
  await balcao.getByTestId("abrir-esgotados").click();
  const folhaEsg = balcao.getByTestId("folha-esgotados");
  await folhaEsg.getByTestId("busca-esgotados").fill("brahma 600");
  await folhaEsg.getByRole("switch", { name: BEBIDA_1 }).click();
  await expect(folhaEsg.getByTestId("aviso-esgotados")).toHaveText(
    `${BEBIDA_1} marcada como esgotada.`,
  );
  await folhaEsg.getByRole("switch", { name: BEBIDA_1 }).click();
  await expect(folhaEsg.getByTestId("aviso-esgotados")).toHaveText(
    `${BEBIDA_1} disponível de novo.`,
  );
  await balcao.keyboard.press("Escape");

  for (const rota of [
    "/gestao/cardapio",
    "/gestao/cardapio/imprimir",
    "/gestao/mesas",
    "/gestao/funcionamento",
    "/gestao/mesas/qr",
  ]) {
    expect((await balcao.goto(rota))?.status(), rota).toBe(403);
    await expect(balcao.getByText("Acesso negado").first()).toBeVisible();
  }
  await ctxBalcao.close();

  // Restaura o estado do painel (sai o batimento do funcionário acima): dono entra sem emitir presença
  await restaurar(page);

  // dono: entra direto em /gestao/mesas sem S0, sem emitir presença e sem som até assumir balcão
  const ctxDono = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const dono = await ctxDono.newPage();
  await entrarPeloFormulario(dono, DONO, "/gestao/mesas");
  await expect(dono.getByTestId("iniciar-turno")).toHaveCount(0);
  await expect(dono.getByTestId("abrir-som")).toHaveCount(0);
  await expect(dono.getByTestId("faixa-balcao-offline")).toBeVisible();
  await expect(dono.getByTestId("gestao-resumo")).toContainText("14 mesas, 14 ativas");
  await expect(dono.getByTestId("planta-editor-espaco")).toHaveText(
    "Aqui terá o editor da planta 2D do salão",
  );
  await dono.getByTestId("abrir-mais").click();
  await expect(dono.getByTestId("menu-mais").getByRole("link")).toHaveText([
    "Estatísticas",
    "Mesas e QR",
    "Funcionamento",
    "Equipe",
    "Configurações",
  ]);
  await expect(dono.getByTestId("item-em-breve")).toHaveCount(0);
  await dono.getByTestId("menu-mais").getByRole("link", { name: "Funcionamento" }).click();
  await expect(dono.getByTestId("tela-funcionamento")).toBeVisible();
  await expect(dono.getByTestId("abrir-som")).toHaveCount(0);
  await expect(dono.getByTestId("estado-do-cardapio")).toHaveAttribute("data-aceitando", "false");

  // Atender como balcão / Parar de atender
  await assumirBalcaoComoDono(dono);
  await expect(dono.getByTestId("estado-do-cardapio")).toHaveAttribute("data-aceitando", "true", {
    timeout: 25_000,
  });
  await dono.getByTestId("parar-de-atender").click();
  await expect(dono.getByTestId("abrir-som")).toHaveCount(0);
  await ctxDono.close();
});

test("critério de pronto da etapa 4: o funcionário cadastra uma bebida com foto e ela aparece no celular (prévia, sem Docker)", async ({
  browser,
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  const mesaUrl = await urlDaMesa(page, 2);
  await liberarCardapioParaBalcao(page);
  await instrumentarAudio(page.context());
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como balcão" }).click();
  await page.waitForURL("**/balcao");
  await iniciarTurno(page);
  await expect(page.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 15_000,
  });
  const medidas = await historiaDaGestao({
    page,
    browser,
    base,
    mesaUrl,
    capturar: (p, nome) => p.screenshot({ path: `e2e/capturas/previa-gestao-${nome}.png` }),
  });
  console.log(
    `[gestão] foto: miniatura ${medidas.miniaturaBytes} B, cheia ${medidas.cheiaBytes} B`,
  );
});

test("gestão: categorias (criar, renomear, nome repetido, mover e apagar) na prévia", async ({
  page,
}) => {
  await restaurar(page);
  await liberarCardapioParaBalcao(page);
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como balcão" }).click();
  await page.waitForURL("**/balcao");
  await iniciarTurno(page);
  await historiaDasCategorias(page);
});

// ---------------------------------------------------------------------------------------
// Checkpoint 3 da etapa 4: aviso, funcionamento, mesas, QR, cardápio impresso e modo edição
// ---------------------------------------------------------------------------------------
const capturaCp3 = (page: Page, nome: string) =>
  page.screenshot({ path: `e2e/capturas/previa-cp3-${nome}.png` });

/** Entra com um clique pela página de controle direto na tela pedida (dono não passa por S0). */
async function comoDono(page: Page, destino: string) {
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como dono" }).click();
  await page.waitForURL("**/dono");
  await page.goto(destino);
  await expect(page.getByTestId("iniciar-turno")).toHaveCount(0);
  await expect(page.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 20_000,
  });
}

/**
 * Depois de "Restaurar dados" os ids das bebidas mudam, mas o cardápio em cache do Next (até 1 min) ainda
 * guarda os antigos. Mudar e desfazer o aviso expira a etiqueta do cardápio (como faz qualquer edição).
 */
async function expirarCacheDoCardapio(page: Page) {
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Cardápio" })
    .click();
  await page.getByTestId("abrir-aviso").click();
  await page.getByTestId("campo-aviso").fill("x");
  await page.getByTestId("salvar-aviso").click();
  await expect(page.getByTestId("estado-do-aviso")).toHaveText(
    "Aviso salvo, mas escondido do cardápio.",
  );
  await page.getByTestId("campo-aviso").fill("");
  await page.getByTestId("salvar-aviso").click();
  await expect(page.getByTestId("estado-do-aviso")).toHaveText("Aviso desligado.");
}

test("aviso no cardápio (funcionário) e funcionamento (dono): o celular acompanha cada mudança", async ({
  browser,
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  const mesaUrl = await urlDaMesa(page, 3);
  await comoDono(page, "/gestao/cardapio");
  await assumirBalcaoComoDono(page);
  await historiaDoAviso({ page, browser, base, mesaUrl, capturar: capturaCp3 });
  await historiaDoFuncionamento({ dono: page, browser, base, mesaUrl, capturar: capturaCp3 });
});

test("mesas (dono): nova mesa, lugares, novo QR invalida o antigo, desativar e a recusa com pedido aberto", async ({
  browser,
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  await comoDono(page, "/gestao/mesas");
  await assumirBalcaoComoDono(page);
  await expirarCacheDoCardapio(page);
  const { numeroNovo } = await historiaDasMesas({
    dono: page,
    browser,
    base,
    mesasAntes: 14,
    capturar: capturaCp3,
  });
  expect(numeroNovo).toBe(15);
  expect(await caminhoDoQr(page, numeroNovo)).toMatch(/^\/m\/[A-Za-z0-9]{12}$/);
});

test("imprimir QR codes e cardápio: tamanhos em mm, QR que decodifica, preto no branco, PDF", async ({
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  const mesas = new Map<number, string>();
  const mesaRemota = async (n: number) =>
    mesas.has(n) ? new URL(mesas.get(n)!, base).toString() : null;
  // os endereços das mesas que o teste vai conferir (a página de controle lista só as 3 primeiras)
  for (const n of [1, 2, 3]) mesas.set(n, await urlDaMesa(page, n));
  await page.goto("/__previa");
  await page.getByRole("button", { name: "Entrar como dono" }).click();
  await page.waitForURL("**/dono");

  const origem = new URL(base).origin;
  await historiaDaImpressaoDeQr({
    dono: page,
    restaurante: "Vieiras",
    enderecoEsperado: mesaRemota,
    mesasAtivas: 14,
    avisoDeDominio: `Atenção: este QR aponta para ${origem}, que só funciona neste computador. Antes de imprimir para o salão, configure o domínio próprio.`,
    capturar: capturaCp3,
    pdfDeExemplo: process.env.CP3_PDF_QR,
  });

  // uma bebida esgotada para a cópia "de hoje" do cardápio impresso (dono entra direto sem S0)
  await page.goto("/gestao/cardapio");
  await expect(page.getByTestId("iniciar-turno")).toHaveCount(0);
  // quantas bebidas o cadastro tem: a soma das contagens das categorias
  const contagens = await page
    .getByTestId("lista-de-categorias")
    .getByTestId("categoria")
    .evaluateAll((els) =>
      els.map((e) => Number(e.querySelector("[aria-label$='bebidas']")!.textContent)),
    );
  const totalDeBebidas = contagens.reduce((a, b) => a + b, 0);
  await page.getByTestId("interruptor-disponivel").first().click();
  await expect(page.getByTestId("estado-da-linha").first()).toHaveText("Salvo");
  await historiaDoCardapioImpresso({
    page,
    restaurante: "Vieiras",
    bebidas: totalDeBebidas,
    esgotadas: 1,
    capturar: capturaCp3,
  });
});

test("modo edição: nenhum batimento, som nem tela acesa; outro computador com turno segue recebendo", async ({
  browser,
  page,
}, info) => {
  test.setTimeout(240_000);
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  const mesa1 = await urlDaMesa(page, 1);
  await liberarCardapioParaBalcao(page);

  // computador A: abre a gestão, vê a S0 com a opção discreta e escolhe só editar
  const batimentosA: string[] = [];
  const ctxA = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  await instrumentarAudio(ctxA);
  await ctxA.addInitScript(() => {
    const w = window as unknown as { __wake: number };
    w.__wake = 0;
    const wl = navigator.wakeLock;
    if (wl) {
      const original = wl.request.bind(wl);
      wl.request = (...args) => {
        w.__wake += 1;
        return original(...args);
      };
    }
  });
  const a = await ctxA.newPage();
  a.on("request", (r) => {
    if (r.url().includes("record_panel_heartbeat")) batimentosA.push(r.url());
  });
  await entrarPeloFormulario(a, BALCAO, "/gestao/cardapio");
  await expect(a.getByTestId("iniciar-turno")).toBeVisible({ timeout: 60_000 });
  const soEditar = a.getByTestId("so-editar-cardapio");
  await expect(soEditar).toHaveText("Só editar o cardápio (sem receber pedidos)");
  await capturaCp3(a, "s0-so-editar");
  await expect(a.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 20_000,
  });
  await soEditar.click();

  // a faixa clara, o botão "Iniciar turno" e nada de som
  await expect(a.getByTestId("tela-cardapio")).toBeVisible();
  const faixa = a.getByTestId("faixa-modo-edicao");
  await expect(faixa).toContainText("Modo edição: este computador não está recebendo pedidos");
  await expect(faixa.getByRole("button", { name: "Iniciar turno" })).toBeVisible();
  await expect(a.getByTestId("estado-som")).toHaveCount(0);
  await capturaCp3(a, "faixa-modo-edicao");
  // editar o cardápio funciona no modo edição (e expira o cardápio em cache que sobrou da restauração)
  await expirarCacheDoCardapio(a);

  // o cardápio do cliente fica FECHADO (ninguém com turno; a regra de 2 min está ligada)
  const { contexto, page: telefone } = await celular(browser, base);
  await abrirCardapioNoCelular(telefone, mesa1);
  await expect(telefone.getByTestId("pedidos-fechados")).toHaveText(
    "No momento, peça direto com o atendente.",
  );

  // espera mais que o intervalo do batimento (30 s): com turno haveria pelo menos 2 envios
  await a.waitForTimeout(35_000);
  expect(batimentosA, "nenhum batimento no modo edição").toEqual([]);
  expect(await osciladores(a)).toBe(0);
  expect(await a.evaluate(() => (window as unknown as { __wake: number }).__wake)).toBe(0);
  await abrirCardapioNoCelular(telefone, mesa1);
  await expect(telefone.getByTestId("pedidos-fechados")).toBeVisible();

  // Pedidos, Mesas e Histórico levam à explicação (e o Cardápio continua livre)
  for (const nome of ["Pedidos", "Mesas", "Histórico"]) {
    await a
      .getByRole("navigation", { name: "Principal" })
      .getByRole("link", { name: new RegExp(`^${nome}`) })
      .click();
    await expect(a.getByTestId("so-com-turno")).toContainText("Você está no modo edição");
  }
  await capturaCp3(a, "modo-edicao-pedidos");
  await a.getByRole("link", { name: "Voltar ao cardápio" }).click();
  await expect(a.getByTestId("tela-cardapio")).toBeVisible();

  // computador B: inicia o turno de verdade; o cardápio do cliente abre e o pedido chega em B
  const ctxB = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  await instrumentarAudio(ctxB);
  const b = await ctxB.newPage();
  await entrarPeloFormulario(b, BALCAO, "/balcao");
  await iniciarTurno(b);
  await expect(b.getByTestId("estado-som")).toHaveText("Som ligado");
  await abrirCardapioNoCelular(telefone, mesa1);
  await expect(telefone.getByTestId("pedidos-fechados")).toHaveCount(0);
  await pedidoNoCelular(telefone, mesa1, BEBIDA_1);
  await expect(b.getByTestId("pedido")).toHaveCount(1, { timeout: 10_000 });
  expect(await osciladores(b)).toBeGreaterThanOrEqual(2); // B toca
  // A só vê o selo na barra: sem som e ainda sem batimento
  await expect(a.getByTestId("contador-pedidos")).toHaveText("1", { timeout: 15_000 });
  expect(await osciladores(a)).toBe(0);
  expect(batimentosA).toEqual([]);

  // A inicia o turno pela faixa: volta à S0, e agora sim o batimento sai
  await faixa.getByRole("button", { name: "Iniciar turno" }).click();
  await expect(a.getByTestId("iniciar-turno")).toBeVisible();
  await iniciarTurno(a);
  await expect(a.getByTestId("faixa-modo-edicao")).toHaveCount(0);
  await expect.poll(() => batimentosA.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(a.getByTestId("estado-som")).toHaveText("Som ligado");

  await contexto.close();
  await ctxA.close();
  await ctxB.close();
});

// ---------------------------------------------------------------------------------------
// Checkpoint 4 da etapa 4: barra em uma linha e acessibilidade das telas novas
// ---------------------------------------------------------------------------------------
const capturaCp4 = (page: Page, nome: string) =>
  page.screenshot({ path: `e2e/capturas/previa-cp4-${nome}.png` });

test("barra do topo em uma linha a 1280x720 e 1366x768, para funcionário e dono (inclusive com pedido novo e pausa)", async ({
  browser,
  page,
}, info) => {
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  const mesaUrl = await urlDaMesa(page, 3);
  await comoDono(page, "/gestao/cardapio");
  await expirarCacheDoCardapio(page);

  const ctxFuncionario = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const funcionario = await ctxFuncionario.newPage();
  await entrarPeloFormulario(funcionario, BALCAO, "/balcao");
  await iniciarTurno(funcionario);
  await expect(funcionario.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 20_000,
  });

  await historiaDaBarraEmUmaLinha({
    funcionario,
    dono: page,
    browser,
    base,
    mesaUrl,
    bebida: BEBIDA_1,
    capturar: capturaCp4,
  });
  await ctxFuncionario.close();
});

test("acessibilidade e temas das telas novas (axe, contraste, foco, Tab, texto cortado e zoom de 200%)", async ({
  browser,
  page,
}, info) => {
  test.setTimeout(240_000);
  const base = baseDe(info.project.use.baseURL);
  await restaurar(page);
  const contexto = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const dono = await contexto.newPage();
  await entrarPeloFormulario(dono, DONO, "/gestao/cardapio");
  await expect(dono.getByTestId("iniciar-turno")).toHaveCount(0);
  await expect(dono.getByTestId("tela-cardapio")).toBeVisible({ timeout: 60_000 });
  await expect(dono.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 20_000,
  });

  const ctxFunc = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  const funcS0 = await ctxFunc.newPage();
  await entrarPeloFormulario(funcS0, BALCAO, "/balcao");
  await expect(funcS0.getByTestId("iniciar-turno")).toBeVisible({ timeout: 60_000 });

  await historiaDaAcessibilidade({ dono, funcionarioS0: funcS0, capturar: capturaCp4 });
  await historiaDaAcessibilidadeDasFolhas(dono);
  await ctxFunc.close();
  await contexto.close();
});
