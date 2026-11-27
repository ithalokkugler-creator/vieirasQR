import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Estatísticas do dono (etapa 5, CP1) na PRÉVIA sem Docker (`npm run test:previa`): o dono entra, vê o
 * estado vazio, gera os 30 dias de exemplo, abre /dono, troca o período, escolhe datas, baixa a planilha
 * (e a soma da planilha bate com "Vendas registradas" da tela); o funcionário é barrado.
 */

test.describe.configure({ mode: "serial" });

const baseDe = (url: string | undefined) => url ?? "http://127.0.0.1:3200";

async function restaurar(page: Page) {
  await page.goto("/__previa");
  page.once("dialog", (dialogo) => void dialogo.accept());
  await page.getByRole("button", { name: "Restaurar dados" }).click();
  await expect(page.getByTestId("total-pedidos")).toHaveText("0");
}

async function entrarComoDono(page: Page) {
  await page.goto("/__previa");
  await Promise.all([
    page.waitForURL("**/dono"),
    page.getByRole("button", { name: "Entrar como dono" }).click(),
  ]);
}

/** "R$ 22.665,50" (com espaço sem quebra) -> 2266550 */
function emCentavos(texto: string): number {
  return Number(texto.replace(/[^\d,]/g, "").replace(",", "")) || 0;
}

const numero = async (page: Page, id: string) =>
  Number((await page.getByTestId(`${id}-valor`).innerText()).replace(/\D/g, ""));

async function novoContexto(browser: Browser, base: string) {
  const contexto = await browser.newContext({ baseURL: base, locale: "pt-BR" });
  return { contexto, page: await contexto.newPage() };
}

test("o funcionário é barrado em /dono e na planilha", async ({ browser }, info) => {
  const { contexto, page } = await novoContexto(browser, baseDe(info.project.use.baseURL));
  await page.goto("/__previa");
  await Promise.all([
    page.waitForURL("**/balcao"),
    page.getByRole("button", { name: "Entrar como balcão" }).click(),
  ]);
  const resposta = await page.goto("/dono");
  expect(resposta?.status()).toBe(403);
  await expect(page.getByText("Acesso negado")).toBeVisible();
  const planilha = await page.request.get("/dono/exportar?de=2026-01-01&ate=2026-01-02");
  expect(planilha.status()).toBe(403);
  // no menu "Mais" o funcionário nem vê Estatísticas
  await page.goto("/balcao");
  await expect(page.getByTestId("abrir-mais")).toHaveCount(0);
  await contexto.close();
});

test("sem pedidos entregues a tela diz isso, e Estatísticas está no menu Mais", async ({
  page,
}) => {
  await restaurar(page);
  await entrarComoDono(page);
  await expect(page.getByRole("heading", { level: 1, name: "Estatísticas" })).toBeVisible();
  await expect(page.getByTestId("estado-vazio")).toContainText(
    "Ainda não há pedidos entregues neste período",
  );
  // o menu Mais aponta para /dono
  await page.getByTestId("abrir-mais").click();
  await expect(
    page.getByTestId("menu-mais").getByRole("link", { name: "Estatísticas" }),
  ).toHaveAttribute("href", "/dono");
});

test("gera os 30 dias de exemplo e a tela enche; trocar o período muda os números", async ({
  page,
}) => {
  await entrarComoDono(page);
  await page.goto("/__previa");
  await page.getByTestId("gerar-exemplo").click();
  await expect(page.getByTestId("aviso-exemplo")).toContainText("pedidos de exemplo em 30 dias");
  await page.getByTestId("aviso-exemplo").getByRole("link", { name: "área do dono" }).click();
  await page.waitForURL("**/dono");

  // sem período no endereço: 7 dias
  await expect(page.getByTestId("periodo-7-dias")).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("estado-vazio")).toHaveCount(0);
  const pedidos7 = await numero(page, "numero-pedidos");
  const bebidas7 = await numero(page, "numero-bebidas");
  expect(pedidos7).toBeGreaterThan(50);
  expect(bebidas7).toBeGreaterThan(pedidos7);

  // os blocos
  for (const bloco of [
    "numeros-do-topo",
    "bloco-bebidas-por-dia",
    "bloco-mais-vendidas",
    "bloco-horarios-de-pico",
    "bloco-mesas-que-mais-pedem",
    "bloco-menos-vendidas",
    "bloco-por-categoria",
    "bloco-atendimento",
    "bloco-itens-faltando",
    "bloco-ticket-medio",
    "bloco-chamados",
  ]) {
    await expect(page.getByTestId(bloco), bloco).toBeVisible();
  }
  await expect(page.getByTestId("ticket-medio")).toContainText("Por ficha (celular)");
  await expect(page.getByTestId("ticket-medio")).toContainText("Média de fichas por mesa");
  await expect(page.getByTestId("ticket-medio")).toContainText("Mesas com mais de 1 ficha");
  await expect(page.getByTestId("lista-de-mesas")).toContainText(/fichas?/);
  await expect(page.getByTestId("itens-faltando")).toContainText("Total de avisos");
  await expect(page.getByTestId("numero-vendas")).toContainText("Estimativa");
  await expect(page.getByTestId("numero-vendas")).toContainText("Celular");
  await expect(page.getByTestId("lista-mais-vendidas").locator("li")).toHaveCount(10);
  await expect(page.getByTestId("grafico-por-dia")).toHaveAttribute(
    "aria-label",
    /Bebidas por dia/,
  );
  // o mesmo gráfico como tabela
  await page.getByText("Ver como tabela").click();
  await expect(page.getByTestId("tabela-por-dia").locator("tbody tr")).toHaveCount(7);
  // "por valor" troca a lista
  await page.getByTestId("mais-vendidas-valor").click();
  await expect(page.getByTestId("mais-vendidas-valor")).toHaveAttribute("aria-pressed", "true");

  // 30 dias: o endereço leva o período e os números crescem
  await page.getByTestId("periodo-30-dias").click();
  await page.waitForURL(/\/dono\?de=\d{4}-\d{2}-\d{2}&ate=\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByTestId("periodo-30-dias")).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("rotulo-do-periodo")).toContainText("30 dias");
  const pedidos30 = await numero(page, "numero-pedidos");
  expect(pedidos30).toBeGreaterThan(pedidos7 * 2);
  await expect(page.getByTestId("grafico-por-dia")).toHaveAttribute(
    "aria-label",
    /de \d\d\/\d\d a/,
  );

  // recarregar mantém o período (ele está no endereço)
  const endereco = page.url();
  await page.reload();
  expect(page.url()).toBe(endereco);
  await expect(page.getByTestId("periodo-30-dias")).toHaveAttribute("aria-current", "true");
  expect(await numero(page, "numero-pedidos")).toBe(pedidos30);

  // Hoje
  await page.getByTestId("periodo-hoje").click();
  await page.waitForURL(/de=(\d{4}-\d{2}-\d{2})&ate=\1$/);
  await expect(page.getByTestId("periodo-hoje")).toHaveAttribute("aria-current", "true");
});

test("escolher datas, datas inválidas no endereço e a planilha CSV que bate com a tela", async ({
  page,
}) => {
  await entrarComoDono(page);
  const url = new URL(page.url());
  // pega "hoje" do próprio atalho (de = ate = hoje)
  await page.goto(`${url.origin}/dono`);
  const hrefHoje = await page.getByTestId("periodo-hoje").getAttribute("href");
  const hoje = /ate=(\d{4}-\d{2}-\d{2})/.exec(hrefHoje!)![1];
  const soma = (iso: string, dias: number) => {
    const [a, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
  };
  const de = soma(hoje, -12);
  const ate = soma(hoje, -6);

  // Escolher datas pelo formulário
  await page.getByTestId("periodo-datas").click();
  await page.locator('input[name="de"]').fill(de);
  await page.locator('input[name="ate"]').fill(ate);
  await page.getByRole("button", { name: "Ver", exact: true }).click();
  await page.waitForURL(`**/dono?de=${de}&ate=${ate}`);
  await expect(page.getByTestId("periodo-datas")).toBeVisible();
  await expect(page.getByTestId("rotulo-do-periodo")).toContainText("7 dias");
  await expect(page.getByTestId("aviso-do-periodo")).toHaveCount(0);
  const vendasNaTela = emCentavos(await page.getByTestId("numero-vendas-valor").innerText());
  expect(vendasNaTela).toBeGreaterThan(0);
  expect(await page.getByTestId("grafico-por-dia").getAttribute("aria-label")).toContain(
    `${de.slice(8, 10)}/${de.slice(5, 7)}`,
  );

  // a planilha do mesmo período
  const baixar = page.waitForEvent("download");
  await page.getByTestId("baixar-planilha").click();
  const arquivo = await baixar;
  expect(arquivo.suggestedFilename()).toBe(`vendas-${de}-a-${ate}.csv`);
  const bytes = readFileSync((await arquivo.path())!);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8
  const linhas = bytes.toString("utf8").slice(1).split("\r\n").filter(Boolean);
  expect(linhas[0]).toBe(
    "Dia de operação;Data e hora do pedido;Pedido nº;Mesa;Comanda;Ficha;Origem;Bebida;Categoria;Quantidade;Preço unitário (R$);Total (R$);Tempo até entregar (s)",
  );
  expect(linhas.length).toBeGreaterThan(50);
  let totalDaPlanilha = 0;
  let bebidasDaPlanilha = 0;
  let comFicha = 0;
  for (const linha of linhas.slice(1)) {
    const c = linha.split(";");
    expect(c).toHaveLength(13);
    expect(c[0]).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    if (c[4]) expect(c[4]).toMatch(/^#[A-Za-z0-9]+$/);
    expect(c[5]).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    if (c[5].startsWith("Ficha ")) comFicha += 1;
    expect(["Celular", "Balcão"]).toContain(c[6]);
    totalDaPlanilha += Math.round(Number(c[11].replace(",", ".")) * 100);
    bebidasDaPlanilha += Number(c[9]);
  }
  expect(comFicha).toBeGreaterThan(0);
  expect(totalDaPlanilha).toBe(vendasNaTela);
  expect(bebidasDaPlanilha).toBe(await numero(page, "numero-bebidas"));

  // datas que não servem no endereço: volta para 7 dias, com aviso
  await page.goto(`/dono?de=2026-02-30&ate=ontem`);
  await expect(page.getByTestId("aviso-do-periodo")).toContainText("Mostrando os últimos 7 dias");
  await expect(page.getByTestId("periodo-7-dias")).toHaveAttribute("aria-current", "true");

  // a rota da planilha recusa período ruim
  expect((await page.request.get("/dono/exportar?de=lixo&ate=lixo")).status()).toBe(400);
  expect((await page.request.get(`/dono/exportar?de=${ate}&ate=${de}`)).status()).toBe(400);
});

test("no celular os blocos empilham, sem rolagem para o lado", async ({ browser }, info) => {
  const { contexto, page } = await novoContexto(browser, baseDe(info.project.use.baseURL));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/__previa");
  await Promise.all([
    page.waitForURL("**/dono"),
    page.getByRole("button", { name: "Entrar como dono" }).click(),
  ]);
  await expect(page.getByTestId("tela-estatisticas")).toBeVisible();
  const [rolagem, largura] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(rolagem).toBeLessThanOrEqual(largura);
  await contexto.close();
});

test("restaurar apaga o exemplo e a tela volta ao estado vazio", async ({ page }) => {
  await restaurar(page);
  await entrarComoDono(page);
  await expect(page.getByTestId("estado-vazio")).toBeVisible();
});
