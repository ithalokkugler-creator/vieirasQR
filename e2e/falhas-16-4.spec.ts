import { randomUUID } from "node:crypto";
import {
  devices,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { painelVivo } from "../tests/apoio/painel-vivo";
import { balcao, carregarDados, limparPedidos, supabaseLocal, type Dados } from "./ambiente";
import { expect, test, type Vigia } from "./base";
import {
  aviso,
  BALCAO,
  cartao,
  DONO,
  entrar,
  entrarEIniciar,
  instrumentarAudio,
  iniciarTurno,
  osciladores,
} from "./painel-apoio";

/**
 * Testes de falha da seção 16.4 da preparação ("obrigatórios antes do salão"), no navegador de
 * verdade com o app de produção e o Supabase local. Cada teste leva no nome a linha da tabela que
 * prova (veja a tabela "Testes de falha (seção 16.4)" no README: as linhas que já tinham teste em
 * `cliente.spec.ts`, no `painel.spec.ts` ou em `tests/integration` apontam para ele).
 *
 * O painel roda no projeto de computador (1280 x 800). O celular do cliente é um segundo contexto
 * (Pixel 7) aberto dentro do teste: o balcão e o cliente convivem, como no salão.
 *
 * Usa as mesas 9 e 10 (e a 8, desativada de propósito, num teste) e apaga o que cria.
 */

const { url: SUPABASE_URL, admin } = supabaseLocal();
const bar = balcao(admin);
const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";
const MESAS = [8, 9, 10];
const MENSAGEM_FECHADO = "No momento, peça direto com o atendente.";

let dados: Dados;

test.beforeAll(async () => {
  dados = await carregarDados(admin);
});

test.beforeEach(async () => {
  await limpar();
  await painelVivo(admin);
});

test.afterAll(async () => {
  await limpar();
  await painelVivo(admin);
});

async function limpar() {
  await limparPedidos(admin, dados.restaurantId, MESAS);
  await admin.from("orders").delete().eq("restaurant_id", dados.restaurantId).eq("source", "test");
  const mesas = await admin
    .from("tables")
    .select("id")
    .eq("restaurant_id", dados.restaurantId)
    .in("number", MESAS);
  const ids = (mesas.data ?? []).map((m) => m.id);
  await admin.from("session_tabs").delete().in("table_id", ids);
  await admin.from("table_sessions").delete().in("table_id", ids);
  await admin.from("tables").update({ ordering_blocked: false, active: true }).in("id", ids);
  await admin
    .from("restaurants")
    .update({ ordering_paused_until: null })
    .eq("id", dados.restaurantId);
  await admin
    .from("products")
    .update({ is_available: true })
    .eq("restaurant_id", dados.restaurantId);
}

// ---------------------------------------------------------------------------------------
// Ajudantes
// ---------------------------------------------------------------------------------------
/** O celular do cliente: um contexto à parte (Pixel 7), no mesmo site. */
async function celular(browser: Browser, baseURL: string | undefined, vigia: Vigia) {
  const { defaultBrowserType: _tipo, ...pixel } = devices["Pixel 7"];
  void _tipo;
  const context = await browser.newContext({
    ...pixel,
    baseURL,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });
  vigia.observar(context);
  return { context, page: await context.newPage() };
}

async function esperarHidratar(page: Page, tela: "cardapio" | "conferir") {
  await page.locator(`[data-tela="${tela}"][data-hidratado="true"]`).waitFor({ state: "attached" });
}

const urlDaMesa = (numero: number) => `/m/${dados.tokens[numero]}`;
const adicionar = (page: Page, bebida: string) =>
  page.getByRole("button", { name: `Adicionar ${bebida}`, exact: true }).first();
const barraDoPedido = (page: Page) => page.getByRole("link", { name: /Ver meu pedido/ });
const botaoEnviar = (page: Page) =>
  page.getByRole("button", { name: /ENVIAR PEDIDO|Tentar de novo/ });

/** Abre o cardápio da mesa, escolhe uma bebida e chega à conferência (C3). */
async function ateAConferencia(page: Page, mesa: number, bebida = BRAHMA) {
  await page.goto(urlDaMesa(mesa));
  await esperarHidratar(page, "cardapio");
  await adicionar(page, bebida).click();
  await barraDoPedido(page).click();
  await esperarHidratar(page, "conferir");
}

/** Um pedido do "celular", direto pela rota que o site oferece (POST /api/pedidos). */
async function pedidoPeloSite(
  request: APIRequestContext,
  mesa: number,
  itens: [string, number][] = [[BRAHMA, 1]],
): Promise<string> {
  const resposta = await request.post("/api/pedidos", {
    data: {
      token: dados.tokens[mesa],
      client_id: randomUUID(),
      idempotency_key: randomUUID(),
      items: itens.map(([nome, quantity]) => ({ product_id: dados.produtos[nome], quantity })),
      note: null,
    },
  });
  expect(resposta.status(), await resposta.text()).toBe(201);
  return ((await resposta.json()) as { public_id: string }).public_id;
}

async function tentarPedido(request: APIRequestContext, mesa: number) {
  return request.post("/api/pedidos", {
    data: {
      token: dados.tokens[mesa],
      client_id: randomUUID(),
      idempotency_key: randomUUID(),
      items: [{ product_id: dados.produtos[BRAHMA], quantity: 1 }],
      note: null,
    },
  });
}

async function pedidosDaMesa(mesa: number) {
  const m = await admin
    .from("tables")
    .select("id")
    .eq("restaurant_id", dados.restaurantId)
    .eq("number", mesa)
    .single();
  const r = await admin
    .from("orders")
    .select("public_id, status, total_cents, delivered_at, handled_by")
    .eq("table_id", m.data!.id);
  return r.data ?? [];
}

const idadeDoBatimentoMs = async () => {
  const r = await admin
    .from("restaurants")
    .select("panel_last_seen_at")
    .eq("id", dados.restaurantId)
    .single();
  return r.data!.panel_last_seen_at
    ? Date.now() - Date.parse(r.data!.panel_last_seen_at)
    : Infinity;
};

/** Faz o último batimento do painel parecer de `ms` atrás (a regra de 2 min continua ligada). */
async function envelhecerBatimento(ms: number) {
  const { error } = await admin
    .from("restaurants")
    .update({ panel_last_seen_at: new Date(Date.now() - ms).toISOString() })
    .eq("id", dados.restaurantId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------------------
// Linha 1 e 2: o celular do cliente (toque duplo, modo avião)
// ---------------------------------------------------------------------------------------
test.describe("16.4, linhas 1 e 2: o envio do cliente", () => {
  test("modo avião e religar, com a resposta do servidor perdida no meio: um pedido só (e toque duplo no 'Tentar de novo')", async ({
    browser,
    baseURL,
    vigia,
  }) => {
    const { context, page } = await celular(browser, baseURL, vigia);
    try {
      await ateAConferencia(page, 10);

      // 1) modo avião: o envio nem sai do aparelho
      await context.setOffline(true);
      await page.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
      await expect(
        page.getByText("Sem internet. Confira o Wi-Fi ou os dados do celular."),
      ).toBeVisible();
      expect(await pedidosDaMesa(10)).toHaveLength(0);

      // 2) a internet volta, mas a resposta se perde no caminho: o servidor GRAVA o pedido e o
      // celular nunca fica sabendo (o caso que cria pedido em dobro se a chave de envio mudar)
      await context.setOffline(false);
      let perdidas = 0;
      await page.route("**/api/pedidos", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        await route.fetch(); // o servidor recebe e grava
        perdidas++;
        await route.abort("connectionreset"); // o celular não recebe a resposta
      });
      await page.getByRole("button", { name: "Tentar de novo" }).click();
      await expect.poll(() => perdidas).toBe(1);
      await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
      const gravados = await pedidosDaMesa(10);
      expect(gravados).toHaveLength(1);

      // 3) a conexão firma: "Tentar de novo" (com toque duplo) usa a MESMA chave e não cria outro
      await page.unroute("**/api/pedidos");
      await page.getByRole("button", { name: "Tentar de novo" }).dblclick();
      await expect(page).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
      const depois = await pedidosDaMesa(10);
      expect(depois).toHaveLength(1);
      expect(page.url()).toContain(gravados[0].public_id);
    } finally {
      await context.close();
    }
  });
});

// ---------------------------------------------------------------------------------------
// Linha 3: o Wi-Fi do balcão cai por 1 minuto com pedidos chegando
// ---------------------------------------------------------------------------------------
test.describe("16.4, linha 3: Wi-Fi do balcão", () => {
  test("cai por 1 min com pedidos chegando e volta: todos aparecem, sem repetição", async ({
    page,
    context,
    request,
    vigia,
  }) => {
    test.setTimeout(150_000);
    // sem internet, cada leitura e cada batimento do painel falha e é registrado no console (de propósito)
    vigia.permitir(
      /\[balcao\] (get_panel_snapshot|record_panel_heartbeat): erro do banco \(\): TypeError: Failed to fetch/,
    );
    await instrumentarAudio(context);
    await entrarEIniciar(page);

    const ids: string[] = [];
    ids.push(await pedidoPeloSite(request, 9)); // antes da queda
    await expect(cartao(page, ids[0])).toBeVisible({ timeout: 2_000 });

    await context.setOffline(true);
    const inicio = Date.now();
    await expect(page.getByTestId("faixa-sem-conexao")).toBeVisible();
    // chegam três pedidos durante o minuto sem internet (o cardápio do cliente segue aceitando: o
    // último batimento tem menos de 2 min)
    for (const [segundo, mesa] of [
      [5, 9],
      [25, 10],
      [50, 10],
    ] as const) {
      await page.waitForTimeout(Math.max(0, inicio + segundo * 1000 - Date.now()));
      ids.push(await pedidoPeloSite(request, mesa));
    }
    await page.waitForTimeout(Math.max(0, inicio + 60_000 - Date.now()));
    for (const id of ids.slice(1)) await expect(cartao(page, id)).toHaveCount(0); // nada chegou ainda

    await context.setOffline(false);
    ids.push(await pedidoPeloSite(request, 9)); // e mais um assim que a internet volta
    await expect(page.getByTestId("faixa-reconectado")).toHaveText(
      "Reconectado. Pedidos atualizados.",
      { timeout: 30_000 },
    );

    // todos os cinco aparecem, cada um UMA vez, e o contador de novos bate
    for (const id of ids) await expect(cartao(page, id)).toHaveCount(1);
    await expect(page.getByTestId("grupo-novos")).toContainText(`NOVOS (${ids.length})`);
    await page.waitForTimeout(3_000); // se algum aviso atrasado repetisse um cartão, apareceria agora
    await expect(page.locator('[data-testid="pedido"]')).toHaveCount(ids.length);
    for (const id of ids) await expect(cartao(page, id)).toHaveCount(1);
    expect(await pedidosDaMesa(9)).toHaveLength(3);
    expect(await pedidosDaMesa(10)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------
// Linha 4: a aba do painel em segundo plano
// ---------------------------------------------------------------------------------------
/**
 * O Chromium sem janela não estrangula aba escondida, então a aba é "escondida" por emulação:
 * `document.visibilityState` e `document.hidden` passam a dizer "hidden" (com o evento
 * `visibilitychange`) e os temporizadores DA PÁGINA ficam como os do Chrome em segundo plano
 * (`setTimeout` alinhado a 1 s; `setInterval` a cada 60 s, o "intensive wake up throttling" depois de
 * 5 min escondida). Os temporizadores do Web Worker (batimento, rebusca, saúde) não são tocados, como
 * no navegador de verdade. Por isso o teste só passa se o painel realmente usar o Worker.
 */
async function emularAbaEscondida(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & Window;
    const original = {
      setTimeout: w.setTimeout.bind(w),
      setInterval: w.setInterval.bind(w),
    };
    const aba = { escondida: false };
    let estado: "visible" | "hidden" = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => estado === "hidden",
    });
    w.__mudarVisibilidade = (novo: "visible" | "hidden") => {
      estado = novo;
      aba.escondida = novo === "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    };
    w.setTimeout = ((fn: TimerHandler, ms = 0, ...args: unknown[]) => {
      if (!aba.escondida) return original.setTimeout(fn, ms, ...args);
      const alvo = Math.ceil((performance.now() + Number(ms)) / 1000) * 1000;
      return original.setTimeout(fn, alvo - performance.now(), ...args);
    }) as typeof setTimeout;
    w.setInterval = ((fn: () => void, ms = 0, ...args: unknown[]) => {
      let proximo = performance.now() + Number(ms);
      return original.setInterval(() => {
        const agora = performance.now();
        if (agora < proximo) return;
        proximo = agora + (aba.escondida ? Math.max(Number(ms), 60_000) : Number(ms));
        (fn as (...a: unknown[]) => void)(...args);
      }, 50);
    }) as typeof setInterval;
  });
}

const mudarVisibilidade = (page: Page, estado: "visible" | "hidden") =>
  page.evaluate(
    (e) => (window as unknown as { __mudarVisibilidade(e: string): void }).__mudarVisibilidade(e),
    estado,
  );

test.describe("16.4, linha 4: aba do painel em segundo plano", () => {
  test("aba escondida e estrangulada: batimento, rebusca e som seguem; o pedido seguinte chega com som (mesmo sem aviso em tempo real)", async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(150_000);
    await instrumentarAudio(context);
    await emularAbaEscondida(context);

    // O canal em tempo real fica "surdo" quando mandarmos: os avisos (broadcast) do servidor não
    // chegam ao painel, só as respostas. Assim o 2º pedido só pode chegar pela rebusca de 20 s.
    let surdo = false;
    let avisosDescartados = 0;
    await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      const servidor = ws.connectToServer();
      ws.onMessage((m) => servidor.send(m));
      servidor.onMessage((m) => {
        // os avisos do canal (broadcast) chegam em quadros BINÁRIOS (vsn 2.0.0); as respostas, em texto
        if (surdo && typeof m !== "string") {
          avisosDescartados++;
          return;
        }
        ws.send(m);
      });
    });

    await entrarEIniciar(page);
    const base = await osciladores(page);

    // a aba vai para o segundo plano
    await mudarVisibilidade(page, "hidden");
    expect(await page.evaluate(() => document.visibilityState)).toBe("hidden");
    // controle: os temporizadores da PÁGINA estão mesmo estrangulados (1 disparo no máximo em 10 s)
    await page.evaluate(() => {
      const w = window as unknown as { __sonda: number };
      w.__sonda = 0;
      setInterval(() => w.__sonda++, 1_000);
    });

    // o último batimento "parece" velho (100 s, ainda dentro dos 2 min): um batimento NOVO só pode vir
    // do painel escondido, pelo Worker (a cada 30 s)
    await envelhecerBatimento(100_000);
    const antes = Date.now();

    // 1º pedido, com o canal em tempo real vivo: chega com som, estando escondida
    const primeiro = await pedidoPeloSite(request, 9);
    await expect(cartao(page, primeiro)).toBeVisible({ timeout: 3_000 });
    await expect.poll(() => osciladores(page)).toBe(base + 2);
    await cartao(page, primeiro).click(); // abrir marca como visto: para o toque repetido
    await expect
      .poll(
        async () =>
          (await admin.from("orders").select("seen_at").eq("public_id", primeiro).single()).data!
            .seen_at,
      )
      .not.toBeNull();
    const aposVisto = await osciladores(page);

    // o batimento volta por conta própria (em até 30 s) mesmo com os temporizadores da página parados
    await expect.poll(idadeDoBatimentoMs, { timeout: 35_000 }).toBeLessThan(15_000);
    console.log(`[falhas] batimento do painel escondido voltou em ${Date.now() - antes} ms`);
    expect(
      await page.evaluate(() => (window as unknown as { __sonda: number }).__sonda),
    ).toBeLessThanOrEqual(1);

    // 2º pedido, agora sem nenhum aviso em tempo real: só a rebusca periódica (20 s, no Worker) o traz
    surdo = true;
    const segundo = await pedidoPeloSite(request, 10);
    const t2 = Date.now();
    await expect(cartao(page, segundo)).toBeVisible({ timeout: 30_000 });
    console.log(
      `[falhas] pedido sem aviso em tempo real apareceu em ${Date.now() - t2} ms (escondida)`,
    );
    expect(avisosDescartados).toBeGreaterThanOrEqual(1); // o canal estava mesmo surdo
    await expect.poll(() => osciladores(page)).toBeGreaterThanOrEqual(aposVisto + 2);

    // a aba volta a ficar visível: rebusca e batimento na hora (o batimento "velho" é renovado já)
    await envelhecerBatimento(100_000);
    await mudarVisibilidade(page, "visible");
    await expect.poll(idadeDoBatimentoMs, { timeout: 5_000 }).toBeLessThan(5_000);
  });

  test("aba congelada (nada roda na página por 30 s, depois de 30 min o batimento já venceu): o cardápio fecha e, ao voltar, o pedido que chegou aparece com som e o cardápio reabre", async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(120_000);
    await instrumentarAudio(context);
    await entrarEIniciar(page);
    const base = await osciladores(page);

    // O thread principal da página para de vez (o navegador "congelou" a aba): nenhum JavaScript da
    // página roda, nem o recebimento do aviso nem os envios; só o Worker continua a contar e
    // enfileira os tiques. É o pior caso do "economizador de memória": o teste de falha que o
    // Wake Lock existe para evitar.
    const cdp = await context.newCDPSession(page);
    await cdp.send("Debugger.enable");
    await cdp.send("Debugger.pause");
    const parou = await Promise.race([
      page.evaluate(() => "rodando"),
      new Promise((resolver) => setTimeout(() => resolver("parada"), 8_000)),
    ]);
    expect(parou, "a página deveria estar parada").toBe("parada");

    try {
      const id = await pedidoPeloSite(request, 9); // chega com a aba congelada
      // 30 min de silêncio: o último batimento é de 3 min atrás (o limite é 2 min)
      await envelhecerBatimento(3 * 60_000);
      const recusado = await tentarPedido(request, 10);
      expect(recusado.status()).toBe(409);
      expect(((await recusado.json()) as { reason: string }).reason).toBe("painel_offline");
      await new Promise((resolver) => setTimeout(resolver, 20_000));
      expect(await idadeDoBatimentoMs()).toBeGreaterThan(170_000); // nada foi gravado: a aba está parada

      // a aba descongela
      await cdp.send("Debugger.resume");
      await cdp.send("Debugger.disable");
      await expect.poll(idadeDoBatimentoMs, { timeout: 8_000 }).toBeLessThan(5_000); // batimento na hora
      await expect(cartao(page, id)).toBeVisible({ timeout: 5_000 }); // o pedido que chegou
      await expect.poll(() => osciladores(page)).toBe(base + 2); // com som (um alerta só, sem rajada)
      await page.waitForTimeout(1_500);
      expect(await osciladores(page)).toBe(base + 2);
      await expect(page.locator('[data-testid="pedido"]')).toHaveCount(1);
      expect((await tentarPedido(request, 10)).status()).toBe(201); // e o cardápio reabriu
    } finally {
      await cdp.send("Debugger.resume").catch(() => {});
    }
  });
});

// ---------------------------------------------------------------------------------------
// Linha 5: o painel fechado por 3 minutos
// ---------------------------------------------------------------------------------------
test.describe("16.4, linha 5: painel fechado", () => {
  test("fechar o painel por 3 min: o cardápio para de aceitar e avisa o cliente; reabrir e iniciar o turno volta a aceitar", async ({
    page,
    browser,
    baseURL,
    vigia,
  }) => {
    await entrarEIniciar(page);
    const celularDoCliente = await celular(browser, baseURL, vigia);
    const cliente = celularDoCliente.page;
    try {
      // com o painel vivo, o cardápio aceita (o celular já está na conferência com uma bebida)
      await ateAConferencia(cliente, 10);
      await expect(botaoEnviar(cliente)).toBeEnabled();

      // fecha a aba do painel DE VERDADE: o batimento para na hora
      await page.close();
      await new Promise((resolver) => setTimeout(resolver, 1_500));
      // e passam 3 min (o relógio é o do banco: o último batimento fica 3 min no passado)
      await envelhecerBatimento(3 * 60_000);
      await new Promise((resolver) => setTimeout(resolver, 3_000));
      expect(await idadeDoBatimentoMs(), "o painel fechado não pode bater").toBeGreaterThan(
        170_000,
      );

      // o envio é recusado, com a frase para o cliente, e o pedido fica no celular
      await botaoEnviar(cliente).click();
      await expect(cliente.locator("main").getByRole("alert")).toHaveText(MENSAGEM_FECHADO);
      expect(await pedidosDaMesa(10)).toHaveLength(0);
      await expect(
        cliente.getByRole("list", { name: "Bebidas do seu pedido" }).getByRole("listitem"),
      ).toHaveCount(1);
      // o cardápio avisa de cara e não oferece mais "Adicionar"
      await cliente.goto(urlDaMesa(10));
      await expect(cliente.getByTestId("pedidos-fechados")).toHaveText(MENSAGEM_FECHADO);
      await expect(cliente.getByRole("button", { name: /^Adicionar / })).toHaveCount(0);
      await expect(cliente.getByRole("button", { name: "Chamar atendente" })).toBeVisible();

      // o balcão reabre o painel (a sessão continua) e inicia o turno: o primeiro batimento sai na hora
      const reaberto = await page.context().newPage();
      await reaberto.goto("/balcao");
      await expect(reaberto.getByTestId("iniciar-turno")).toBeVisible();
      expect(await idadeDoBatimentoMs(), "antes de iniciar o turno ainda não bate").toBeGreaterThan(
        170_000,
      );
      await iniciarTurno(reaberto);
      await expect.poll(idadeDoBatimentoMs, { timeout: 5_000 }).toBeLessThan(5_000);

      // o cardápio volta a aceitar: o celular manda o pedido guardado e ele aparece no painel
      await cliente.reload();
      await esperarHidratar(cliente, "cardapio");
      await expect(cliente.getByTestId("pedidos-fechados")).toHaveCount(0);
      await expect(barraDoPedido(cliente)).toBeVisible(); // o pedido guardado continua lá
      await expect(
        cliente
          .getByRole("button", { name: `Adicionar uma unidade de ${BRAHMA}`, exact: true })
          .first(),
      ).toBeVisible(); // e o cardápio voltou a oferecer "Adicionar"
      await barraDoPedido(cliente).click();
      await esperarHidratar(cliente, "conferir");
      await botaoEnviar(cliente).click();
      await expect(cliente).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 20_000 });
      const gravados = await pedidosDaMesa(10);
      expect(gravados).toHaveLength(1);
      await expect(cartao(reaberto, gravados[0].public_id)).toBeVisible({ timeout: 3_000 });
    } finally {
      await celularDoCliente.context.close();
    }
  });
});

// ---------------------------------------------------------------------------------------
// Linha 7: mudar o preço (e o nome) de uma bebida com pedidos antigos
// ---------------------------------------------------------------------------------------
test.describe("16.4, linha 7: preço e nome da bebida mudam", () => {
  test("os pedidos antigos guardam o nome e o preço do momento, no banco, no painel e no acompanhamento", async ({
    request,
  }) => {
    const brahma = dados.produtos[BRAHMA];
    // um pedido ainda aberto e outro já entregue (histórico)
    const aberto = await pedidoPeloSite(request, 9, [
      [BRAHMA, 2],
      [COCA, 1],
    ]);
    const entregue = await pedidoPeloSite(request, 10, [[BRAHMA, 1]]);
    await bar.entregar(entregue);
    const totalAberto = 2 * 1400 + 750;

    const original = await admin
      .from("products")
      .select("name, price_cents")
      .eq("id", brahma)
      .single();
    expect(original.data).toEqual({ name: BRAHMA, price_cents: 1400 });
    try {
      // o preço sobe e a bebida muda de nome (de R$ 14,00 para R$ 19,00)
      const mudanca = await admin
        .from("products")
        .update({ name: "Brahma Duplo Malte 600 ml", price_cents: 1900 })
        .eq("id", brahma);
      expect(mudanca.error).toBeNull();

      // 1) o banco: itens e total do pedido antigo não mudaram
      const itens = await admin
        .from("order_items")
        .select("product_name, unit_price_cents, quantity, orders!inner(public_id, total_cents)")
        .in("orders.public_id", [aberto, entregue]);
      expect(itens.error).toBeNull();
      const dosAbertos = itens
        .data!.filter((i) => i.orders.public_id === aberto)
        .map(({ product_name, unit_price_cents, quantity }) => ({
          product_name,
          unit_price_cents,
          quantity,
        }))
        .sort((a, b) => a.product_name.localeCompare(b.product_name));
      expect(dosAbertos).toEqual([
        { product_name: BRAHMA, unit_price_cents: 1400, quantity: 2 },
        { product_name: COCA, unit_price_cents: 750, quantity: 1 },
      ]);
      expect(itens.data!.find((i) => i.orders.public_id === entregue)).toMatchObject({
        product_name: BRAHMA,
        unit_price_cents: 1400,
      });
      expect(itens.data!.every((i) => i.orders.total_cents > 0)).toBe(true);
      const total = await admin
        .from("orders")
        .select("total_cents")
        .eq("public_id", aberto)
        .single();
      expect(total.data!.total_cents).toBe(totalAberto);

      // 2) o acompanhamento do cliente (o que ele vê): nome e total de antes
      const status = await request.get(`/api/pedidos/${aberto}`);
      const corpo = (await status.json()) as {
        total_cents: number;
        items: { name: string; quantity: number }[];
      };
      expect(corpo.total_cents).toBe(totalAberto);
      expect(corpo.items.map((i) => i.name).sort()).toEqual([BRAHMA, COCA].sort());

      // 3) o painel (retrato com a sessão do funcionário): pedido aberto e histórico, com o preço de antes
      const funcionario = createClient(
        SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        { auth: { persistSession: false } },
      );
      const login = await funcionario.auth.signInWithPassword(BALCAO);
      expect(login.error).toBeNull();
      const retrato = await funcionario.rpc("get_panel_snapshot");
      const snap = retrato.data as {
        orders: {
          public_id: string;
          total_cents: number;
          items: { name: string; unit_price_cents: number }[];
        }[];
        history: { public_id: string; total_cents: number; items: { name: string }[] }[];
      };
      const noPainel = snap.orders.find((o) => o.public_id === aberto)!;
      expect(noPainel.total_cents).toBe(totalAberto);
      expect(noPainel.items.map((i) => [i.name, i.unit_price_cents]).sort()).toEqual(
        [
          [BRAHMA, 1400],
          [COCA, 750],
        ].sort(),
      );
      const noHistorico = snap.history.find((h) => h.public_id === entregue)!;
      expect(noHistorico.items.map((i) => i.name)).toEqual([BRAHMA]);
      expect(noHistorico.total_cents).toBe(1400);
      await funcionario.auth.signOut();

      // 4) já um pedido NOVO leva o preço e o nome de agora (a mudança valeu)
      dados.produtos["Brahma Duplo Malte 600 ml"] = brahma; // o nome novo da mesma bebida
      const novo = await pedidoPeloSite(request, 9, [["Brahma Duplo Malte 600 ml", 1]]);
      const itemNovo = await admin
        .from("order_items")
        .select("product_name, unit_price_cents, orders!inner(public_id)")
        .eq("orders.public_id", novo)
        .single();
      expect(itemNovo.data).toMatchObject({
        product_name: "Brahma Duplo Malte 600 ml",
        unit_price_cents: 1900,
      });
    } finally {
      delete dados.produtos["Brahma Duplo Malte 600 ml"];
      await admin.from("products").update({ name: BRAHMA, price_cents: 1400 }).eq("id", brahma);
    }
  });
});

// ---------------------------------------------------------------------------------------
// Linha 8: dois painéis, "Entregue" no mesmo pedido
// ---------------------------------------------------------------------------------------
test.describe("16.4, linha 8: dois painéis entregam o mesmo pedido", () => {
  /** Dois painéis (duas abas do mesmo funcionário), o pedido já em preparo e aberto nos dois. */
  async function doisPaineis(context: BrowserContext, request: APIRequestContext, a: Page) {
    await entrarEIniciar(a);
    const b = await context.newPage();
    await b.goto("/balcao");
    await iniciarTurno(b);

    const id = await pedidoPeloSite(request, 9);
    await expect(cartao(a, id)).toBeVisible();
    await expect(cartao(b, id)).toBeVisible();
    await cartao(a, id).click();
    await a.getByTestId("avancar").click(); // começar preparo
    await expect(cartao(a, id)).toHaveAttribute("data-status", "preparing");
    await expect(cartao(b, id)).toHaveAttribute("data-status", "preparing", { timeout: 3_000 });
    await cartao(b, id).click();
    await expect(a.getByTestId("avancar")).toHaveText("Marcar como entregue");
    await expect(b.getByTestId("avancar")).toHaveText("Marcar como entregue");
    return { b, id };
  }

  const FRASE_ENTREGUE = /^(Pedido entregue\.|Outro painel já atualizou este pedido\.)$/;

  async function umEfeitoSo(a: Page, b: Page, id: string) {
    await expect
      .poll(
        async () =>
          (await admin.from("orders").select("status").eq("public_id", id).single()).data!.status,
      )
      .toBe("delivered");
    const gravado = await admin
      .from("orders")
      .select("status, delivered_at, handled_by")
      .eq("public_id", id)
      .single();
    expect(gravado.data!.status).toBe("delivered");
    expect(gravado.data!.delivered_at).not.toBeNull();
    // nenhum dos dois painéis mostrou erro, e os dois terminam iguais: pedido fora da fila e 1 entregue
    for (const painel of [a, b]) {
      await expect(aviso(painel).locator("span").first()).toHaveText(FRASE_ENTREGUE);
      await expect(aviso(painel)).not.toHaveAttribute("data-tipo", "erro");
      await expect(cartao(painel, id)).toHaveCount(0);
      await expect(painel.getByTestId("resumo-entregues")).toHaveText("1");
    }
    return gravado.data!;
  }

  test("os dois clicam ao mesmo tempo: um efeito só, sem erro na tela", async ({
    page,
    context,
    request,
  }) => {
    const { b, id } = await doisPaineis(context, request, page);
    await Promise.all([page.getByTestId("avancar").click(), b.getByTestId("avancar").click()]);
    await umEfeitoSo(page, b, id);
    expect(await pedidosDaMesa(9)).toHaveLength(1);
  });

  test("o segundo painel está desatualizado (ainda mostra 'preparo') e clica depois: 'Outro painel já atualizou', sem erro e sem segundo efeito", async ({
    page,
    context,
    request,
  }) => {
    const { b, id } = await doisPaineis(context, request, page);

    // o painel B fica desatualizado: a leitura do retrato dele fica presa até a liberarmos
    let liberar!: () => void;
    const portao = new Promise<void>((resolver) => (liberar = resolver));
    await b.route("**/rest/v1/rpc/get_panel_snapshot*", async (route) => {
      await portao;
      await route.continue().catch(() => {});
    });

    await page.getByTestId("avancar").click();
    await expect(aviso(page).locator("span").first()).toHaveText("Pedido entregue.");
    await expect(page.getByTestId("aviso-acao-botao")).toHaveText("Desfazer");
    const primeiro = await admin
      .from("orders")
      .select("delivered_at, handled_by")
      .eq("public_id", id)
      .single();
    expect(primeiro.data!.delivered_at).not.toBeNull();

    // B ainda mostra o pedido em preparo, com o botão de entregar, e clica
    await expect(cartao(b, id)).toBeVisible();
    await expect(b.getByTestId("avancar")).toHaveText("Marcar como entregue");
    await b.getByTestId("avancar").click();
    await expect(aviso(b)).toHaveText("Outro painel já atualizou este pedido.");
    await expect(aviso(b)).toHaveAttribute("data-tipo", "ok"); // não é erro
    liberar();

    // nada mudou no banco com o segundo clique, e B acaba igual ao A
    const depois = await admin
      .from("orders")
      .select("status, delivered_at, handled_by")
      .eq("public_id", id)
      .single();
    expect(depois.data).toEqual({ status: "delivered", ...primeiro.data });
    await expect(cartao(b, id)).toHaveCount(0);
    await expect(b.getByTestId("resumo-entregues")).toHaveText("1");
    await expect(page.getByTestId("resumo-entregues")).toHaveText("1");
  });
});

// ---------------------------------------------------------------------------------------
// Linha 9: QR de uma mesa desativada
// ---------------------------------------------------------------------------------------
test.describe("16.4, linha 9: QR de mesa desativada", () => {
  test("mostra 'Não reconhecemos este código', sem cardápio, e o envio é recusado; reativada, volta ao normal", async ({
    browser,
    baseURL,
    vigia,
    request,
  }) => {
    const { context, page } = await celular(browser, baseURL, vigia);
    try {
      await admin
        .from("tables")
        .update({ active: false })
        .eq("restaurant_id", dados.restaurantId)
        .eq("number", 8);

      await page.goto(urlDaMesa(8));
      await expect(
        page.getByText("Não reconhecemos este código. Chame um atendente, por favor."),
      ).toBeVisible();
      await expect(page.getByText(BRAHMA)).toHaveCount(0); // nada do cardápio
      await expect(page.getByRole("button", { name: /^Adicionar / })).toHaveCount(0);
      await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
        "content",
        /noindex/,
      );

      // mandar o pedido "na mão" também falha: 404 e nada gravado
      const recusado = await tentarPedido(request, 8);
      expect(recusado.status()).toBe(404);
      const corpo = (await recusado.json()) as { code: string; reason: string };
      expect(corpo).toMatchObject({ code: "mesa_invalida", reason: "inativa" });
      expect(await pedidosDaMesa(8)).toHaveLength(0);

      // reativada, a mesa volta a funcionar com o mesmo QR
      await admin
        .from("tables")
        .update({ active: true })
        .eq("restaurant_id", dados.restaurantId)
        .eq("number", 8);
      await page.goto(urlDaMesa(8));
      await esperarHidratar(page, "cardapio");
      await expect(adicionar(page, BRAHMA)).toBeVisible();
    } finally {
      await context.close();
    }
  });
});

// ---------------------------------------------------------------------------------------
// Linha 10: funcionário em /dono
// ---------------------------------------------------------------------------------------
test.describe("16.4, linha 10: funcionário em /dono", () => {
  test("Acesso negado (403) para o funcionário; o dono entra; quem não entrou vai para o login", async ({
    page,
    browser,
    baseURL,
    vigia,
  }) => {
    // a resposta 403 da própria página é o resultado esperado; o Chrome a registra no console
    vigia.permitir(/Failed to load resource: the server responded with a status of 403/);
    // sem login: vai para /entrar
    await page.goto("/dono");
    await expect(page).toHaveURL(/\/entrar\?next=%2Fdono/);

    // funcionário: 403 "Acesso negado", sem nada da área do dono
    await entrar(page);
    for (const caminho of ["/dono", "/dono/qualquer-coisa"]) {
      const resposta = await page.goto(caminho);
      expect(resposta!.status(), caminho).toBe(403);
      await expect(page.getByRole("heading", { name: "Acesso negado" })).toBeVisible();
      expect(page.url()).toContain(caminho);
      await expect(page.getByTestId("estado-conexao")).toHaveCount(0);
    }
    // o balcão dele segue funcionando
    await page.goto("/balcao");
    await expect(page.getByTestId("iniciar-turno")).toBeVisible();

    // o dono (outra sessão) entra em /dono
    const context = await browser.newContext({ baseURL, locale: "pt-BR" });
    try {
      const paginaDoDono = await context.newPage();
      await paginaDoDono.goto("/entrar?next=/dono");
      await paginaDoDono.getByLabel("E-mail").fill(DONO.email);
      await paginaDoDono.getByLabel("Senha").fill(DONO.password);
      await paginaDoDono.getByRole("button", { name: "Entrar" }).click();
      await paginaDoDono.waitForURL("**/dono");
      await expect(paginaDoDono.getByRole("heading", { name: "Acesso negado" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
