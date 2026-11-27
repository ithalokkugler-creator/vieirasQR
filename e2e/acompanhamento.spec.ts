import { type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { expect, test } from "./base";
import { balcao, carregarDados, limparPedidos, supabaseLocal, type Dados } from "./ambiente";
import { painelSemBatimento, painelVivo } from "../tests/apoio/painel-vivo";
import { semRolagemHorizontal, textosSemContraste } from "./apoio";

/**
 * Telas do cliente, checkpoint 4 e Fase 5–7: confirmação pós-pedido (C4), chamar atendente (C5),
 * estados especiais (C6), folha "Minha comanda" por ficha + reporte de item faltando e conferência
 * estável. Com o app de produção (`next start`) e o Supabase local de verdade; o balcão é simulado
 * direto no banco (`balcao(admin)`), do jeito que o painel mudaria o pedido.
 *
 * Cada celular usa as suas mesas (1 a 4 no Pixel 7, 5 a 8 no iPhone 13): o limite de 6 pedidos por mesa
 * a cada 10 minutos e o de 3 pendentes por aparelho não atrapalham, e cada teste começa com as mesas limpas.
 */

const { admin } = supabaseLocal();
const bar = balcao(admin);

const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";

const MESAS: Record<string, number[]> = { "pixel-7": [1, 2, 3, 4], "iphone-13": [5, 6, 7, 8] };
const mesas = (info: TestInfo) => MESAS[info.project.name];
const TODAS = Object.values(MESAS).flat();

let dados: Dados;

test.beforeAll(async () => {
  dados = await carregarDados(admin);
});

test.beforeEach(async () => {
  await limparPedidos(admin, dados.restaurantId, TODAS);
  // O seed exige painel vivo (require_live_panel = true): batimento recente antes de cada teste.
  await painelVivo(admin);
});

test.afterAll(async () => {
  await restaurarRestaurante();
  await limparPedidos(admin, dados.restaurantId, TODAS);
});

async function restaurarRestaurante() {
  await admin
    .from("restaurants")
    .update({
      ordering_paused_until: null,
      opening_hours: null,
      require_live_panel: true,
      panel_last_seen_at: new Date().toISOString(),
    })
    .eq("id", dados.restaurantId);
}

// ---------------------------------------------------------------------------------------
// Ajudantes
// ---------------------------------------------------------------------------------------
const urlDaMesa = (mesa: number) => `/m/${dados.tokens[mesa]}`;
const urlAcompanhar = (mesa: number, publicId: string) =>
  `${urlDaMesa(mesa)}/acompanhar/${publicId}`;

type Tela = "cardapio" | "conferir" | "acompanhar";
async function esperarHidratar(page: Page, tela: Tela) {
  // No cardápio a marca fica na barra do pedido, que some (empty:hidden) enquanto não há bebida.
  const visivel = tela === "cardapio" ? "" : ":visible";
  await page
    .locator(`[data-tela="${tela}"][data-hidratado="true"]${visivel}`)
    .waitFor({ state: "attached" });
}

/** Cria um pedido pela API, como um celular qualquer (sem passar pela tela). */
async function criarPedido(request: APIRequestContext, mesa: number, bebida = BRAHMA) {
  const resposta = await request.post("/api/pedidos", {
    data: {
      token: dados.tokens[mesa],
      client_id: crypto.randomUUID(),
      idempotency_key: crypto.randomUUID(),
      items: [{ product_id: dados.produtos[bebida], quantity: 2 }],
    },
  });
  expect(resposta.status()).toBe(201);
  const corpo = (await resposta.json()) as { public_id: string; daily_number: number };
  return { publicId: corpo.public_id, numero: corpo.daily_number };
}

const adicionar = (page: Page, bebida: string) =>
  page.getByRole("button", { name: `Adicionar ${bebida}`, exact: true }).first();
const barraDoPedido = (page: Page) => page.getByRole("link", { name: /Ver meu pedido/ });

/** Pelo celular, de ponta a ponta: cardápio, uma bebida, conferir, enviar. Devolve o id do pedido. */
async function fazerPedidoPelaTela(page: Page, mesa: number, bebida = BRAHMA): Promise<string> {
  await page.goto(urlDaMesa(mesa));
  await esperarHidratar(page, "cardapio");
  await adicionar(page, bebida).click();
  await barraDoPedido(page).click();
  await esperarHidratar(page, "conferir");
  await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
  await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await esperarHidratar(page, "acompanhar");
  return page.url().split("/").pop()!;
}

const titulo = (page: Page) => page.getByRole("heading", { level: 1 });

/** Quantas vezes o navegador consultou GET /api/pedidos/<id>. */
function contarConsultas(page: Page, publicId: string) {
  let total = 0;
  page.on("request", (request) => {
    if (request.method() === "GET" && request.url().includes(`/api/pedidos/${publicId}`)) total++;
  });
  return () => total;
}

/**
 * Controla a visibilidade da aba e o relógio do aparelho nos testes: `__esconder()`, `__mostrar()` e
 * `__adiantar(ms)` (a página "dorme" por esse tempo). Tem que entrar ANTES de abrir a página.
 */
async function instalarControles(page: Page) {
  await page.addInitScript(() => {
    const realNow = Date.now.bind(Date);
    let skew = 0;
    Date.now = () => realNow() + skew;
    let estado = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
    const w = window as unknown as Record<string, unknown>;
    w.__esconder = () => {
      estado = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    };
    w.__mostrar = () => {
      estado = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    };
    w.__adiantar = (ms: number) => {
      skew += ms;
    };
  });
}
const controle = (page: Page, nome: "__esconder" | "__mostrar") =>
  page.evaluate((n) => (window as unknown as Record<string, () => void>)[n](), nome);
const adiantar = (page: Page, ms: number) =>
  page.evaluate(
    (n) => (window as unknown as Record<string, (ms: number) => void>).__adiantar(n),
    ms,
  );

// ---------------------------------------------------------------------------------------
// C4: confirmação pós-pedido (sem timeline, sem polling e sem cancelamento pelo cliente)
// ---------------------------------------------------------------------------------------
test.describe("C4: confirmação pós-pedido", () => {
  test("mostra confirmação com ficha, sem linha do tempo, sem polling e sem cancelar", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    const publicId = await fazerPedidoPelaTela(page, mesa);
    const consultas = contarConsultas(page, publicId);

    const gravado = await admin
      .from("orders")
      .select("daily_number")
      .eq("public_id", publicId)
      .single();
    const numero = gravado.data!.daily_number;

    await expect(titulo(page)).toHaveText("Pedido enviado!");
    await expect(page.getByText("Já estamos enviando para a sua mesa.")).toBeVisible();
    await expect(page.getByTestId("numero-do-pedido")).toHaveText(
      `Mesa ${mesa} · Ficha 1 · Pedido nº ${numero}`,
    );
    await expect(page.getByText(`1× ${BRAHMA}`)).toBeVisible();
    await expect(page.getByTestId("total")).toHaveText(/R\$\s14,00/);

    await expect(page.getByTestId("fazer-outro-pedido")).toHaveText("FAZER OUTRO PEDIDO");
    await expect(page.getByTestId("fazer-outro-pedido")).toHaveAttribute("href", urlDaMesa(mesa));
    await expect(page.getByTestId("ver-minha-comanda")).toHaveText("Ver minha comanda");
    await expect(page.getByTestId("ver-minha-comanda")).toHaveAttribute(
      "href",
      `${urlDaMesa(mesa)}?comanda=1`,
    );
    await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();

    // zero timeline de 3 passos, zero botão cancelar, zero polling contínuo
    await expect(page.locator("li[data-step]")).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Andamento do pedido" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancelar pedido" })).toHaveCount(0);

    // mesmo após o balcão avançar o pedido internamente, o cliente não dispara polling
    await bar.preparar(publicId);
    await bar.entregar(publicId);
    await page.waitForTimeout(6500);
    expect(consultas()).toBe(0);
    await expect(titulo(page)).toHaveText("Pedido enviado!");
  });

  test("cancelado pelo balcão já vem pronto no HTML, com ou sem motivo e sem Ver minha comanda", async ({
    page,
    request,
  }, info) => {
    const [mesa] = mesas(info);
    const { publicId } = await criarPedido(request, mesa);
    await bar.cancelar(publicId, "Bebida acabou");
    await page.goto(urlAcompanhar(mesa, publicId));
    await esperarHidratar(page, "acompanhar");

    await expect(titulo(page)).toHaveText("Pedido cancelado");
    await expect(page.getByTestId("faixa-cancelado")).toHaveText(
      "Não conseguimos atender este pedido: Bebida acabou. Fale com um atendente.",
    );
    await expect(page.getByText("Já estamos enviando para a sua mesa.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancelar pedido" })).toHaveCount(0);
    await expect(page.getByTestId("ver-minha-comanda")).toHaveCount(0);
    await expect(page.getByTestId("fazer-outro-pedido")).toBeVisible();
    await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();

    const semMotivo = await criarPedido(request, mesa);
    await bar.cancelar(semMotivo.publicId, null);
    await page.goto(urlAcompanhar(mesa, semMotivo.publicId));
    await expect(page.getByTestId("faixa-cancelado")).toHaveText(
      "Não conseguimos atender este pedido. Fale com um atendente.",
    );
  });

  test("POST /api/pedidos/[id]/cancelar retorna 410 (cancelamento pelo cliente desativado)", async ({
    request,
  }, info) => {
    const [mesa] = mesas(info);
    const { publicId } = await criarPedido(request, mesa);

    const resposta = await request.post(`/api/pedidos/${publicId}/cancelar`, {
      data: { token: dados.tokens[mesa] },
    });
    expect(resposta.status()).toBe(410);
    const corpo = (await resposta.json()) as { code?: string; message?: string };
    expect(corpo.code).toBe("cancelamento_desativado");
    expect(corpo.message).toBe(
      "Para cancelar ou alterar um pedido já enviado, fale com o atendente.",
    );

    const gravado = await admin.from("orders").select("status").eq("public_id", publicId).single();
    expect(gravado.data!.status).toBe("pending");
  });

  test("preço ajustado no servidor avisa o cliente na tela de confirmação", async ({
    page,
    request,
  }, info) => {
    const [mesa] = mesas(info);
    const { publicId } = await criarPedido(request, mesa);

    await page.goto(urlDaMesa(mesa));
    await page.evaluate(
      ({ id, token }) => {
        localStorage.setItem(
          "vieirasqr:pedidos",
          JSON.stringify([
            {
              public_id: id,
              token,
              created_at: new Date().toISOString(),
              expected_cents: 1000,
              tab_number: 1,
            },
          ]),
        );
      },
      { id: publicId, token: dados.tokens[mesa] },
    );

    await page.goto(urlAcompanhar(mesa, publicId));
    await esperarHidratar(page, "acompanhar");
    await expect(
      page.getByText("O preço foi ajustado para R$ 28,00 conforme o cardápio atual."),
    ).toBeVisible();
  });

  test("outro aparelho vê o pedido sem expor ficha de outro cliente e sem localStorage", async ({
    page,
    request,
  }, info) => {
    const [mesa] = mesas(info);
    const { publicId, numero } = await criarPedido(request, mesa);
    await page.goto(urlAcompanhar(mesa, publicId));
    await esperarHidratar(page, "acompanhar");
    await expect(titulo(page)).toHaveText("Pedido enviado!");
    await expect(page.getByTestId("numero-do-pedido")).toHaveText(
      `Mesa ${mesa} · Pedido nº ${numero}`,
    );
    await expect(page.getByRole("button", { name: "Cancelar pedido" })).toHaveCount(0);
    const guardado = await page.evaluate(() => localStorage.length);
    expect(guardado).toBe(0);
  });

  test("a primeira tela já vem pronta do servidor, sem JavaScript e sem tela vazia", async ({
    page,
    request,
    vigia,
  }, info) => {
    vigia.permitir(/net::ERR_FAILED/); // os arquivos de JavaScript são recusados de propósito
    const [mesa] = mesas(info);
    const { publicId, numero } = await criarPedido(request, mesa);
    await page.route(/\/_next\/static\/.*\.js/, (route) => route.abort());
    await page.goto(urlAcompanhar(mesa, publicId));
    await expect(titulo(page)).toHaveText("Pedido enviado!");
    await expect(page.getByText("Já estamos enviando para a sua mesa.")).toBeVisible();
    await expect(page.getByTestId("numero-do-pedido")).toHaveText(
      `Mesa ${mesa} · Pedido nº ${numero}`,
    );
    await expect(page.getByText(`2× ${BRAHMA}`)).toBeVisible();
    await expect(page.locator('[data-tela="acompanhar"][data-hidratado="true"]')).toHaveCount(0);
  });

  test("pedido inexistente: mensagem amigável, volta ao cardápio e chamar atendente", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    for (const id of [crypto.randomUUID(), "isto-nao-e-um-id"]) {
      await page.goto(urlAcompanhar(mesa, id));
      await expect(page.getByTestId("pedido-nao-encontrado")).toHaveText(
        "Não encontramos este pedido.",
      );
      await expect(page.getByRole("link", { name: "Voltar ao cardápio" })).toHaveAttribute(
        "href",
        urlDaMesa(mesa),
      );
      await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();
    }
  });
});

// ---------------------------------------------------------------------------------------
// C5: chamar atendente
// ---------------------------------------------------------------------------------------
test.describe("C5: chamar atendente", () => {
  const abrirFolha = async (page: Page) => {
    await page.getByRole("button", { name: "Chamar atendente" }).click();
    const folha = page.getByRole("dialog");
    await expect(folha).toBeVisible();
    await expect(folha.getByRole("heading", { name: "Como podemos ajudar?" })).toBeVisible();
    return folha;
  };

  async function chamados(mesa: number) {
    const tabela = await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("number", mesa)
      .single();
    const resposta = await admin
      .from("service_calls")
      .select("kind, status")
      .eq("table_id", tabela.data!.id)
      .order("kind");
    return resposta.data ?? [];
  }

  test("duas opções, 'Pronto!' e depois 'Atendente a caminho' para cada tipo", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");

    let folha = await abrirFolha(page);
    await expect(folha.getByText("PRECISO DE AJUDA")).toBeVisible();
    await expect(folha.getByText("Um atendente vem até a mesa")).toBeVisible();
    await expect(folha.getByText("QUERO A CONTA")).toBeVisible();
    await expect(folha.getByText("Levamos a conta até a mesa")).toBeVisible();
    await expect(folha.getByRole("button", { name: "Fechar" })).toBeVisible();
    // alvos de 48 px
    for (const botao of await folha.getByRole("button").all()) {
      expect((await botao.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }

    // "Cancelar" fecha sem chamar ninguém
    await folha.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await chamados(mesa)).toEqual([]);

    // preciso de ajuda
    folha = await abrirFolha(page);
    await folha.locator('[data-chamado="waiter"]').click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("chamado-confirmacao")).toHaveText(
      `Pronto! Um atendente já vem até a Mesa ${mesa}.`,
    );
    expect(await chamados(mesa)).toEqual([{ kind: "waiter", status: "open" }]);

    // do mesmo tipo: "Atendente a caminho" (e o toque não cria outro)
    folha = await abrirFolha(page);
    const ajuda = folha.locator('[data-chamado="waiter"]');
    await expect(ajuda).toContainText("Atendente a caminho");
    await expect(ajuda).toHaveAttribute("aria-disabled", "true");
    // aria-disabled: o toque não faz nada. O evento vai direto ao botão (e não ao ponto da tela): com a
    // folha ainda deslizando, um clique por coordenada podia cair no "Quero a conta" logo abaixo.
    await ajuda.dispatchEvent("click");
    expect(await chamados(mesa)).toEqual([{ kind: "waiter", status: "open" }]);
    await expect(folha.locator('[data-chamado="bill"]')).toContainText("QUERO A CONTA");

    // a conta é outro tipo: pode chamar
    await folha.locator('[data-chamado="bill"]').click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("chamado-confirmacao")).toHaveText(
      `Pronto! Levamos a conta até a Mesa ${mesa}.`,
    );
    expect(await chamados(mesa)).toEqual([
      { kind: "waiter", status: "open" },
      { kind: "bill", status: "open" },
    ]);

    folha = await abrirFolha(page);
    await expect(folha.locator('[data-chamado="waiter"]')).toContainText("Atendente a caminho");
    await expect(folha.locator('[data-chamado="bill"]')).toContainText("Atendente a caminho");
  });

  test("lembra depois de recarregar, vence em 10 min e o servidor confirma o chamado aberto", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    let folha = await abrirFolha(page);
    await folha.locator('[data-chamado="waiter"]').click();
    await expect(page.getByTestId("chamado-confirmacao")).toBeVisible();

    // recarregar: continua "a caminho"
    await page.reload();
    await esperarHidratar(page, "cardapio");
    folha = await abrirFolha(page);
    await expect(folha.locator('[data-chamado="waiter"]')).toContainText("Atendente a caminho");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // passaram 11 minutos: o botão volta ao normal...
    await page.evaluate(() => {
      const chave = "vieirasqr:chamados";
      const dados = JSON.parse(localStorage.getItem(chave)!) as Record<
        string,
        Record<string, number>
      >;
      for (const mesa of Object.values(dados)) {
        for (const tipo of Object.keys(mesa)) mesa[tipo] -= 11 * 60_000;
      }
      localStorage.setItem(chave, JSON.stringify(dados));
    });
    await page.reload();
    await esperarHidratar(page, "cardapio");
    folha = await abrirFolha(page);
    await expect(folha.locator('[data-chamado="waiter"]')).toContainText("PRECISO DE AJUDA");

    // ...mas o chamado continua aberto no banco: chamar de novo reaproveita, não duplica
    await folha.locator('[data-chamado="waiter"]').click();
    await expect(page.getByTestId("chamado-confirmacao")).toHaveText(
      `Um atendente já está a caminho da Mesa ${mesa}.`,
    );
    expect(await chamados(mesa)).toEqual([{ kind: "waiter", status: "open" }]);
  });

  test("sem internet: avisa na folha e não perde nada; depois funciona", async ({
    page,
    context,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    const folha = await abrirFolha(page);

    await context.setOffline(true);
    await folha.locator('[data-chamado="waiter"]').click();
    await expect(folha.getByRole("alert")).toHaveText(
      "Sem internet. Confira o Wi-Fi ou os dados do celular.",
    );
    expect(await chamados(mesa)).toEqual([]);

    await context.setOffline(false);
    await folha.locator('[data-chamado="waiter"]').click();
    await expect(page.getByTestId("chamado-confirmacao")).toBeVisible();
    expect(await chamados(mesa)).toEqual([{ kind: "waiter", status: "open" }]);
  });

  test("também no acompanhamento e na tela de pedido não encontrado", async ({
    page,
    request,
  }, info) => {
    const [mesa] = mesas(info);
    const { publicId } = await criarPedido(request, mesa);
    await page.goto(urlAcompanhar(mesa, publicId));
    await esperarHidratar(page, "acompanhar");
    let folha = await abrirFolha(page);
    await folha.locator('[data-chamado="bill"]').click();
    await expect(page.getByTestId("chamado-confirmacao")).toHaveText(
      `Pronto! Levamos a conta até a Mesa ${mesa}.`,
    );
    expect(await chamados(mesa)).toEqual([{ kind: "bill", status: "open" }]);

    await page.goto(urlAcompanhar(mesa, crypto.randomUUID()));
    folha = await abrirFolha(page);
    await expect(folha.locator('[data-chamado="bill"]')).toContainText("Atendente a caminho"); // lembra deste aparelho
    await expect(folha.locator('[data-chamado="waiter"]')).toContainText("PRECISO DE AJUDA");
  });
});

// ---------------------------------------------------------------------------------------
// C6: estados especiais
// ---------------------------------------------------------------------------------------
test.describe("C6: estados especiais", () => {
  /** Hora e dia da semana de agora no fuso do restaurante. */
  function agoraEmSaoPaulo() {
    const partes = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo",
      weekday: "short",
      hour: "numeric",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const dia = partes
      .find((p) => p.type === "weekday")!
      .value.toLowerCase()
      .slice(0, 3);
    return { dia, hora: Number(partes.find((p) => p.type === "hour")!.value) };
  }
  const DIAS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

  test("fora do horário: cardápio visível, sem Adicionar e 'Pedidos pelo celular abrem às 18h'", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    const { dia, hora } = agoraEmSaoPaulo();
    // até as 16h59 abre hoje às 18h; depois disso, só amanhã às 18h
    const hoje = hora < 17;
    const alvo = hoje ? dia : DIAS[(DIAS.indexOf(dia) + 1) % 7];
    try {
      await admin
        .from("restaurants")
        .update({ opening_hours: { [alvo]: [{ open: "18:00", close: "23:30" }] } })
        .eq("id", dados.restaurantId);

      await page.goto(urlDaMesa(mesa));
      await expect(page.getByTestId("pedidos-fechados")).toHaveText(
        hoje ? "Pedidos pelo celular abrem às 18h" : "Pedidos pelo celular abrem amanhã às 18h",
      );
      await expect(page.getByText(BRAHMA).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Adicionar / })).toHaveCount(0);
      await expect(page.getByText(/Pedidos pelo celular abrem/).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();
    } finally {
      await restaurarRestaurante();
    }
  });

  test("painel do balcão fora do ar: igual a pedidos pausados", async ({ page }, info) => {
    const [mesa] = mesas(info);
    try {
      await painelSemBatimento(admin);
      await page.goto(urlDaMesa(mesa));
      await expect(page.getByTestId("pedidos-fechados")).toHaveText(
        "No momento, peça direto com o atendente.",
      );
      await expect(page.getByRole("button", { name: /^Adicionar / })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();

      // painel vivo há pouco: volta a aceitar
      await admin
        .from("restaurants")
        .update({ panel_last_seen_at: new Date().toISOString() })
        .eq("id", dados.restaurantId);
      await page.reload();
      await expect(page.getByTestId("pedidos-fechados")).toHaveCount(0);
      await expect(adicionar(page, BRAHMA)).toBeVisible();
    } finally {
      await restaurarRestaurante();
    }
  });

  test("pausa depois de montar o pedido: o envio é recusado com a mensagem do balcão e o pedido fica", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await adicionar(page, BRAHMA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    try {
      await admin
        .from("restaurants")
        .update({ ordering_paused_until: new Date(Date.now() + 3600_000).toISOString() })
        .eq("id", dados.restaurantId);
      await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
      await expect(page.locator("main").getByRole("alert")).toHaveText(
        "No momento, peça direto com o atendente.",
      );
      await expect(
        page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
      ).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();
    } finally {
      await restaurarRestaurante();
    }
  });

  test("sem internet na conferência: o aviso aparece sozinho, o pedido fica e some quando volta", async ({
    page,
    context,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await adicionar(page, BRAHMA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    await expect(page.getByTestId("sem-internet")).toHaveCount(0);

    await context.setOffline(true);
    await expect(page.getByTestId("sem-internet")).toHaveText(
      "Sem internet. Confira o Wi-Fi ou os dados do celular.",
    );
    await expect(
      page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
    ).toHaveCount(1);

    // tentar enviar sem internet: a mesma frase, e o pedido continua
    await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
    await expect(
      page.getByText("Sem internet. Confira o Wi-Fi ou os dados do celular.").first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();

    await context.setOffline(false);
    await expect(page.getByTestId("sem-internet")).toHaveCount(0);
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  });

  test("sem internet no cardápio: aviso, e o pedido montado continua guardado", async ({
    page,
    context,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await context.setOffline(true);
    await expect(page.getByTestId("sem-internet")).toBeVisible();
    await adicionar(page, BRAHMA).click(); // adicionar funciona sem internet
    await expect(barraDoPedido(page)).toContainText("1 bebida");
    await context.setOffline(false);
    await expect(page.getByTestId("sem-internet")).toHaveCount(0);
  });

  test("falha ao enviar: mensagem, 'Tentar de novo' e 'Chamar atendente'; a tentativa seguinte cria um pedido só", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await adicionar(page, BRAHMA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");

    await page.route("**/api/pedidos", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              code: "erro_interno",
              message:
                'Não conseguimos enviar. Toque em "Tentar de novo". Se preferir, chame um atendente.',
            }),
          })
        : route.continue(),
    );
    await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
    await expect(page.locator("main").getByRole("alert")).toHaveText(
      'Não conseguimos enviar. Toque em "Tentar de novo". Se preferir, chame um atendente.',
    );
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Chamar atendente" })).toBeVisible();

    await page.unroute("**/api/pedidos");
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const tabela = await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("number", mesa)
      .single();
    const pedidos = await admin.from("orders").select("id").eq("table_id", tabela.data!.id);
    expect(pedidos.data).toHaveLength(1);
  });

  test("página aberta há muito tempo: ao voltar depois de minutos, a tela busca o que mudou", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await instalarControles(page);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await expect(adicionar(page, BRAHMA)).toBeVisible();
    await expect(page.getByTestId("pedidos-fechados")).toHaveCount(0);

    await controle(page, "__esconder");
    try {
      // enquanto o celular estava no bolso, o balcão pausou os pedidos
      await admin
        .from("restaurants")
        .update({ ordering_paused_until: new Date(Date.now() + 3600_000).toISOString() })
        .eq("id", dados.restaurantId);
      await adiantar(page, 6 * 60_000);
      await controle(page, "__mostrar");
      await expect(page.getByTestId("pedidos-fechados")).toHaveText(
        "No momento, peça direto com o atendente.",
      );
      await expect(page.getByRole("button", { name: /^Adicionar / })).toHaveCount(0);
    } finally {
      await restaurarRestaurante();
    }
  });

  test("voltar depois de pouco tempo NÃO recarrega a página", async ({ page }, info) => {
    const [mesa] = mesas(info);
    await instalarControles(page);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await controle(page, "__esconder");
    try {
      await admin
        .from("restaurants")
        .update({ ordering_paused_until: new Date(Date.now() + 3600_000).toISOString() })
        .eq("id", dados.restaurantId);
      await adiantar(page, 60_000);
      await controle(page, "__mostrar");
      await page.waitForTimeout(1500);
      await expect(page.getByTestId("pedidos-fechados")).toHaveCount(0);
    } finally {
      await restaurarRestaurante();
    }
  });
});

// ---------------------------------------------------------------------------------------
// Minha comanda por ficha, reporte granular de item faltando e Pedir de novo
// ---------------------------------------------------------------------------------------
test.describe("Minha comanda por ficha e item faltando", () => {
  test("separa fichas por aparelho, alterna Sua ficha / Toda a mesa, salva apelido e pede de novo", async ({
    page,
    browser,
  }, info) => {
    const [mesa, outraMesa] = mesas(info);
    // Aparelho 1 faz o pedido da Ficha 1 (1× Brahma = R$ 14,00)
    await fazerPedidoPelaTela(page, mesa, BRAHMA);

    // Atalho "Ver minha comanda" abre a folha automaticamente em ?comanda=1
    await page.getByTestId("ver-minha-comanda").click();
    await expect(page).toHaveURL(new RegExp(`/m/${dados.tokens[mesa]}(\\?comanda=1)?$`));
    await esperarHidratar(page, "cardapio");

    const folha1 = page.getByRole("dialog", { name: "Minha comanda" });
    await expect(folha1).toBeVisible();
    await expect(folha1.getByTestId("selo-minha-ficha")).toHaveText("Ficha 1");
    await expect(folha1.getByTestId("comanda-total")).toHaveText(/R\$\s14,00/);

    // Apelido opcional na Ficha 1
    await folha1.getByRole("button", { name: "Colocar nome na ficha" }).click();
    await folha1.locator("#ficha-apelido").fill("Ana");
    await folha1.getByRole("button", { name: "Salvar" }).click();
    await expect(folha1.getByTestId("selo-minha-ficha")).toHaveText("Ficha 1 · Ana");

    // Aparelho 2 na mesma mesa gera Ficha 2 (1× Coca = R$ 7,50)
    const context2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page2 = await context2.newPage();
      const publicId2 = await fazerPedidoPelaTela(page2, mesa, COCA);
      await page2.getByTestId("fazer-outro-pedido").click();
      await esperarHidratar(page2, "cardapio");

      const botaoComanda2 = page2.getByTestId("botao-minha-comanda");
      await expect(botaoComanda2).toContainText(/Minha comanda\s*·\s*R\$\s7,50/);
      await botaoComanda2.click();

      const folha2 = page2.getByRole("dialog", { name: "Minha comanda" });
      await expect(folha2).toBeVisible();
      await expect(folha2.getByTestId("selo-minha-ficha")).toHaveText("Ficha 2");

      // Alternador Sua ficha vs Toda a mesa (soma Ficha 1 + Ficha 2 = R$ 21,50)
      const grupoVisao = folha2.getByRole("group", { name: "Visão da comanda" });
      await expect(grupoVisao).toBeVisible();
      const btnSuaFicha = grupoVisao.getByRole("button", { name: /Sua ficha/ });
      const btnTodaMesa = grupoVisao.getByRole("button", { name: /Toda a mesa/ });
      await expect(btnSuaFicha).toHaveAttribute("aria-pressed", "true");
      await expect(folha2.getByTestId("comanda-total")).toHaveText(/R\$\s7,50/);
      await expect(folha2.getByText(BRAHMA)).toHaveCount(0);

      await btnTodaMesa.click();
      await expect(btnTodaMesa).toHaveAttribute("aria-pressed", "true");
      await expect(folha2.getByTestId("comanda-total")).toHaveText(/R\$\s21,50/);
      await expect(folha2.getByText("Ficha 1 · Ana")).toBeVisible();
      await expect(folha2.getByText("Ficha 2 (você)")).toBeVisible();
      await expect(folha2.getByText(`1× ${BRAHMA}`)).toBeVisible();
      await expect(folha2.getByText(`1× ${COCA}`)).toBeVisible();

      // Outra mesa nunca mistura a comanda desta mesa
      const pageOutra = await context2.newPage();
      await pageOutra.goto(urlDaMesa(outraMesa));
      await esperarHidratar(pageOutra, "cardapio");
      await pageOutra.getByTestId("botao-minha-comanda").click();
      await expect(
        pageOutra
          .getByRole("dialog", { name: "Minha comanda" })
          .getByText("Nenhum pedido nesta visita ainda."),
      ).toBeVisible();
      await pageOutra.close();

      // "Pedir de novo" na Ficha 2 abre a conferência com a bebida já preenchida
      await btnSuaFicha.click();
      await folha2.getByTestId(`pedir-de-novo-${publicId2}`).click();
      await expect(page2).toHaveURL(new RegExp(`${dados.tokens[mesa]}/pedido$`));
      await esperarHidratar(page2, "conferir");
      await expect(
        page2.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
      ).toHaveCount(1);
      await expect(page2.getByText(COCA)).toBeVisible();
    } finally {
      await context2.close();
    }
  });

  test("reporte granular de item faltando atualiza a comanda e grava em missing_item_reports", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await adicionar(page, BRAHMA).click();
    await page.getByRole("button", { name: `Mais um de ${BRAHMA}` }).click();
    await adicionar(page, COCA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
    await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const publicId = page.url().split("/").pop()!;

    await page.getByTestId("ver-minha-comanda").click();
    const folha = page.getByRole("dialog", { name: "Minha comanda" });
    await expect(folha).toBeVisible();

    await folha.getByTestId(`abrir-falta-${publicId}`).click();
    await expect(
      folha.getByText(
        "Este pedido foi enviado há menos de 2 min — as bebidas podem já estar a caminho.",
      ),
    ).toBeVisible();

    // Seleciona apenas a Brahma (2 unidades, deixando 1 faltando)
    const checkBrahma = folha.getByRole("checkbox", { name: new RegExp(`2× ${BRAHMA}`) });
    await checkBrahma.click();
    await expect(checkBrahma).toHaveAttribute("aria-checked", "true");
    await expect(folha.getByText("(de 2)")).toBeVisible();

    await folha.getByRole("radio", { name: "Ainda não chegou" }).click();
    await folha.getByTestId("enviar-falta").click();

    await expect(folha.getByTestId("falta-feedback")).toHaveText(
      "Pronto! Avisamos o balcão sobre o que faltou.",
    );
    await expect(folha.getByText("Balcão avisado · 1× faltando")).toBeVisible();

    const gravados = await admin
      .from("missing_item_reports")
      .select("missing_quantity, reason, status")
      .order("created_at", { ascending: false })
      .limit(1);
    expect(gravados.data).toEqual([{ missing_quantity: 1, reason: "missing", status: "open" }]);
  });
});

// ---------------------------------------------------------------------------------------
// A conferência não pode voltar sozinha ao cardápio (bug do checkpoint 3)
// ---------------------------------------------------------------------------------------
test.describe("conferência estável", () => {
  test("dois pedidos seguidos na mesma sessão: o segundo envia normalmente (a tela não volta travada em 'Enviando...')", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await fazerPedidoPelaTela(page, mesa, BRAHMA);

    await page.getByTestId("fazer-outro-pedido").click();
    await esperarHidratar(page, "cardapio");
    await adicionar(page, COCA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");
    const enviar = page.getByRole("button", { name: "ENVIAR PEDIDO" });
    await expect(enviar).toBeEnabled();
    await enviar.click();
    await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await expect(page.getByText(`1× ${COCA}`)).toBeVisible();

    const tabela = await admin
      .from("tables")
      .select("id")
      .eq("restaurant_id", dados.restaurantId)
      .eq("number", mesa)
      .single();
    const pedidos = await admin.from("orders").select("id").eq("table_id", tabela.data!.id);
    expect(pedidos.data).toHaveLength(2);
  });

  test("tirar a última bebida e a página se atualizar: continua na conferência, com o 'Desfazer'", async ({
    page,
  }, info) => {
    const [mesa] = mesas(info);
    await instalarControles(page);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await adicionar(page, BRAHMA).click();
    await barraDoPedido(page).click();
    await esperarHidratar(page, "conferir");

    await page.getByRole("button", { name: `Remover ${BRAHMA}` }).click();
    await expect(page.getByTestId("pedido-vazio")).toBeVisible();

    // a página volta de uma pausa longa e se atualiza sozinha (router.refresh: catálogo novo)
    const idaAoServidor = page.waitForRequest((r) => r.url().includes("_rsc="));
    await controle(page, "__esconder");
    await adiantar(page, 6 * 60_000);
    await controle(page, "__mostrar");
    await idaAoServidor;
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(new RegExp(`${dados.tokens[mesa]}/pedido$`));
    await expect(page.getByTestId("pedido-vazio")).toBeVisible();
  });

  test("carga lenta (CPU 8x mais devagar): abrir a conferência com pedido guardado nunca volta ao cardápio", async ({
    page,
    context,
  }, info) => {
    const [mesa] = mesas(info);
    await page.goto(urlDaMesa(mesa));
    await esperarHidratar(page, "cardapio");
    await adicionar(page, BRAHMA).click();
    await adicionar(page, COCA).click();

    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 8 });
    for (let vez = 0; vez < 3; vez++) {
      await page.goto(`${urlDaMesa(mesa)}/pedido`);
      await esperarHidratar(page, "conferir");
      await page.waitForTimeout(1200);
      await expect(page).toHaveURL(new RegExp(`${dados.tokens[mesa]}/pedido$`));
      await expect(
        page.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
      ).toHaveCount(2);
    }
  });
});

// ---------------------------------------------------------------------------------------
// Qualidade: tema claro e escuro, largura de 360 px
// ---------------------------------------------------------------------------------------
test.describe("C4, C5 e telas de erro: contraste e capturas", () => {
  for (const tema of ["dark", "light"] as const) {
    test(`tema ${tema}: nenhum texto invisível, sem rolagem horizontal (capturas em e2e/capturas)`, async ({
      page,
      request,
    }, info) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: 360, height: 760 });
      const [mesa] = mesas(info);
      const nome = info.project.name;
      const captura = (arquivo: string) =>
        page.screenshot({ path: `e2e/capturas/${nome}-${tema}-${arquivo}.png` });

      const publicId = await fazerPedidoPelaTela(page, mesa);
      await page.waitForTimeout(700); // fim da marca desenhando
      await captura("c4-1-enviado");
      expect(await textosSemContraste(page), "C4 enviado").toEqual([]);
      await semRolagemHorizontal(page);

      const cancelado = await criarPedido(request, mesa);
      await bar.cancelar(cancelado.publicId, "Bebida acabou");
      await page.goto(urlAcompanhar(mesa, cancelado.publicId));
      await expect(page.getByTestId("faixa-cancelado")).toBeVisible();
      await captura("c4-2-cancelado");
      expect(await textosSemContraste(page), "C4 cancelado").toEqual([]);

      // C5: a folha, com um tipo já chamado
      await page.goto(urlDaMesa(mesa));
      await esperarHidratar(page, "cardapio");
      await page.getByRole("button", { name: "Chamar atendente" }).click();
      const folha = page.getByRole("dialog");
      await folha.locator('[data-chamado="waiter"]').click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByRole("button", { name: "Chamar atendente" }).click();
      await expect(folha).toBeVisible();
      await page.waitForTimeout(500);
      await captura("c5-folha");
      expect(await textosSemContraste(page), "C5 folha").toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Folha "Minha comanda" no cardápio (com ficha do aparelho)
      await page.getByTestId("botao-minha-comanda").click();
      const comanda = page.getByRole("dialog", { name: "Minha comanda" });
      await expect(comanda).toBeVisible();
      await expect(comanda.getByTestId(`pedir-de-novo-${publicId}`)).toBeVisible();
      await page.waitForTimeout(400);
      await captura("c1-minha-comanda");
      expect(await textosSemContraste(page), "C1 minha comanda").toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // erro: pedido não encontrado
      await page.goto(urlAcompanhar(mesa, crypto.randomUUID()));
      await expect(page.getByTestId("pedido-nao-encontrado")).toBeVisible();
      await captura("erro-nao-encontrado");
      expect(await textosSemContraste(page), "não encontrado").toEqual([]);

      // C6: pedidos fechados no cardápio
      try {
        await admin
          .from("restaurants")
          .update({ ordering_paused_until: new Date(Date.now() + 3600_000).toISOString() })
          .eq("id", dados.restaurantId);
        await page.goto(urlDaMesa(mesa));
        await expect(page.getByTestId("pedidos-fechados")).toBeVisible();
        await captura("c6-pausado");
        expect(await textosSemContraste(page), "C6 pausado").toEqual([]);
      } finally {
        await restaurarRestaurante();
      }
    });
  }
});
