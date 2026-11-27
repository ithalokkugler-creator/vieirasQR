import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { type Page } from "@playwright/test";
import { expect, test } from "./base";
import {
  assumirBalcaoComoDono,
  aviso,
  cartao,
  conectado,
  DONO,
  entrar,
  entrarEIniciar,
  instrumentarAudio,
  iniciarTurno,
  osciladores,
} from "./painel-apoio";
import { painelSemBatimento, painelVivo } from "../tests/apoio/painel-vivo";
import { semRolagemHorizontal, textosSemContraste } from "./apoio";
import { balcao, carregarDados, limparPedidos, supabaseLocal, type Dados } from "./ambiente";

/**
 * Painel do balcão, checkpoint 3 (telas S0 a S3), no navegador de verdade (Chromium, 1280 x 800, e
 * 1024 x 768 e 1920 x 1080 onde a tela muda) com o app de produção e o Supabase local: login da equipe,
 * S0 "Iniciar turno" com "Ouviu o som?", a fila com som (osciladores contados), abrir, avançar, entregar,
 * recusar com cada motivo (o cliente vê), chamados, pausa, esgotado (updateTag), histórico com desfazer,
 * mesas (lançar pedido, fechar com confirmação, bloquear), tema escuro, teclado, a queda de internet e
 * a falha de leitura. Os pedidos chegam do "celular" pelo POST /api/pedidos, como no salão.
 *
 * Usa as mesas 9 e 10 e os pedidos de teste (Mesa 0); apaga o que cria. As capturas de tela ficam em
 * e2e/capturas/ (fora do git).
 */

const { admin } = supabaseLocal();
const bar = balcao(admin);
const BRAHMA = "Brahma 600 ml";
const COCA = "Coca-Cola lata 350 ml";
const MESAS = [9, 10];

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
  await admin.from("tables").update({ ordering_blocked: false }).in("id", ids);
  await admin
    .from("restaurants")
    .update({
      ordering_paused_until: null,
      staff_can_manage_menu: false,
      staff_menu_access_until: null,
      staff_can_manage_tables_qr: false,
      staff_tables_qr_access_until: null,
    })
    .eq("id", dados.restaurantId);
  await admin
    .from("products")
    .update({ is_available: true })
    .in("id", [dados.produtos[COCA], dados.produtos[BRAHMA]]);
}

// ---------------------------------------------------------------------------------------
// Ajudantes
// ---------------------------------------------------------------------------------------
/** Erros de página e de console (inclui aviso de hidratação): o painel não pode gerar nenhum. */
function vigiarErros(page: Page): string[] {
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") erros.push(`console: ${m.text()}`);
  });
  return erros;
}

async function pedidoPeloSite(
  page: Page,
  mesa: number,
  opcoes: { nota?: string; itens?: [string, number][]; clientId?: string } = {},
): Promise<string> {
  const itens = (opcoes.itens ?? [[BRAHMA, 1]]).map(([nome, quantity]) => ({
    product_id: dados.produtos[nome],
    quantity,
  }));
  const resposta = await page.request.post("/api/pedidos", {
    data: {
      token: dados.tokens[mesa],
      client_id: opcoes.clientId ?? randomUUID(),
      idempotency_key: randomUUID(),
      items: itens,
      note: opcoes.nota ?? null,
    },
  });
  expect(resposta.status(), await resposta.text()).toBe(201);
  return ((await resposta.json()) as { public_id: string }).public_id;
}

async function noBanco(publicId: string) {
  const r = await admin
    .from("orders")
    .select("status, cancel_reason, cancelled_by, handled_by, seen_at, source, note")
    .eq("public_id", publicId)
    .single();
  return r.data!;
}

async function irPara(page: Page, nome: "Pedidos" | "Mesas" | "Histórico") {
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: nome })
    .click();
}

async function capturar(page: Page, nome: string) {
  await page.screenshot({ path: `e2e/capturas/balcao-${nome}.png` });
}

// ---------------------------------------------------------------------------------------
// S0: iniciar turno
// ---------------------------------------------------------------------------------------
test.describe("S0: iniciar turno", () => {
  test("tela cheia com um botão só; 'Ouviu o som?'; 'Não ouvi' dá dicas e toca de novo; o turno liga o batimento", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context);
    // Tela cheia: a opção aparece e o clique em "Iniciar turno" a pede (a chamada é simulada: o
    // Chromium sem tela não entra em tela cheia de verdade).
    await context.addInitScript(() => {
      Object.defineProperty(document, "fullscreenEnabled", { value: true });
      Element.prototype.requestFullscreen = function () {
        (window as unknown as { __telaCheia: number }).__telaCheia =
          ((window as unknown as { __telaCheia?: number }).__telaCheia ?? 0) + 1;
        return Promise.resolve();
      };
    });
    const erros = vigiarErros(page);
    await painelSemBatimento(admin);
    await entrar(page);
    await conectado(page);

    // só a tela de turno: nenhum pedido, nenhuma planta, um botão grande
    await expect(page.getByTestId("tela-turno")).toBeVisible();
    await expect(page.getByTestId("planta-espaco")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Iniciar turno" })).toBeVisible();
    await expect(page.getByTestId("opcao-tela-cheia")).toBeVisible(); // tela cheia: oferecida, opcional
    await page.getByTestId("opcao-tela-cheia").check();
    await capturar(page, "s0-iniciar-turno");

    // sem painel vivo (nenhum batimento): o cardápio do cliente recusa
    const recusado = await page.request.post("/api/pedidos", {
      data: {
        token: dados.tokens[9],
        client_id: randomUUID(),
        idempotency_key: randomUUID(),
        items: [{ product_id: dados.produtos[BRAHMA], quantity: 1 }],
      },
    });
    expect(recusado.status()).toBe(409);
    expect(((await recusado.json()) as { reason: string }).reason).toBe("painel_offline");

    // som ainda bloqueado antes do clique
    expect(await osciladores(page)).toBe(0);
    await page.getByTestId("iniciar-turno").click();
    await expect(page.getByRole("heading", { name: "Ouviu o som?" })).toBeVisible();
    expect(await osciladores(page)).toBe(2); // o alerta de conferência: dois tons
    expect(
      await page.evaluate(() => (window as unknown as { __telaCheia?: number }).__telaCheia),
    ).toBe(1);
    await expect(page.getByRole("button", { name: "Sim, ouvi" })).toBeVisible();
    await capturar(page, "s0-ouviu-o-som");

    // "Não ouvi": dicas curtas e outra tentativa
    await page.getByRole("button", { name: "Não ouvi" }).click();
    await expect(page.getByTestId("dicas-som")).toContainText("Aumente o volume do computador.");
    await expect(page.getByTestId("dicas-som")).toContainText("caixa de som");
    await page.getByTestId("tocar-de-novo").click();
    await expect(page.getByRole("heading", { name: "Ouviu o som?" })).toBeVisible();
    expect(await osciladores(page)).toBe(4);
    await page.getByRole("button", { name: "Sim, ouvi" }).click();

    // o painel aparece; o primeiro batimento sai na hora e o cardápio passa a aceitar pedidos
    await expect(page.getByTestId("planta-espaco")).toContainText("Aqui terá a planta 2D do salão");
    await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
    console.log(
      `[painel] tela acesa: ${await page.getByTestId("estado-tela-acesa").textContent()}`,
    );
    await expect
      .poll(async () => {
        const r = await admin
          .from("restaurants")
          .select("panel_last_seen_at")
          .eq("id", dados.restaurantId)
          .single();
        return r.data!.panel_last_seen_at
          ? Date.now() - Date.parse(r.data!.panel_last_seen_at)
          : Infinity;
      })
      .toBeLessThan(5_000);
    await pedidoPeloSite(page, 9); // agora o cardápio aceita (201)
    expect(erros).toEqual([]);
  });

  test("navegador que não libera o som: S0 explica, 'Entrar assim mesmo' e a faixa 'O som está desligado'", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context, { bloqueado: true });
    await entrar(page);
    await conectado(page);
    await page.getByTestId("iniciar-turno").click();
    await expect(
      page.getByRole("heading", { name: "O navegador não liberou o som" }),
    ).toBeVisible();
    await page.getByTestId("entrar-sem-som").click();
    await expect(page.getByTestId("faixa-som-bloqueado")).toHaveText(
      "O som está desligado neste navegador. Clique aqui para ligar.",
    );
    await expect(page.getByTestId("estado-som")).toHaveText("Som desligado");
  });

  test("encerrar turno volta à S0 e iniciar de novo religa tudo", async ({ page }) => {
    await entrarEIniciar(page);
    await page.getByTestId("encerrar-turno").click();
    await expect(page.getByTestId("folha-encerrar")).toContainText("Encerrar o turno?");
    await page.getByTestId("confirmar-encerrar-turno").click();
    await expect(page.getByTestId("iniciar-turno")).toBeVisible();
    await iniciarTurno(page);
  });

  test("dono entra direto em /balcao sem S0 e alterna 'Atender como balcão' / 'Parar de atender'", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context);
    await painelSemBatimento(admin);
    await entrar(page, DONO, "/balcao");
    await conectado(page);

    // Dono acompanha sem S0, sem emitir presença e sem botão Som
    await expect(page.getByTestId("tela-turno")).toHaveCount(0);
    await expect(page.getByTestId("faixa-balcao-offline")).toBeVisible();
    await expect(page.getByTestId("abrir-som")).toHaveCount(0);
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("link")).toHaveText(["Pedidos", "Mesas", "Cardápio", "Histórico"]);

    const semPresenca = await page.request.post("/api/pedidos", {
      data: {
        token: dados.tokens[9],
        client_id: randomUUID(),
        idempotency_key: randomUUID(),
        items: [{ product_id: dados.produtos[BRAHMA], quantity: 1 }],
      },
    });
    expect(semPresenca.status()).toBe(409);

    // Ativa modo balcão: passa a emitir batimento e aceita pedidos do celular
    await assumirBalcaoComoDono(page);
    await expect(page.getByTestId("abrir-som")).toBeVisible();
    await expect
      .poll(async () => {
        const r = await admin
          .from("restaurants")
          .select("panel_last_seen_at")
          .eq("id", dados.restaurantId)
          .single();
        return r.data!.panel_last_seen_at
          ? Date.now() - Date.parse(r.data!.panel_last_seen_at)
          : Infinity;
      })
      .toBeLessThan(5_000);
    await pedidoPeloSite(page, 9);

    // Para de atender como balcão
    await page.getByTestId("parar-de-atender").click();
    await expect(page.getByTestId("faixa-dono-atendendo")).toHaveCount(0);
    await expect(aviso(page)).toHaveText("Você parou de atender como balcão neste aparelho.");
    await expect(page.getByTestId("abrir-som")).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------
// S1: pedidos
// ---------------------------------------------------------------------------------------
test.describe("S1: pedidos", () => {
  test("pedido do celular entra na fila em até 2 s com som; abrir para o som; avançar e entregar", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context);
    const erros = vigiarErros(page);
    await entrarEIniciar(page);
    await expect(page.getByTestId("fila-vazia")).toHaveText("Nenhum pedido esperando.");
    const base = await osciladores(page);

    const id = await pedidoPeloSite(page, 9, { nota: "com gelo e limão" });
    const inicio = Date.now();
    await expect(cartao(page, id)).toBeVisible({ timeout: 2_000 });
    console.log(`[painel] pedido visível ${Date.now() - inicio} ms depois do POST`);
    await expect(cartao(page, id)).toContainText("MESA 9");
    await expect(cartao(page, id)).toContainText("NOVO");
    await expect(cartao(page, id)).toContainText("1× Brahma 600 ml");
    await expect(cartao(page, id).getByTestId("cartao-observacao")).toHaveText(
      "Obs.: com gelo e limão",
    );
    await expect(page.getByTestId("planta-mesas-ativas")).toBeVisible();
    await expect(page.getByTestId("planta-mesa-9")).toHaveAttribute("href", "/balcao/mesas?mesa=9");
    await expect(page.getByTestId("grupo-novos")).toContainText("NOVOS (1)");
    expect(await osciladores(page)).toBe(base + 2); // pedido novo: dois tons

    // repete a cada 20 s enquanto ninguém abriu o pedido
    await expect.poll(() => osciladores(page), { timeout: 25_000 }).toBe(base + 4);

    // abrir o pedido novo marca como visto: o som para
    await cartao(page, id).click();
    await expect(page.getByTestId("detalhe-titulo")).toHaveText(/PEDIDO Nº \d+ · MESA 9/);
    await expect(page.getByTestId("detalhe-abrir-mesa")).toHaveText("MESA 9");
    await expect(page.getByTestId("detalhe-abrir-mesa")).toHaveAttribute(
      "href",
      "/balcao/mesas?mesa=9",
    );
    await expect(page.getByTestId("detalhe-observacao")).toContainText("com gelo e limão");
    await expect(page.getByTestId("selo-18")).toHaveText("+18 · conferir a idade"); // Brahma é alcoólica
    await expect(page.getByTestId("detalhe-bebida")).toContainText("1×");
    await expect.poll(async () => (await noBanco(id)).seen_at).not.toBeNull();
    const aposVisto = await osciladores(page);
    await page.waitForTimeout(1_500);
    expect(await osciladores(page)).toBe(aposVisto);
    await capturar(page, "s1-detalhe-claro");

    // segundo painel (mesmo funcionário, outra aba): vê as mudanças por aviso, sem clicar
    const outra = await context.newPage();
    await outra.goto("/balcao");
    await iniciarTurno(outra);
    await expect(cartao(outra, id)).toBeVisible();

    await expect(page.getByTestId("avancar")).toHaveText("Começar preparo");
    await page.getByTestId("avancar").click();
    await expect(aviso(page)).toHaveText("Pedido em preparo.");
    await expect(page.getByTestId("grupo-em-preparo").locator(cartao(page, id))).toBeVisible();
    await expect(cartao(page, id)).toHaveAttribute("data-status", "preparing");
    await expect(cartao(outra, id)).toHaveAttribute("data-status", "preparing", {
      timeout: 2_500,
    });
    expect((await noBanco(id)).status).toBe("preparing");
    expect((await noBanco(id)).handled_by).not.toBeNull();

    await expect(page.getByTestId("avancar")).toHaveText("Marcar como entregue");
    await page.getByTestId("avancar").click();
    await expect(aviso(page).locator("span").first()).toHaveText("Pedido entregue.");
    await expect(aviso(page).getByTestId("aviso-acao-botao")).toHaveText("Desfazer");
    await expect(cartao(page, id)).toHaveCount(0);
    await expect(cartao(outra, id)).toHaveCount(0, { timeout: 2_500 });
    await expect(page.getByTestId("resumo-turno")).toBeVisible(); // sem seleção: resumo do turno
    await expect(page.getByTestId("resumo-entregues")).toHaveText("1");
    expect((await noBanco(id)).status).toBe("delivered");
    expect(erros).toEqual([]);
  });

  test("pedido de teste aparece como 'MESA 0 · TESTE' e toca o som", async ({ page, context }) => {
    await instrumentarAudio(context);
    await entrarEIniciar(page);
    const antes = await osciladores(page);
    await page.getByTestId("pedido-de-teste").click();
    await expect(aviso(page)).toHaveText("Pedido de teste criado. Ouviu o som?");
    const teste = page.locator('[data-testid="pedido"]', { hasText: "MESA 0" });
    await expect(teste).toContainText("TESTE");
    expect(await osciladores(page)).toBeGreaterThanOrEqual(antes + 2);

    // o mesmo botão está na folha de Som (conferir o som)
    await page.getByTestId("abrir-som").click();
    await expect(page.getByTestId("pedido-de-teste-som")).toBeVisible();
  });

  test("recusar com cada motivo: o cliente vê o motivo", async ({ page }) => {
    await entrarEIniciar(page);
    const cliente = await page.context().newPage();

    const casos: { motivo: string; botao: string; texto: string }[] = [
      { motivo: "esgotou", botao: "motivo-esgotou", texto: "Bebida acabou" },
      {
        motivo: "mesa_vazia_ou_engano",
        botao: "motivo-mesa_vazia_ou_engano",
        texto: "Mesa vazia ou engano",
      },
    ];
    for (const caso of casos) {
      const id = await pedidoPeloSite(page, 9);
      await cartao(page, id).click();
      await page.getByTestId("recusar").click();
      await expect(page.getByTestId("folha-recusar")).toContainText("Recusar pedido · MESA 9");
      await page.getByTestId(caso.botao).click(); // um toque
      await expect(aviso(page)).toHaveText("Pedido recusado.");
      await expect(cartao(page, id)).toHaveCount(0);
      expect(await noBanco(id)).toMatchObject({
        status: "cancelled",
        cancel_reason: caso.texto,
        cancelled_by: "staff",
      });
      await cliente.goto(`/m/${dados.tokens[9]}/acompanhar/${id}`);
      await expect(
        cliente.getByText(`Não conseguimos atender este pedido: ${caso.texto}`),
      ).toBeVisible();
    }

    // "Outro" com texto de até 80 caracteres
    const outro = await pedidoPeloSite(page, 10);
    await cartao(page, outro).click();
    await page.getByTestId("recusar").click();
    await page.getByTestId("motivo-outro").click();
    const campo = page.getByTestId("motivo-outro-texto");
    await campo.fill("x".repeat(120));
    await expect(campo).toHaveValue("x".repeat(80)); // o campo para em 80
    await campo.fill("Fechamos a cozinha mais cedo");
    await page.getByTestId("confirmar-recusa").click();
    await expect(cartao(page, outro)).toHaveCount(0); // (o aviso do caso anterior ainda está na tela)
    expect(await noBanco(outro)).toMatchObject({
      status: "cancelled",
      cancel_reason: "Fechamos a cozinha mais cedo",
    });
    await cliente.goto(`/m/${dados.tokens[10]}/acompanhar/${outro}`);
    await expect(
      cliente.getByText("Não conseguimos atender este pedido: Fechamos a cozinha mais cedo"),
    ).toBeVisible();
    await cliente.close();
  });

  test("pós-entrega: auto-seleciona próximo pedido e 'Desfazer' no toast volta para o preparo", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const a = await pedidoPeloSite(page, 9);
    const b = await pedidoPeloSite(page, 10);
    await bar.atrasar(a, 60_000);
    await bar.preparar(a);
    await page.reload();
    await iniciarTurno(page);

    await cartao(page, a).click();
    await page.getByTestId("avancar").click();
    await expect(aviso(page).locator("span").first()).toHaveText("Pedido entregue.");
    await expect(cartao(page, a)).toHaveCount(0);
    await expect(cartao(page, b)).toHaveAttribute("data-selecionado", "true");
    await expect(page.getByTestId("detalhe-titulo")).toContainText("MESA 10");

    await aviso(page).getByTestId("aviso-acao-botao").click();
    await expect(aviso(page)).toHaveText("Entrega desfeita. O pedido voltou para o preparo.");
    await expect(page.getByTestId("grupo-em-preparo").locator(cartao(page, a))).toBeVisible();
    expect((await noBanco(a)).status).toBe("preparing");
  });

  test("atalho MESA N no detalhe e Mapa Rápido abrem a comanda da mesa em /balcao/mesas?mesa=N", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const id = await pedidoPeloSite(page, 9);
    await expect(page.getByTestId("planta-mesa-9")).toBeVisible();

    await cartao(page, id).click();
    await page.getByTestId("detalhe-abrir-mesa").click();
    await page.waitForURL("**/balcao/mesas?mesa=9");
    await expect(page.getByTestId("comanda")).toHaveAttribute("data-numero", "9");
  });

  test("recusar por 'Bebida acabou' com checkbox marca a bebida como esgotada no cardápio", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const id = await pedidoPeloSite(page, 9);
    await cartao(page, id).click();
    await page.getByTestId("recusar").click();

    const marcar = page.getByTestId(`marcar-esgotada-${dados.produtos[BRAHMA]}`);
    await expect(marcar).toBeVisible();
    await marcar.check();
    await page.getByTestId("motivo-esgotou").click();

    await expect(aviso(page)).toHaveText(
      `Pedido recusado. ${BRAHMA} marcada como esgotada no cardápio.`,
    );
    const produto = await admin
      .from("products")
      .select("is_available")
      .eq("id", dados.produtos[BRAHMA])
      .single();
    expect(produto.data!.is_available).toBe(false);
  });

  test("aviso de item faltando aparece no topo da fila e pode ser resolvido pelo balcão", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const clientId = randomUUID();
    const publicId = await pedidoPeloSite(page, 9, {
      clientId,
      itens: [[BRAHMA, 2]],
    });
    const orderRow = await admin.from("orders").select("id").eq("public_id", publicId).single();
    const itemRow = await admin
      .from("order_items")
      .select("id")
      .eq("order_id", orderRow.data!.id)
      .single();

    const faltaResp = await page.request.post("/api/comanda/faltando", {
      data: {
        token: dados.tokens[9],
        client_id: clientId,
        order_public_id: publicId,
        items: [{ order_item_id: itemRow.data!.id, missing_quantity: 1 }],
        reason: "missing",
      },
    });
    expect(faltaResp.status()).toBe(201);

    const grupo = page.getByTestId("grupo-faltas");
    await expect(grupo).toContainText("ITENS FALTANDO (1)");
    const card = grupo.getByTestId("falta-item");
    await expect(card).toHaveAttribute("data-reason", "missing");
    await expect(card).toContainText("MESA 9 · Ficha 1 · ITEM FALTANDO");
    await expect(card).toContainText(`1× ${BRAHMA}`);
    await expect(card.getByTestId("abrir-mesa-falta")).toHaveAttribute(
      "href",
      "/balcao/mesas?mesa=9",
    );

    await card.getByTestId("resolver-falta").click();
    await expect(aviso(page)).toHaveText("Aviso de falta resolvido.");
    await expect(grupo).toHaveCount(0);
  });

  test("chamado de atendente e de conta: tom próprio, roxo com texto e 'Atendido'", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context);
    await entrarEIniciar(page);
    const base = await osciladores(page);

    let resposta = await page.request.post("/api/chamados", {
      data: { token: dados.tokens[10], client_id: randomUUID(), kind: "waiter" },
    });
    expect(resposta.status()).toBe(201);
    const chamado = page.getByTestId("chamado");
    await expect(chamado).toContainText("MESA 10 · CHAMANDO ATENDENTE", { timeout: 2_000 });
    expect(await osciladores(page)).toBe(base + 1); // um tom só

    await chamado.getByRole("button", { name: "Atendido" }).click();
    await expect(aviso(page)).toHaveText("Chamado atendido.");
    await expect(chamado).toHaveCount(0);
    expect(await osciladores(page)).toBe(base + 1); // não repete

    resposta = await page.request.post("/api/chamados", {
      data: { token: dados.tokens[9], client_id: randomUUID(), kind: "bill" },
    });
    expect(resposta.status()).toBe(201);
    await expect(page.getByTestId("chamado")).toContainText("MESA 9 · QUERO A CONTA");
    await expect(page.getByTestId("grupo-chamados")).toContainText("CHAMADOS (1)");
  });

  test("fila: NOVOS e EM PREPARO, o mais antigo no topo; faixa por tempo sempre com texto", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const recente = await pedidoPeloSite(page, 9);
    const antigo = await pedidoPeloSite(page, 10);
    const preparo = await pedidoPeloSite(page, 9);
    await bar.atrasar(antigo, 4 * 60_000); // 3 a 6 min: atenção
    await bar.atrasar(preparo, 8 * 60_000); // mais de 6 min: atrasado
    await bar.preparar(preparo);
    await admin
      .from("orders")
      .update({ seen_at: new Date().toISOString() })
      .eq("public_id", preparo);
    await page.reload();
    await iniciarTurno(page);

    // dentro do grupo NOVOS o mais antigo vem primeiro
    const novos = page.getByTestId("grupo-novos").getByTestId("pedido");
    await expect(novos).toHaveCount(2);
    await expect(novos.nth(0)).toHaveAttribute("data-public-id", antigo);
    await expect(novos.nth(1)).toHaveAttribute("data-public-id", recente);
    await expect(page.getByTestId("grupo-em-preparo").getByTestId("pedido")).toHaveAttribute(
      "data-public-id",
      preparo,
    );

    await expect(cartao(page, antigo)).toHaveAttribute("data-faixa", "atencao");
    await expect(cartao(page, antigo)).toContainText(/há 4 min · atenção/);
    await expect(cartao(page, preparo)).toHaveAttribute("data-faixa", "atrasado");
    await expect(cartao(page, preparo)).toContainText(/há 8 min · ATRASADO/);
    await expect(cartao(page, recente)).toHaveAttribute("data-faixa", "normal");
    await expect(cartao(page, recente)).not.toContainText("atenção");
  });

  test("pedido atrasado em preparo faz o alerta tocar de novo", async ({ page, context }) => {
    await instrumentarAudio(context);
    const id = await pedidoPeloSite(page, 9);
    await bar.preparar(id);
    await admin.from("orders").update({ seen_at: new Date().toISOString() }).eq("public_id", id);
    await bar.atrasar(id, 5 * 60_000 + 45_000); // faltam ~15 s para os 6 min
    await entrarEIniciar(page);
    await expect(cartao(page, id)).toHaveAttribute("data-faixa", "atencao");
    const base = await osciladores(page);
    // passa de 6 min: vira ATRASADO e o toque de pedido volta (a decisão do supervisor: inclui preparo)
    await expect(cartao(page, id)).toHaveAttribute("data-faixa", "atrasado", { timeout: 25_000 });
    await expect.poll(() => osciladores(page)).toBe(base + 2);
  });

  test("silenciar 5 min: sem toque, indicação do tempo, e o que chegou calado toca ao voltar", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context);
    await entrarEIniciar(page);
    const base = await osciladores(page);
    await page.getByTestId("abrir-som").click();
    await page.getByTestId("silenciar-5").click();
    await expect(page.getByTestId("estado-som")).toContainText("em silêncio");
    await expect(page.getByTestId("estado-som")).toContainText("volta em 5 min");

    const id = await pedidoPeloSite(page, 9);
    await expect(cartao(page, id)).toBeVisible({ timeout: 2_000 });
    await page.waitForTimeout(1_000);
    expect(await osciladores(page)).toBe(base); // calado

    await page.getByTestId("abrir-som").click();
    await page.getByTestId("voltar-som").click();
    await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
    await expect.poll(() => osciladores(page)).toBe(base + 2); // toca ao voltar
  });

  test("pausar e retomar pedidos pelo celular, com confirmação de 10, 20 ou 30 min", async ({
    page,
  }) => {
    await entrarEIniciar(page);

    await page.getByRole("button", { name: "Pausar pedidos" }).click();
    const folha = page.getByTestId("folha-pausa");
    await expect(folha).toContainText("Pausar pedidos pelo celular");
    await expect(folha.getByRole("button")).toHaveText([
      "Fechar",
      "Pausar 10 min",
      "Pausar 20 min",
      "Pausar 30 min",
    ]);
    await page.getByTestId("pausar-10").click();
    await expect(aviso(page)).toHaveText("Pedidos pelo celular pausados por 10 minutos.");
    await expect(page.getByTestId("faixa-pausa")).toContainText("Pedidos pelo celular pausados.");
    await expect(page.getByTestId("faixa-pausa")).toContainText(/Voltam em (9|10) min/);
    const pausa = await admin
      .from("restaurants")
      .select("ordering_paused_until")
      .eq("id", dados.restaurantId)
      .single();
    expect(pausa.data!.ordering_paused_until).not.toBeNull();
    // o cliente já não consegue enviar
    const durante = await page.request.post("/api/pedidos", {
      data: {
        token: dados.tokens[9],
        client_id: randomUUID(),
        idempotency_key: randomUUID(),
        items: [{ product_id: dados.produtos[BRAHMA], quantity: 1 }],
      },
    });
    expect(durante.status()).toBe(409);
    await capturar(page, "s1-pausado");

    // na barra, o botão vira "Retomar pedidos"
    await page.getByRole("button", { name: "Retomar pedidos" }).click();
    await expect(aviso(page)).toHaveText("Pedidos pelo celular liberados.");
    await expect(page.getByTestId("faixa-pausa")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pausar pedidos" })).toBeVisible();

    // pausa de 20 min e "Retomar agora" na faixa
    await page.getByRole("button", { name: "Pausar pedidos" }).click();
    await page.getByTestId("pausar-20").click();
    await expect(page.getByTestId("faixa-pausa")).toContainText(/Voltam em (19|20) min/);
    await page.getByTestId("retomar-faixa").click();
    await expect(page.getByTestId("faixa-pausa")).toHaveCount(0);
  });

  test("Esgotados: busca, interruptor por bebida e 'esgotado' atualiza o cardápio do cliente na hora (updateTag)", async ({
    page,
  }) => {
    await entrarEIniciar(page);

    // cardápio do cliente: esquenta o cache com a bebida DISPONÍVEL
    const cliente = await page.context().newPage();
    const artigo = (nome: string) => cliente.locator("article", { hasText: nome }).first();
    await cliente.goto(`/m/${dados.tokens[9]}`);
    await expect(artigo(COCA)).not.toContainText("ESGOTADO");

    await page.getByTestId("abrir-esgotados").click();
    const folha = page.getByTestId("folha-esgotados");
    await expect(folha).toContainText("Esgotados (0)");
    await folha.getByTestId("busca-esgotados").fill("coca lat");
    await expect(folha.getByTestId("linha-bebida")).toHaveCount(1);
    // o interruptor é "Disponível": ligado (bolinha à direita) = disponível; desligado = ESGOTADO
    const interruptor = folha.getByRole("switch", { name: COCA });
    await expect(interruptor).toHaveAttribute("aria-checked", "true");
    await interruptor.click();
    await expect(folha.getByTestId("aviso-esgotados")).toHaveText(`${COCA} marcada como esgotada.`);
    await expect(interruptor).toHaveAttribute("aria-checked", "false");
    await expect(interruptor).toContainText("ESGOTADO");
    await expect(folha).toContainText("Esgotados (1)");
    await capturar(page, "esgotados");

    // o PRÓXIMO cliente já vê, sem esperar o cache
    await cliente.goto(`/m/${dados.tokens[9]}`);
    await expect(artigo(COCA)).toContainText("ESGOTADO");

    // a barra mostra a contagem, o resumo mostra o nome
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("abrir-esgotados")).toHaveAccessibleName("Esgotados 1");
    await expect(page.getByTestId("resumo-lista-esgotados")).toContainText(COCA);

    // e de volta
    await page.getByTestId("abrir-esgotados").click();
    await folha.getByTestId("busca-esgotados").fill("coca lat");
    await folha.getByRole("switch", { name: COCA }).click();
    await expect(folha.getByTestId("aviso-esgotados")).toHaveText(`${COCA} disponível de novo.`);
    await cliente.goto(`/m/${dados.tokens[9]}`);
    await expect(artigo(COCA)).not.toContainText("ESGOTADO");
    await cliente.close();
  });

  test("internet cai: faixa 'SEM CONEXÃO'; ao voltar, 'Reconectado. Pedidos atualizados.' com o pedido do intervalo", async ({
    page,
    context,
  }) => {
    await entrarEIniciar(page);

    await context.setOffline(true);
    await expect(page.getByTestId("faixa-sem-conexao")).toHaveText(
      "SEM CONEXÃO. Os pedidos novos não estão chegando. Confira a internet.",
    );
    await expect(page.getByTestId("estado-conexao")).toContainText("Sem conexão");
    await capturar(page, "s1-sem-conexao");

    // chega um pedido enquanto o painel está sem internet (direto pelo banco)
    const r = await admin.rpc("place_order", {
      p_token: dados.tokens[10],
      p_client_id: randomUUID(),
      p_idempotency_key: randomUUID(),
      p_items: [{ product_id: dados.produtos[BRAHMA], quantity: 1 }],
    });
    const publicId = (r.data as { public_id: string }).public_id;
    expect(publicId).toBeTruthy();
    await expect(cartao(page, publicId)).toHaveCount(0);

    await context.setOffline(false);
    await expect(page.getByTestId("faixa-reconectado")).toHaveText(
      "Reconectado. Pedidos atualizados.",
      { timeout: 30_000 },
    );
    await expect(cartao(page, publicId)).toBeVisible();
    await expect(page.getByTestId("faixa-reconectado")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("faixa-sem-conexao")).toHaveCount(0);
  });

  test("teclado: setas percorrem a fila, Enter avança o selecionado; não dispara com folha aberta", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const a = await pedidoPeloSite(page, 9);
    const b = await pedidoPeloSite(page, 10);
    await bar.atrasar(a, 90_000); // a é o mais antigo, fica no topo
    await page.reload();
    await iniciarTurno(page);
    await expect(cartao(page, a)).toBeVisible();
    await expect(cartao(page, b)).toBeVisible();
    await expect(page.locator('[data-testid="pedido"]').first()).toHaveAttribute(
      "data-public-id",
      a,
    );

    // sem seleção: a primeira seta escolhe o primeiro da fila
    await page.keyboard.press("ArrowDown");
    await expect(cartao(page, a)).toHaveAttribute("data-selecionado", "true");
    await expect(page.getByTestId("detalhe-titulo")).toContainText("MESA 9");
    await expect(cartao(page, a)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(cartao(page, b)).toHaveAttribute("data-selecionado", "true");
    await expect(page.getByTestId("detalhe-titulo")).toContainText("MESA 10");
    await page.keyboard.press("ArrowDown"); // fim da fila: fica
    await expect(cartao(page, b)).toHaveAttribute("data-selecionado", "true");
    await page.keyboard.press("ArrowUp");
    await expect(cartao(page, a)).toHaveAttribute("data-selecionado", "true");

    // com uma folha aberta (campo de busca), o teclado é da folha: nada avança
    await page.getByTestId("abrir-esgotados").click();
    await page.getByTestId("busca-esgotados").fill("x");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    expect((await noBanco(a)).status).toBe("pending");
    // (no campo de busca o primeiro Esc só limpa o texto; "Fechar" fecha a folha de uma vez)
    await page.getByTestId("folha-esgotados").getByRole("button", { name: "Fechar" }).click();
    await expect(page.getByTestId("folha-esgotados")).toBeHidden();
    await expect(cartao(page, a)).toHaveAttribute("data-selecionado", "true");

    // Enter avança o selecionado (com o foco no cartão dele ou fora de qualquer controle)
    await cartao(page, a).focus();
    await page.keyboard.press("Enter");
    await expect(aviso(page)).toHaveText("Pedido em preparo.");
    await expect(cartao(page, a)).toHaveAttribute("data-status", "preparing");
    await page.locator("body").click({ position: { x: 640, y: 400 } }); // foco fora de controles
    await page.keyboard.press("Enter");
    await expect(aviso(page).locator("span").first()).toHaveText("Pedido entregue.");
    await expect(cartao(page, a)).toHaveCount(0);
    await expect(cartao(page, b)).toHaveAttribute("data-selecionado", "true");
    expect((await noBanco(a)).status).toBe("delivered");
    expect((await noBanco(b)).status).toBe("pending"); // o outro ficou quieto
  });

  test("a planta 2D não existe ainda: só o espaço reservado (e mapa rápido em Pedidos), e o painel funciona sem ela", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const espaco = page.getByTestId("tela-pedidos").getByTestId("planta-espaco");
    await expect(espaco).toContainText("Todas as 14 mesas estão livres.");
    await expect(espaco).toContainText("Aqui terá a planta 2D do salão");
    await expect(espaco).toHaveCSS("border-top-style", "dashed");
    await irPara(page, "Mesas");
    // a tela anterior fica guardada (escondida) enquanto se navega: cada tela tem a sua planta
    await expect(page.getByTestId("tela-mesas").getByTestId("planta-espaco")).toHaveText(
      "Aqui terá a planta 2D do salão",
    );
  });

  test("o tique de 1 segundo não redesenha a fila", async ({ page }) => {
    await entrarEIniciar(page);
    const id = await pedidoPeloSite(page, 9);
    await bar.atrasar(id, 20_000); // a virada de minuto só vem em 40 s
    await page.reload();
    await iniciarTurno(page);
    await expect(cartao(page, id)).toBeVisible();
    await page.getByTestId("fila").evaluate((el) => {
      const w = window as unknown as { __mutacoes: number };
      w.__mutacoes = 0;
      new MutationObserver((lista) => {
        w.__mutacoes += lista.length;
      }).observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    await page.waitForTimeout(3_500); // 3 tiques do relógio
    const mutacoes = await page.evaluate(
      () => (window as unknown as { __mutacoes: number }).__mutacoes,
    );
    expect(mutacoes).toBe(0);
  });

  test("Esc no campo de busca de uma folha: com texto só limpa; com o campo vazio fecha (Esgotados e Lançar pedido)", async ({
    page,
  }) => {
    await entrarEIniciar(page);

    // Esgotados
    await page.getByTestId("abrir-esgotados").click();
    const esgotados = page.getByTestId("folha-esgotados");
    const busca = esgotados.getByTestId("busca-esgotados");
    await busca.fill("coca lat");
    await expect(esgotados.getByTestId("linha-bebida")).toHaveCount(1);
    await busca.focus();
    await page.keyboard.press("Escape"); // 1º Esc: limpa o texto, a folha fica
    await expect(busca).toHaveValue("");
    await expect(esgotados).toBeVisible();
    await expect(esgotados.getByTestId("linha-bebida")).not.toHaveCount(1); // a lista voltou inteira
    await page.keyboard.press("Escape"); // 2º Esc: o campo já está vazio, fecha
    await expect(esgotados).toBeHidden();

    // aberta de novo e sem digitar nada, um Esc só fecha
    await page.getByTestId("abrir-esgotados").click();
    await esgotados.getByTestId("busca-esgotados").focus();
    await page.keyboard.press("Escape");
    await expect(esgotados).toBeHidden();

    // Lançar pedido (S2)
    await irPara(page, "Mesas");
    await page.locator('[data-testid="mesa"][data-numero="9"]').click();
    await page.getByTestId("lancar-pedido").click();
    const lancar = page.getByTestId("folha-lancar");
    const buscaLancar = lancar.getByTestId("lancar-busca");
    await buscaLancar.fill("brahma");
    await expect(lancar.getByTestId("lancar-bebida")).toHaveCount(1);
    await buscaLancar.focus();
    await page.keyboard.press("Escape");
    await expect(buscaLancar).toHaveValue("");
    await expect(lancar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(lancar).toBeHidden();
  });
});

// ---------------------------------------------------------------------------------------
// S2: mesas
// ---------------------------------------------------------------------------------------
test.describe("S2: mesas", () => {
  test("grade de mesas ativas com estado; lançar pedido, fechar com confirmação e bloquear", async ({
    page,
  }) => {
    const erros = vigiarErros(page);
    await entrarEIniciar(page);
    await irPara(page, "Mesas");
    await expect(page.getByTestId("tela-mesas")).toBeVisible();

    // só as mesas ativas, sem a mesa técnica (Mesa 0)
    const mesas = page.getByTestId("mesa");
    await expect(mesas).toHaveCount(14);
    await expect(page.getByTestId("grade-de-mesas")).not.toContainText("MESA 0");
    const mesa9 = page.locator('[data-testid="mesa"][data-numero="9"]');
    await expect(mesa9).toHaveAttribute("data-estado", "livre");
    await expect(mesa9).toContainText("LIVRE");
    await expect(mesa9).toContainText("Sem comanda");

    // comanda de uma mesa livre
    await mesa9.click();
    const comanda = page.getByTestId("comanda");
    await expect(comanda).toContainText("MESA 9");
    await expect(comanda).toContainText("Mesa sem comanda aberta.");
    await expect(page.getByTestId("fechar-mesa")).toBeDisabled();

    // lançar pedido: cardápio compacto com busca, categorias e contador
    await page.getByTestId("lancar-pedido").click();
    const folha = page.getByTestId("folha-lancar");
    await expect(folha).toContainText("Lançar pedido · MESA 9");
    await expect(page.getByTestId("lancar-enviar")).toBeDisabled(); // vazio
    await folha.getByRole("button", { name: "Cervejas" }).click();
    await folha.getByTestId("lancar-busca").fill("brahma");
    const linha = folha.locator('[data-testid="lancar-bebida"][data-bebida="Brahma 600 ml"]');
    await expect(folha.getByTestId("lancar-bebida")).toHaveCount(1);
    await linha.getByTestId("lancar-adicionar").click();
    await folha.getByRole("button", { name: `Adicionar uma unidade de ${BRAHMA}` }).click();
    await expect(page.getByTestId("lancar-resumo")).toHaveText("2 bebidas · R$ 28,00");
    await folha.getByTestId("lancar-observacao").fill("sem gelo");
    // toque duplo: um pedido só (uma chave de envio por pedido em montagem)
    await page.getByTestId("lancar-enviar").dblclick();
    await expect(aviso(page)).toContainText(/Pedido \d+ lançado para a Mesa 9\./);
    await expect(folha).toBeHidden();
    const lancados = await admin
      .from("orders")
      .select("public_id, source, note, status")
      .eq("source", "staff")
      .eq("restaurant_id", dados.restaurantId);
    expect(lancados.data).toHaveLength(1);
    expect(lancados.data![0]).toMatchObject({ note: "sem gelo", status: "pending" });

    // a mesa passa a "pedido novo", com comanda e total estimado
    await expect(mesa9).toHaveAttribute("data-estado", "novo");
    await expect(mesa9).toContainText("R$ 28,00");
    await expect(comanda).toContainText("Total estimado");
    await expect(comanda).toContainText("estimado, não é documento fiscal");
    await expect(page.getByTestId("comanda-pedido")).toHaveCount(1);
    await expect(page.getByTestId("comanda-pedido")).toContainText("2× Brahma 600 ml");
    await capturar(page, "s2-comanda");

    // o pedido entra na fila marcado "lançado pelo balcão"
    await irPara(page, "Pedidos");
    await expect(cartao(page, lancados.data![0].public_id)).toContainText("lançado pelo balcão");
    await irPara(page, "Mesas");

    // fechar mesa com pedido aberto: confirmação
    await mesa9.click();
    await page.getByTestId("fechar-mesa").click();
    await expect(page.getByTestId("texto-fechar-mesa")).toHaveText(
      "Há 1 pedido em aberto. Fechar a mesa assim mesmo?",
    );
    await page.getByRole("button", { name: "Voltar" }).click();
    expect(
      (await admin.from("table_sessions").select("id").is("closed_at", null)).data!.length,
    ).toBeGreaterThan(0);
    await page.getByTestId("fechar-mesa").click();
    await page.getByTestId("confirmar-fechar-mesa").click();
    await expect(aviso(page)).toHaveText("Mesa 9 fechada com 1 pedido em aberto.");
    // a comanda fechou, mas o pedido segue na fila: a mesa continua "pedido novo", sem comanda
    await expect(mesa9).toContainText("Sem comanda");
    await expect(mesa9).toHaveAttribute("data-estado", "novo");
    await bar.entregar(lancados.data![0].public_id);
    await expect(mesa9).toHaveAttribute("data-estado", "livre");

    // bloquear: o cliente vê o bloqueio
    await mesa9.click();
    await page.getByTestId("bloquear-mesa").click();
    await expect(aviso(page)).toHaveText("Pedidos pelo celular bloqueados na Mesa 9.");
    await expect(mesa9).toContainText("BLOQUEADA");
    await expect(page.getByTestId("bloquear-mesa")).toHaveText("Desbloquear pedidos desta mesa");
    await expect(page.getByTestId("comanda-bloqueada")).toBeVisible();
    const cliente = await page.context().newPage();
    await cliente.goto(`/m/${dados.tokens[9]}`);
    await expect(cliente.getByTestId("pedidos-fechados")).toHaveText(
      "No momento, peça direto com o atendente.",
    );
    const bloqueado = await page.request.post("/api/pedidos", {
      data: {
        token: dados.tokens[9],
        client_id: randomUUID(),
        idempotency_key: randomUUID(),
        items: [{ product_id: dados.produtos[BRAHMA], quantity: 1 }],
      },
    });
    expect(bloqueado.status()).toBe(403);
    await page.getByTestId("bloquear-mesa").click();
    await expect(aviso(page)).toHaveText("Pedidos pelo celular liberados na Mesa 9.");
    await expect(mesa9).not.toContainText("BLOQUEADA");
    await cliente.reload();
    await expect(cliente.getByTestId("pedidos-fechados")).toHaveCount(0);
    await cliente.close();
    expect(erros).toEqual([]);
  });

  test("fechar mesa sem pedido aberto não pergunta; chamado da mesa aparece na comanda", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const id = await pedidoPeloSite(page, 9);
    await bar.entregar(id);
    await page.request.post("/api/chamados", {
      data: { token: dados.tokens[9], client_id: randomUUID(), kind: "waiter" },
    });
    await irPara(page, "Mesas");
    const mesa9 = page.locator('[data-testid="mesa"][data-numero="9"]');
    await expect(mesa9).toHaveAttribute("data-estado", "chamando");
    await mesa9.click();
    await expect(page.getByTestId("comanda").getByTestId("chamado")).toContainText(
      "MESA 9 · CHAMANDO ATENDENTE",
    );
    await page.getByTestId("fechar-mesa").click();
    await expect(aviso(page)).toHaveText("Mesa 9 fechada.");
    await expect(page.getByTestId("folha-fechar-mesa")).toBeHidden();
  });

  test("filtros e busca em Mesas (Todas, Atenção, Ocupadas, Livres)", async ({ page }) => {
    await entrarEIniciar(page);
    await pedidoPeloSite(page, 9);
    await irPara(page, "Mesas");

    await expect(page.getByTestId("mesa")).toHaveCount(14);
    await page.getByTestId("filtro-mesas-atencao").click();
    await expect(page.getByTestId("mesa")).toHaveCount(1);
    await expect(page.locator('[data-testid="mesa"][data-numero="9"]')).toBeVisible();

    await page.getByTestId("filtro-mesas-ocupadas").click();
    await expect(page.getByTestId("mesa")).toHaveCount(1);

    await page.getByTestId("filtro-mesas-livres").click();
    await expect(page.getByTestId("mesa")).toHaveCount(13);

    await page.getByTestId("filtro-mesas-todas").click();
    await page.getByTestId("mesas-busca").fill("10");
    await expect(page.getByTestId("mesa")).toHaveCount(1);
    await expect(page.locator('[data-testid="mesa"][data-numero="10"]')).toBeVisible();

    await page.getByTestId("mesas-busca").fill("99");
    await expect(page.getByTestId("mesas-filtro-vazio")).toBeVisible();
  });

  test("comanda multi-ficha: renomear, lançar na ficha, editar pedido auditado, juntar e fechar ficha", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const clienteA = randomUUID();
    const clienteB = randomUUID();
    const pedidoA = await pedidoPeloSite(page, 9, {
      clientId: clienteA,
      itens: [[BRAHMA, 2]],
    });
    const pedidoB = await pedidoPeloSite(page, 9, {
      clientId: clienteB,
      itens: [[COCA, 1]],
    });
    await bar.entregar(pedidoA);
    await bar.entregar(pedidoB);

    await irPara(page, "Mesas");
    await page.locator('[data-testid="mesa"][data-numero="9"]').click();
    const comanda = page.getByTestId("comanda");

    await expect(comanda.getByTestId("ficha-1")).toBeVisible();
    await expect(comanda.getByTestId("ficha-2")).toBeVisible();
    await expect(comanda.getByTestId("comanda-total")).toContainText(/R\$\s35,50/);

    // Renomear Ficha 1
    await comanda.getByTestId("renomear-ficha-1").click();
    await expect(page.getByTestId("folha-renomear-ficha")).toBeVisible();
    await page.getByTestId("renomear-ficha-input").fill("Janela");
    await page.getByTestId("confirmar-renomear-ficha").click();
    await expect(comanda.getByTestId("ficha-1")).toContainText("Ficha 1 · Janela");

    // Lançar pedido direto para a Ficha 2
    await page.getByTestId("lancar-pedido").click();
    const folhaLancar = page.getByTestId("folha-lancar");
    await expect(folhaLancar.getByTestId("seletor-ficha-lancar")).toBeVisible();
    await folhaLancar.getByTestId("chip-ficha-2").click();
    await folhaLancar.getByTestId("lancar-busca").fill("coca lat");
    await folhaLancar
      .locator(`[data-testid="lancar-bebida"][data-bebida="${COCA}"]`)
      .getByTestId("lancar-adicionar")
      .click();
    await folhaLancar.getByTestId("lancar-enviar").click();
    await expect(folhaLancar).toBeHidden();
    await expect(comanda.getByTestId("ficha-2")).toContainText(/R\$\s15,00/);

    // Editar pedido auditado (reduz 2× Brahma -> 1× Brahma)
    await comanda.getByTestId(`editar-pedido-${pedidoA}`).click();
    const folhaEditar = page.getByTestId("folha-editar-pedido");
    await expect(folhaEditar).toBeVisible();
    await folhaEditar.getByRole("button", { name: `Tirar uma unidade de ${BRAHMA}` }).click();
    await expect(folhaEditar.getByTestId("editar-pedido-total")).toHaveText(/R\$\s14,00/);
    await folhaEditar.getByRole("button", { name: "Erro no lançamento" }).click();
    await folhaEditar.getByTestId("confirmar-editar-pedido").click();
    await expect(folhaEditar).toBeHidden();
    await expect(comanda.getByTestId("ficha-1")).toContainText(/R\$\s14,00/);

    // Juntar Ficha 2 na Ficha 1
    await comanda.getByTestId("abrir-juntar-fichas").click();
    await expect(page.getByTestId("folha-juntar-fichas")).toBeVisible();
    await page.getByTestId("juntar-origem").selectOption({ index: 1 });
    await page.getByTestId("juntar-destino").selectOption({ index: 0 });
    await page.getByTestId("confirmar-juntar-fichas").click();
    await expect(page.getByTestId("folha-juntar-fichas")).toBeHidden();
    await expect(comanda.getByTestId("ficha-1")).toContainText(/R\$\s29,00/);
    await expect(comanda.getByTestId("fichas-fechadas")).toContainText("Ficha 2");

    // Fechar Ficha 1
    await comanda.getByTestId("fechar-ficha-1").click();
    await expect(page.getByTestId("folha-fechar-ficha")).toBeVisible();
    await page.getByTestId("confirmar-fechar-ficha").click();
    await expect(comanda.getByTestId("fichas-fechadas")).toContainText("Ficha 1 · Janela");
  });
});

// ---------------------------------------------------------------------------------------
// S3: histórico
// ---------------------------------------------------------------------------------------
test.describe("S3: histórico", () => {
  test("entregues e recusados do dia, motivo, busca por mesa e 'Desfazer' enquanto dá", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const recente = await pedidoPeloSite(page, 9);
    const antigo = await pedidoPeloSite(page, 10);
    const recusado = await pedidoPeloSite(page, 9);
    await bar.preparar(antigo);
    await bar.entregar(antigo);
    await admin
      .from("orders")
      .update({ delivered_at: new Date(Date.now() - 10 * 60_000).toISOString() }) // passou dos 5 min
      .eq("public_id", antigo);
    await bar.preparar(recente);
    await bar.entregar(recente);
    await bar.cancelar(recusado, "Bebida acabou");

    await irPara(page, "Histórico");
    const linhas = page.getByTestId("historico-linha");
    await expect(linhas).toHaveCount(3);
    await expect(page.getByTestId("historico-resumo")).toHaveText("2 entregues · 1 recusado");
    // o mais recente primeiro: o recusado (agora), o entregue agora há pouco e o de 10 min atrás
    const ordem = await linhas.evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-public-id")),
    );
    expect(ordem).toEqual([recusado, recente, antigo]);

    // o recusado mostra o motivo, o entregue recente tem Desfazer, o de 10 min atrás não
    await expect(linhas.nth(0)).toContainText("RECUSADO");
    await expect(linhas.nth(0).getByTestId("historico-motivo")).toHaveText("Motivo: Bebida acabou");
    await expect(linhas.nth(1)).toContainText("ENTREGUE");
    await expect(linhas.nth(1).getByTestId("desfazer")).toBeVisible();
    await expect(linhas.nth(2).getByTestId("desfazer")).toHaveCount(0);
    await capturar(page, "s3-historico");

    // busca por mesa
    const busca = page.getByTestId("historico-busca");
    await busca.fill("10");
    await expect(linhas).toHaveCount(1);
    await expect(linhas.first()).toContainText("MESA 10");
    await busca.fill("9");
    await expect(linhas).toHaveCount(2);
    await busca.fill("77");
    await expect(page.getByTestId("historico-vazio")).toHaveText("Nenhum pedido da Mesa 77.");
    await busca.fill("");
    await expect(linhas).toHaveCount(3);

    // filtros por desfecho (Entregues / Recusados / Todos)
    await page.getByTestId("filtro-historico-entregues").click();
    await expect(linhas).toHaveCount(2);
    await page.getByTestId("filtro-historico-recusados").click();
    await expect(linhas).toHaveCount(1);
    await page.getByTestId("filtro-historico-todos").click();
    await expect(linhas).toHaveCount(3);

    // editar pedido entregue direto do histórico
    await page.getByTestId(`editar-historico-${recente}`).click();
    const folhaEditar = page.getByTestId("folha-editar-pedido");
    await expect(folhaEditar).toBeVisible();
    await folhaEditar.getByRole("button", { name: `Adicionar uma unidade de ${BRAHMA}` }).click();
    await folhaEditar.getByRole("button", { name: "Erro no lançamento" }).click();
    await folhaEditar.getByTestId("confirmar-editar-pedido").click();
    await expect(folhaEditar).toBeHidden();
    await expect(linhas.nth(1)).toContainText(`2× ${BRAHMA}`);

    // desfazer: volta para o preparo e sai do histórico
    await linhas.nth(1).getByTestId("desfazer").click();
    await expect(aviso(page)).toHaveText("Entrega desfeita. O pedido voltou para o preparo.");
    await expect(linhas).toHaveCount(2);
    expect((await noBanco(recente)).status).toBe("preparing");
    await irPara(page, "Pedidos");
    await expect(page.getByTestId("grupo-em-preparo").locator(cartao(page, recente))).toBeVisible();
  });

  test("sem pedidos encerrados: mensagem clara", async ({ page }) => {
    await entrarEIniciar(page);
    await irPara(page, "Histórico");
    await expect(page.getByTestId("historico-vazio")).toHaveText(
      "Nenhum pedido encerrado ainda hoje.",
    );
  });
});

// ---------------------------------------------------------------------------------------
// Barra, sessão e falhas
// ---------------------------------------------------------------------------------------
test.describe("barra, sessão e falhas", () => {
  test("navegação do funcionário (Pedidos, Mesas e Histórico sem Cardápio) mantém o turno e o som; dono vê Cardápio sem S0", async ({
    page,
    context,
  }) => {
    await instrumentarAudio(context);
    await entrarEIniciar(page);
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("link")).toHaveText(["Pedidos", "Mesas", "Histórico"]);
    await expect(nav.locator('[aria-disabled="true"]')).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Pedidos" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const base = await osciladores(page);
    await irPara(page, "Mesas");
    await expect(nav.getByRole("link", { name: "Mesas" })).toHaveAttribute("aria-current", "page");
    await irPara(page, "Histórico");
    await irPara(page, "Pedidos");
    // o turno seguiu: nada de S0 de novo, som ligado, mesmo contexto de áudio
    await expect(page.getByTestId("tela-turno")).toHaveCount(0);
    await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
    expect(await osciladores(page)).toBe(base);

    // Dono vê também Cardápio e entra direto na gestão sem S0
    const pageDono = await (await page.context().browser()!.newContext()).newPage();
    try {
      await entrar(pageDono, DONO, "/balcao");
      const navDono = pageDono.getByRole("navigation", { name: "Principal" });
      await expect(navDono.getByRole("link")).toHaveText([
        "Pedidos",
        "Mesas",
        "Cardápio",
        "Histórico",
      ]);
      await navDono.getByRole("link", { name: "Cardápio" }).click();
      await expect(pageDono.getByTestId("tela-cardapio")).toBeVisible();
      await expect(navDono.getByRole("link", { name: "Cardápio" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(pageDono.getByTestId("tela-turno")).toHaveCount(0);
    } finally {
      await pageDono.context().close();
    }
  });

  test("'Sair' volta para /entrar; sessão que acaba no meio do uso também", async ({
    page,
    vigia,
  }) => {
    // sem sessão, a leitura do retrato é recusada pelo banco: o painel registra isso no console de propósito
    vigia.permitir(/get_panel_snapshot: erro do banco \(42501\)/);
    // e os Links do painel (Mesas, Histórico) pré-buscam a tela já sem sessão: o Next recebe um 404 do /entrar
    vigia.permitir(/status of 404.*\/entrar\?next=.*_rsc=/);
    await entrarEIniciar(page);
    await page.getByRole("button", { name: "Sair" }).click();
    await page.waitForURL("**/entrar");

    await entrarEIniciar(page);
    await page.context().clearCookies(); // a sessão acabou
    await page.getByRole("button", { name: "Pausar pedidos" }).click();
    await page.getByTestId("pausar-10").click();
    await page.waitForURL("**/entrar**", { timeout: 20_000 });
  });

  test("falha ao ler o painel: mensagem clara com 'Tentar de novo'", async ({ page, vigia }) => {
    // a permissão é tirada de propósito: o painel registra o erro do banco no console
    vigia.permitir(/get_panel_snapshot: erro do banco \(42501\)/);
    try {
      execFileSync("docker", ["--version"], { stdio: "ignore" });
    } catch {
      test.skip(true, "Precisa do Docker no PATH para tirar e devolver a permissão da leitura.");
    }
    const sql = (comando: string) =>
      execFileSync(
        "docker",
        ["exec", "supabase_db_vieirasqr", "psql", "-U", "postgres", "-c", comando],
        { stdio: "ignore" },
      );
    try {
      sql("revoke execute on function public.get_panel_snapshot() from authenticated;");
      await entrar(page);
      await page.getByTestId("iniciar-turno").click();
      await page.getByRole("button", { name: "Sim, ouvi" }).click();
      await expect(page.getByTestId("erro-retrato")).toContainText(
        "Não conseguimos ler os pedidos agora. Confira a internet e tente de novo.",
        { timeout: 30_000 },
      );
      await capturar(page, "erro-leitura");
      sql("grant execute on function public.get_panel_snapshot() to authenticated;");
      await page.getByRole("button", { name: "Tentar de novo" }).click();
      await expect(page.getByTestId("planta-espaco")).toBeVisible();
      await expect(page.getByTestId("erro-retrato")).toHaveCount(0);
    } finally {
      sql("grant execute on function public.get_panel_snapshot() to authenticated;");
    }
  });
});

// ---------------------------------------------------------------------------------------
// Visual: tema, contraste, larguras
// ---------------------------------------------------------------------------------------
test.describe("visual", () => {
  /** Um pouco de tudo na tela: fila com faixas, chamado, comanda e histórico. */
  async function prepararCenario(page: Page) {
    const a = await pedidoPeloSite(page, 9, {
      nota: "com gelo e limão",
      itens: [
        [BRAHMA, 2],
        [COCA, 1],
      ],
    });
    const b = await pedidoPeloSite(page, 10);
    const c = await pedidoPeloSite(page, 9);
    const d = await pedidoPeloSite(page, 10);
    await bar.atrasar(b, 4 * 60_000);
    await bar.atrasar(c, 8 * 60_000);
    await bar.preparar(c);
    await bar.entregar(d);
    await page.request.post("/api/chamados", {
      data: { token: dados.tokens[10], client_id: randomUUID(), kind: "bill" },
    });
    return { a, b, c, d };
  }

  test("tema escuro: alterna, é lembrado, aplicado antes da primeira pintura, e nenhum texto fica invisível", async ({
    page,
  }) => {
    await entrar(page);
    const { a } = await prepararCenario(page);
    await iniciarTurno(page);
    await expect(cartao(page, a)).toBeVisible();

    const tema = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    const guardado = () => page.evaluate(() => localStorage.getItem("vqr-tema"));
    const alternar = page.getByRole("button", { name: "Tema escuro" });
    const fundo = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    // claro (padrão do navegador de teste): contraste de todo texto
    await cartao(page, a).click();
    await expect(alternar).toHaveAttribute("aria-pressed", "false");
    expect(await fundo()).toBe("rgb(250, 250, 247)");
    expect(await textosSemContraste(page), "S1 claro").toEqual([]);
    await page.getByTestId("abrir-esgotados").click();
    expect(await textosSemContraste(page), "Esgotados claro").toEqual([]);
    await page.keyboard.press("Escape");

    // escuro
    await alternar.click();
    await expect(alternar).toHaveAttribute("aria-pressed", "true");
    expect(await tema()).toBe("dark");
    expect(await guardado()).toBe("dark");
    expect(await fundo()).toBe("rgb(18, 18, 16)");
    expect(await textosSemContraste(page), "S1 escuro").toEqual([]);
    await capturar(page, "s1-detalhe-escuro");
    await page.getByTestId("abrir-esgotados").click();
    expect(await textosSemContraste(page), "Esgotados escuro").toEqual([]);
    await page.keyboard.press("Escape");
    await page.getByTestId("recusar").click();
    expect(await textosSemContraste(page), "Recusar escuro").toEqual([]);
    await page.keyboard.press("Escape");
    await irPara(page, "Mesas");
    await page.locator('[data-testid="mesa"][data-numero="9"]').click();
    expect(await textosSemContraste(page), "S2 escuro").toEqual([]);
    await capturar(page, "s2-comanda-escuro");
    await page.getByTestId("lancar-pedido").click();
    expect(await textosSemContraste(page), "Lançar pedido escuro").toEqual([]);
    await capturar(page, "s2-lancar-escuro");
    await page.keyboard.press("Escape");
    await irPara(page, "Histórico");
    await expect(page.getByTestId("historico-linha").first()).toBeVisible();
    expect(await textosSemContraste(page), "S3 escuro").toEqual([]);
    await capturar(page, "s3-historico-escuro");

    // recarregar: o tema vale ANTES de a página pintar (sem piscar) e antes do React
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        (window as unknown as { __temaNoDcl: string | null }).__temaNoDcl =
          document.documentElement.getAttribute("data-theme");
      });
    });
    await page.reload();
    expect(
      await page.evaluate(() => (window as unknown as { __temaNoDcl: string }).__temaNoDcl),
    ).toBe("dark");
    await expect(page.getByTestId("iniciar-turno")).toBeVisible();
    expect(await tema()).toBe("dark");
    expect(await textosSemContraste(page), "S0 escuro").toEqual([]);

    // o cardápio do cliente nunca recebe o tema do painel
    await page.goto(`/m/${dados.tokens[9]}`);
    await expect(page.locator("article").first()).toBeVisible();
    expect(await tema()).toBeNull();

    // de volta ao claro: também é lembrado
    await page.goto("/balcao");
    await expect(page.getByTestId("iniciar-turno")).toBeVisible();
    await page.getByRole("button", { name: "Tema escuro" }).click();
    expect(await tema()).toBe("light");
    expect(await guardado()).toBe("light");
    expect(await textosSemContraste(page), "S0 claro").toEqual([]);
  });

  test("armazenamento do navegador bloqueado: o painel funciona e só não lembra o tema", async ({
    page,
    context,
  }) => {
    await context.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("bloqueado", "SecurityError");
        },
      });
    });
    const erros = vigiarErros(page);
    await entrarEIniciar(page);
    await page.getByRole("button", { name: "Tema escuro" }).click();
    await expect(page.getByRole("button", { name: "Tema escuro" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(erros.filter((e) => !/localStorage|bloqueado/.test(e))).toEqual([]);
  });

  for (const tamanho of [
    { nome: "1024x768", largura: 1024, altura: 768 },
    { nome: "1280x720", largura: 1280, altura: 720 },
    { nome: "1920x1080", largura: 1920, altura: 1080 },
  ]) {
    test(`sem rolagem horizontal e colunas certas em ${tamanho.nome}`, async ({ page }) => {
      await page.setViewportSize({ width: tamanho.largura, height: tamanho.altura });
      await entrar(page);
      const { a } = await prepararCenario(page);
      await iniciarTurno(page);
      await expect(cartao(page, a)).toBeVisible();
      const fila = page.getByTestId("fila");
      const planta = page.getByTestId("planta-espaco");
      const direita = page.getByTestId("painel-direita");

      await semRolagemHorizontal(page);
      const caixaFila = (await fila.boundingBox())!;
      const caixaPlanta = (await planta.boundingBox())!;
      expect(caixaFila.x).toBe(0);
      expect(caixaPlanta.x).toBeGreaterThan(caixaFila.x + caixaFila.width - 1);

      // a página nunca rola: só as colunas rolam por dentro
      const rolagemDaPagina = await page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
      );
      expect(rolagemDaPagina).toBeLessThanOrEqual(0);

      if (tamanho.largura >= 1280) {
        // três colunas lado a lado
        const caixaDireita = (await direita.boundingBox())!;
        await expect(direita).toBeVisible();
        expect(caixaDireita.x).toBeGreaterThanOrEqual(caixaPlanta.x + caixaPlanta.width - 1);
        expect(caixaDireita.x + caixaDireita.width).toBeLessThanOrEqual(tamanho.largura + 1);
        await expect(page.getByTestId("resumo-turno")).toBeVisible();
        await cartao(page, a).click();
        await expect(page.getByTestId("detalhe-pedido")).toBeVisible();
        await expect(fila).toBeVisible();
      } else {
        // tablet deitado: o detalhe abre POR CIMA e a fila continua à vista
        await expect(direita).toHaveAttribute("data-aberto", "false");
        await expect(direita).toBeHidden();
        await cartao(page, a).click();
        await expect(direita).toHaveAttribute("data-aberto", "true");
        await expect(page.getByTestId("detalhe-pedido")).toBeVisible();
        await expect(fila).toBeVisible();
        await expect(cartao(page, a)).toBeVisible();
        const caixaDetalhe = (await direita.boundingBox())!;
        expect(caixaDetalhe.x + caixaDetalhe.width).toBeLessThanOrEqual(tamanho.largura + 1);
        expect(caixaDetalhe.x).toBeGreaterThan(caixaFila.width - 1); // não cobre a fila
        await capturar(page, `s1-tablet-detalhe`);
        await page.getByTestId("fechar-painel-lateral").click();
        await expect(direita).toBeHidden();
      }
      await capturar(page, `s1-${tamanho.nome}`);

      // as outras telas também cabem
      await irPara(page, "Mesas");
      await expect(page.getByTestId("grade-de-mesas")).toBeVisible();
      await semRolagemHorizontal(page);
      await page.locator('[data-testid="mesa"][data-numero="9"]').click();
      await expect(page.getByTestId("comanda")).toBeVisible();
      await semRolagemHorizontal(page);
      await capturar(page, `s2-${tamanho.nome}`);
      await irPara(page, "Histórico");
      await expect(page.getByTestId("tela-historico")).toBeVisible();
      await semRolagemHorizontal(page);
    });
  }

  test("o número da mesa no cartão é grande (28 a 32 px, peso 800) e os alvos são de 48 px", async ({
    page,
  }) => {
    await entrarEIniciar(page);
    const id = await pedidoPeloSite(page, 9);
    await expect(cartao(page, id)).toBeVisible();
    const numero = cartao(page, id).getByText("MESA 9");
    const estilo = await numero.evaluate((el) => {
      const e = getComputedStyle(el);
      return { tamanho: parseFloat(e.fontSize), peso: e.fontWeight };
    });
    expect(estilo.tamanho).toBeGreaterThanOrEqual(28);
    expect(estilo.tamanho).toBeLessThanOrEqual(32);
    expect(estilo.peso).toBe("800");
    await cartao(page, id).click();
    const botao = await page.getByTestId("avancar").boundingBox();
    expect(botao!.height).toBeGreaterThanOrEqual(64); // botão principal de 64 px
    const foto = await page.getByTestId("detalhe-bebida").locator("div").first().boundingBox();
    expect(Math.round(foto!.width)).toBe(72); // foto de 72 px
  });
});
