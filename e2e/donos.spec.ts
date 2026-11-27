import {
  expect,
  test,
  devices,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { painelVivo } from "../tests/apoio/painel-vivo";
import { pedidoNoCelular } from "./gestao-apoio";
import { BALCAO, DONO } from "./painel-apoio";

/**
 * Equipe e Configurações do dono (etapa 5, CP2). A MESMA história roda na PRÉVIA sem Docker (`npm run test:previa`,
 * projeto "previa") e com o Supabase local de verdade e o app de produção (`npm run test:e2e`, projeto
 * "balcao-desktop": o GoTrue real cria a conta e troca a senha). O que muda entre os dois fica em `ambiente`
 * (como o dono entra, de onde vem o endereço da mesa e a limpeza). Em ordem:
 *
 *   o funcionário é barrado em /dono/equipe e /dono/configuracoes (e nem vê "Mais") -> o dono abre Equipe pelo
 *   menu Mais (nada de "em breve"), cria a conta de uma funcionária, VÊ A SENHA PROVISÓRIA UMA VEZ (Copiar;
 *   some ao fechar e ao recarregar), e-mail repetido é recusado, a funcionária entra com a senha e não
 *   abre /dono -> "Gerar nova senha": a antiga deixa de valer e a nova entra -> o dono muda o papel
 *   (dono e de volta) -> DESATIVA: a sessão que já estava aberta é barrada na próxima carga e a pessoa não
 *   entra mais; ativa de novo e ela volta -> o dono não vê "Desativar" na própria conta ->
 *   Configurações: validação, e o balcão aberto em OUTRA aba se atualiza sozinho (modo simples: um clique
 *   entrega) -> nome do bar novo na barra.
 *
 * As senhas e e-mails são de mentira (dados fictícios, só locais). No Docker as contas criadas aqui são
 * apagadas no fim e as configurações voltam ao padrão do seed.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

const baseDe = (url: string | undefined) => url ?? "http://127.0.0.1:3200";
const FORMATO_DA_SENHA = /^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/;
const SUFIXO = String(Date.now() % 1_000_000);
const EMAIL_NOVO = `maria.atendente.${SUFIXO}@vieiras.test`;
const MESA_DO_PEDIDO = 8;

/** O que muda entre a prévia (sem Docker) e o Supabase local (Docker). */
type Ambiente = {
  docker: boolean;
  entrarComoDono(page: Page): Promise<void>;
  urlDaMesa(page: Page): Promise<string>;
  limpar(): Promise<void>;
};

let base = "";
let ambiente: Ambiente;
let dono: BrowserContext;
let paginaDoDono: Page;

async function montarAmbiente(projeto: string): Promise<Ambiente> {
  if (projeto === "previa") {
    return {
      docker: false,
      async entrarComoDono(page) {
        await page.goto("/__previa");
        await Promise.all([
          page.waitForURL("**/dono"),
          page.getByRole("button", { name: "Entrar como dono" }).click(),
        ]);
      },
      async urlDaMesa(page) {
        await page.goto("/__previa");
        const href = await page
          .getByRole("link", { name: "Mesa 1", exact: true })
          .getAttribute("href");
        return href!;
      },
      async limpar() {},
    };
  }
  // Docker: o módulo do ambiente lê o .env.local, então só é carregado aqui
  const { supabaseLocal, carregarDados, limparPedidos } = await import("./ambiente");
  const { admin } = supabaseLocal();
  const dados = await carregarDados(admin);
  const limpar = async () => {
    await limparPedidos(admin, dados.restaurantId, [MESA_DO_PEDIDO]);
    await painelVivo(admin);
  };
  await limpar();
  return {
    docker: true,
    async entrarComoDono(page) {
      await entrarPeloFormulario(page, DONO.email, DONO.password, "/dono");
      await page.waitForURL((u) => u.pathname === "/dono");
    },
    async urlDaMesa() {
      return `/m/${dados.tokens[MESA_DO_PEDIDO]}`;
    },
    async limpar() {
      await limpar();
      // as contas criadas pelo teste saem do Auth (o perfil vai junto) e as configurações voltam ao seed
      const lista = await admin.auth.admin.listUsers({ perPage: 200 });
      for (const u of lista.data?.users ?? []) {
        if (u.email === EMAIL_NOVO) await admin.auth.admin.deleteUser(u.id);
      }
      await admin
        .from("restaurants")
        .update({
          name: "Vieiras",
          business_day_cutoff: "05:00",
          warn_after_s: 180,
          late_after_s: 360,
          simple_mode: false,
          staff_can_manage_menu: false,
          staff_menu_access_until: null,
          staff_can_manage_tables_qr: false,
          staff_tables_qr_access_until: null,
        })
        .eq("id", dados.restaurantId);
    },
  };
}

async function novoContexto(browser: Browser, permissoes: string[] = []) {
  return browser.newContext({ baseURL: base, locale: "pt-BR", permissions: permissoes });
}

async function entrarPeloFormulario(page: Page, email: string, senha: string, ir = "/balcao") {
  await page.goto(`/entrar?next=${ir}`);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();
}

async function irPeloMais(page: Page, item: "Equipe" | "Configurações") {
  await page.getByTestId("abrir-mais").click();
  await page.getByTestId("menu-mais").getByRole("link", { name: item }).click();
}

async function iniciarTurno(page: Page) {
  await page.getByTestId("iniciar-turno").click();
  await expect(page.getByRole("heading", { name: "Ouviu o som?" })).toBeVisible();
  await page.getByRole("button", { name: "Sim, ouvi" }).click();
  await expect(page.getByTestId("barra-balcao")).toBeVisible();
}

const conta = (page: Page, email: string) =>
  page.locator(`[data-testid="conta"][data-email="${email}"]`);

test.afterAll(async () => {
  await dono?.close();
  await ambiente?.limpar();
});

test("o funcionário é barrado em Equipe e Configurações, e o dono entra", async ({
  browser,
  page,
}, info) => {
  base = baseDe(info.project.use.baseURL);
  ambiente = await montarAmbiente(info.project.name);

  if (!ambiente.docker) {
    // prévia: restaurar, para começar da semente
    await page.goto("/__previa");
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Restaurar dados" }).click();
    await expect(page.getByTestId("total-pedidos")).toHaveText("0");
  }

  const ctxFuncionario = await novoContexto(browser);
  const func = await ctxFuncionario.newPage();
  await entrarPeloFormulario(func, BALCAO.email, BALCAO.password);
  await func.waitForURL((u) => u.pathname === "/balcao");
  for (const caminho of ["/dono/equipe", "/dono/configuracoes"]) {
    const resposta = await func.goto(caminho);
    expect(resposta?.status(), caminho).toBe(403);
    await expect(func.getByText("Acesso negado").first()).toBeVisible();
  }
  await func.goto("/balcao");
  await expect(func.getByTestId("abrir-mais")).toHaveCount(0);
  await ctxFuncionario.close();

  // o dono (a conta de teste do seed) entra
  dono = await novoContexto(browser, ["clipboard-read", "clipboard-write"]);
  paginaDoDono = await dono.newPage();
  await ambiente.entrarComoDono(paginaDoDono);
});

test("Equipe e Configurações são links normais no menu Mais (nada de 'em breve')", async () => {
  const p = paginaDoDono;
  await p.getByTestId("abrir-mais").click();
  const menu = p.getByTestId("menu-mais");
  await expect(menu.getByTestId("item-em-breve")).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Equipe" })).toHaveAttribute("href", "/dono/equipe");
  await expect(menu.getByRole("link", { name: "Configurações" })).toHaveAttribute(
    "href",
    "/dono/configuracoes",
  );
  await menu.getByRole("link", { name: "Equipe" }).click();
  await p.waitForURL("**/dono/equipe");
  await expect(p.getByRole("heading", { level: 1, name: "Equipe" })).toBeVisible();
  // o item da página aberta fica marcado no menu
  await p.getByTestId("abrir-mais").click();
  await expect(p.getByTestId("menu-mais").getByRole("link", { name: "Equipe" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await p.keyboard.press("Escape");
});

test("o dono cria a conta, vê a senha provisória uma vez e a pessoa entra com ela", async ({
  browser,
}) => {
  const p = paginaDoDono;
  await expect(p.getByTestId("tela-equipe")).toContainText(
    "conta “Balcão” só para o computador do balcão",
  );
  // as duas contas do seed, com e-mail, papel e situação
  const quantas = await p.getByTestId("conta").count();
  expect(quantas).toBeGreaterThanOrEqual(2);
  const eu = conta(p, "dono@vieiras.test");
  await expect(eu.getByTestId("conta-papel")).toHaveText("Dono");
  await expect(eu.getByTestId("conta-situacao")).toHaveText("Ativa");
  await expect(eu).toContainText("(você)");
  // o dono não vê "Desativar" nem "Tornar funcionário" na própria conta
  await expect(eu.getByTestId("desativar")).toHaveCount(0);
  await expect(eu.getByTestId("mudar-papel")).toHaveCount(0);
  await expect(eu).toContainText("peça a outro dono");
  const balcao = conta(p, BALCAO.email);
  await expect(balcao.getByTestId("conta-papel")).toHaveText("Funcionário");

  // validação no formulário, ao lado do campo
  await p.getByTestId("nova-conta").click();
  const form = p.getByTestId("formulario-nova-conta");
  await form.getByTestId("criar-conta").click();
  await expect(form.getByText("Escreva o nome da pessoa.")).toBeVisible();
  await expect(form.getByText("Confira o e-mail.")).toBeVisible();
  await form.getByLabel("Nome", { exact: true }).fill("Maria Atendente");
  await form.getByLabel("E-mail").fill("maria-sem-arroba");
  await form.getByTestId("criar-conta").click();
  await expect(form.getByText("Confira o e-mail.")).toBeVisible();
  await expect(p.getByTestId("quadro-da-senha")).toHaveCount(0);

  // e-mail repetido (a conta do balcão do seed): mensagem clara
  await form.getByLabel("E-mail").fill(BALCAO.email.toUpperCase());
  await form.getByTestId("criar-conta").click();
  await expect(p.getByTestId("aviso-equipe")).toHaveText("Já existe uma conta com este e-mail.");
  await expect(p.getByTestId("conta")).toHaveCount(quantas);

  // criar de verdade
  await form.getByLabel("E-mail").fill(EMAIL_NOVO);
  await form.getByRole("radio", { name: /Funcionário/ }).check();
  await form.getByTestId("criar-conta").click();
  const quadro = p.getByTestId("quadro-da-senha");
  await expect(quadro).toBeVisible();
  await expect(p.getByTestId("formulario-nova-conta")).toHaveCount(0);
  await expect(quadro).toContainText("Maria Atendente");
  await expect(quadro.getByTestId("senha-email")).toHaveText(EMAIL_NOVO);
  await expect(quadro).toContainText("Esta senha aparece só agora");
  const senha1 = (await quadro.getByTestId("senha-provisoria").innerText()).trim();
  expect(senha1).toMatch(FORMATO_DA_SENHA);
  await expect(p.getByTestId("conta")).toHaveCount(quantas + 1);
  const maria = conta(p, EMAIL_NOVO);
  await expect(maria.getByTestId("conta-papel")).toHaveText("Funcionário");
  await expect(maria.getByTestId("conta-situacao")).toHaveText("Ativa");

  // Copiar
  await quadro.getByTestId("copiar-senha").click();
  await expect(quadro.getByTestId("estado-da-copia")).toHaveText("Senha copiada.");
  expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(senha1);

  // não aparece de novo: fechar apaga, e recarregar também
  await quadro.getByTestId("fechar-senha").click();
  await expect(p.getByTestId("quadro-da-senha")).toHaveCount(0);
  await p.reload();
  await expect(p.getByTestId("conta")).toHaveCount(quantas + 1);
  await expect(p.getByTestId("quadro-da-senha")).toHaveCount(0);
  expect(await p.content()).not.toContain(senha1);

  // a funcionária entra com a senha provisória (e é só funcionária: /dono é 403)
  const ctxMaria = await novoContexto(browser);
  const m = await ctxMaria.newPage();
  await entrarPeloFormulario(m, EMAIL_NOVO, senha1);
  await m.waitForURL((u) => u.pathname === "/balcao");
  await expect(m.getByTestId("iniciar-turno")).toBeVisible();
  expect((await m.goto("/dono/equipe"))?.status()).toBe(403);
  await expect(m.getByTestId("abrir-mais")).toHaveCount(0);
  await m.goto("/balcao");
  await iniciarTurno(m);

  // ---- nova senha provisória: a antiga deixa de valer, a nova entra ------------------------
  await maria.getByTestId("gerar-senha").click();
  await expect(p.getByTestId("confirmar-nova-senha")).toBeVisible();
  await p.getByTestId("confirmar-nova-senha-confirmar").click();
  await expect(quadro).toBeVisible();
  await expect(quadro).toContainText("Nova senha: Maria Atendente");
  const senha2 = (await quadro.getByTestId("senha-provisoria").innerText()).trim();
  expect(senha2).toMatch(FORMATO_DA_SENHA);
  expect(senha2).not.toBe(senha1);
  await quadro.getByTestId("fechar-senha").click();

  const ctxOutro = await novoContexto(browser);
  const o = await ctxOutro.newPage();
  await entrarPeloFormulario(o, EMAIL_NOVO, senha1);
  await expect(o.getByText("E-mail ou senha incorretos.")).toBeVisible();
  await entrarPeloFormulario(o, EMAIL_NOVO, senha2);
  await o.waitForURL((u) => u.pathname === "/balcao");
  await ctxOutro.close();

  // ---- papel: tornar dono e voltar --------------------------------------------------------
  await maria.getByTestId("mudar-papel").click();
  await expect(p.getByTestId("confirmar-mudar-papel")).toContainText(
    "Tornar Maria Atendente dono?",
  );
  await p.getByTestId("confirmar-mudar-papel-confirmar").click();
  await expect(maria.getByTestId("conta-papel")).toHaveText("Dono");
  await expect(p.getByTestId("aviso-equipe")).toHaveText("Maria Atendente agora é dono.");
  await maria.getByTestId("mudar-papel").click();
  await p.getByTestId("confirmar-mudar-papel-confirmar").click();
  await expect(maria.getByTestId("conta-papel")).toHaveText("Funcionário");

  // ---- desativar: a sessão que já estava aberta é barrada na próxima carga -----------------
  await maria.getByTestId("desativar").click();
  await expect(p.getByTestId("confirmar-desativar-conta")).toContainText(
    "Desativar a conta de Maria Atendente?",
  );
  await p.getByTestId("confirmar-desativar-conta-confirmar").click();
  await expect(maria.getByTestId("conta-situacao")).toHaveText("Desativada");
  await expect(maria.getByTestId("ativar")).toBeVisible();
  await expect(maria.getByTestId("desativar")).toHaveCount(0);

  // o painel que a pessoa já tinha aberto percebe sozinho na próxima releitura (até uns 20 s) e manda entrar de novo
  await expect(m).toHaveURL(/\/entrar/, { timeout: 45_000 });
  // e quem recarrega ou abre o painel de novo é barrado com o aviso certo
  await m.goto("/balcao");
  await expect(m).toHaveURL(/\/entrar\?motivo=desativada/);
  await expect(
    m.getByText("Sua conta está desativada. Fale com o dono do restaurante."),
  ).toBeVisible();
  // e entrar de novo também não funciona
  await entrarPeloFormulario(m, EMAIL_NOVO, senha2);
  await expect(
    m.getByText("Sua conta está desativada. Fale com o dono do restaurante."),
  ).toBeVisible();
  await expect(m).toHaveURL(/\/entrar/);

  // ---- ativar de novo: ela volta ----------------------------------------------------------
  await maria.getByTestId("ativar").click();
  await expect(maria.getByTestId("conta-situacao")).toHaveText("Ativa");
  await entrarPeloFormulario(m, EMAIL_NOVO, senha2);
  await m.waitForURL((u) => u.pathname === "/balcao");
  await expect(m.getByTestId("iniciar-turno")).toBeVisible();
  await ctxMaria.close();
});

test("delegação temporária em /dono/equipe: funcionário sem delegação leva 403, marca Esgotado no HUD, ganha acesso ao liberar e perde ao bloquear", async ({
  browser,
}) => {
  const p = paginaDoDono;
  await p.goto("/dono/equipe");
  const secao = p.getByTestId("secao-delegacao");
  await expect(secao).toBeVisible();
  await expect(secao.getByTestId("status-delegacao-menu")).toHaveText("Bloqueado (padrão)");
  await expect(secao.getByTestId("status-delegacao-tables_qr")).toHaveText("Bloqueado (padrão)");

  const ctxFunc = await novoContexto(browser);
  const func = await ctxFunc.newPage();
  try {
    await entrarPeloFormulario(func, BALCAO.email, BALCAO.password);
    await func.waitForURL((u) => u.pathname === "/balcao");
    await expect(func.getByTestId("iniciar-turno")).toBeVisible();
    await iniciarTurno(func);

    const nav = func.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("link")).toHaveText(["Pedidos", "Mesas", "Histórico"]);

    // Esgotados no HUD continua liberado para o funcionário sem delegação
    await func.getByTestId("abrir-esgotados").click();
    const folhaEsg = func.getByTestId("folha-esgotados");
    await expect(folhaEsg).toBeVisible();
    await folhaEsg.getByTestId("busca-esgotados").fill("brahma 600");
    const sw = folhaEsg.getByRole("switch", { name: "Brahma 600 ml" });
    await sw.click();
    await expect(folhaEsg.getByTestId("aviso-esgotados")).toHaveText(
      "Brahma 600 ml marcada como esgotada.",
    );
    await sw.click();
    await expect(folhaEsg.getByTestId("aviso-esgotados")).toHaveText(
      "Brahma 600 ml disponível de novo.",
    );
    await func.keyboard.press("Escape");

    for (const rota of [
      "/gestao/cardapio",
      "/gestao/mesas",
      "/gestao/mesas/qr",
      "/gestao/funcionamento",
    ]) {
      expect((await func.goto(rota))?.status(), rota).toBe(403);
      await expect(func.getByText("Acesso negado").first()).toBeVisible();
    }

    // Dono libera Cardápio por 1h e Mesas e QR até desligar
    await secao.getByTestId("liberar-1h-menu").click();
    await expect(p.getByTestId("aviso-delegacao")).toHaveText(
      "Edição do cardápio liberada para o balcão por 1 hora.",
    );
    await expect(secao.getByTestId("status-delegacao-menu")).toHaveText("Liberado");
    await expect(secao.getByTestId("prazo-delegacao-menu")).toContainText("Liberado até");

    await secao.getByTestId("liberar-continuo-tables_qr").click();
    await expect(p.getByTestId("aviso-delegacao")).toHaveText(
      "Mesas e QR liberados para o balcão até você desligar.",
    );
    await expect(secao.getByTestId("status-delegacao-tables_qr")).toHaveText("Liberado");
    await expect(secao.getByTestId("prazo-delegacao-tables_qr")).toHaveText(
      "Liberado até você desligar",
    );

    // Funcionário entra agora em Cardápio e Mesas e QR; Funcionamento segue 403
    await func.goto("/gestao/cardapio");
    await iniciarTurno(func);
    await expect(func.getByTestId("tela-cardapio")).toBeVisible();
    await expect(nav.getByRole("link")).toHaveText([
      "Pedidos",
      "Mesas",
      "Cardápio",
      "Histórico",
      "Mesas e QR",
    ]);
    await nav.getByRole("link", { name: "Mesas e QR" }).click();
    await expect(func.getByTestId("tela-mesas-da-gestao")).toBeVisible();
    await nav.getByRole("link", { name: "Cardápio" }).click();
    await expect(func.getByTestId("tela-cardapio")).toBeVisible();

    // Dono revoga com a tela aberta no funcionário: aviso imediato + 403 na próxima carga
    await secao.getByTestId("bloquear-delegacao-menu").click();
    await expect(p.getByTestId("aviso-delegacao")).toHaveText(
      "Edição do cardápio bloqueada para o balcão.",
    );
    await expect(secao.getByTestId("status-delegacao-menu")).toHaveText("Bloqueado (padrão)");

    await expect(func.getByTestId("acesso-revogado-cardapio")).toBeVisible({ timeout: 15_000 });
    await expect(func.getByTestId("acesso-revogado-cardapio")).toContainText(
      "Acesso ao cardápio encerrado",
    );
    expect((await func.goto("/gestao/cardapio"))?.status()).toBe(403);

    await secao.getByTestId("bloquear-delegacao-tables_qr").click();
    await expect(secao.getByTestId("status-delegacao-tables_qr")).toHaveText("Bloqueado (padrão)");
    expect((await func.goto("/gestao/mesas"))?.status()).toBe(403);
  } finally {
    await ctxFunc.close();
  }
});

test("Configurações: valida, salva, e o balcão aberto em outra aba se atualiza sozinho (modo simples)", async ({
  browser,
}) => {
  const p = paginaDoDono;

  // o balcão do dono, numa outra aba, entra direto (sem S0) e ativa "Atender como balcão"
  const balcao = await dono.newPage();
  await balcao.goto("/balcao");
  await expect(balcao.getByTestId("iniciar-turno")).toHaveCount(0);
  await expect(balcao.getByTestId("abrir-som")).toHaveCount(0);
  await expect(balcao.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 15_000,
  });
  await balcao.getByTestId("abrir-assumir-balcao").click();
  await expect(balcao.getByTestId("folha-assumir-balcao")).toBeVisible();
  await balcao.getByTestId("confirmar-assumir-balcao").click();
  await expect(balcao.getByTestId("faixa-dono-atendendo")).toBeVisible();
  await expect(balcao.getByTestId("abrir-som")).toBeVisible();
  const href = await ambiente.urlDaMesa(p);
  const celular = await browser.newContext({
    ...devices["Pixel 7"],
    baseURL: base,
    locale: "pt-BR",
  });
  const telefone = await celular.newPage();
  await pedidoNoCelular(telefone, href, "Brahma 600 ml");
  const cartao = balcao.getByTestId("pedido");
  await expect(cartao).toHaveCount(1, { timeout: 10_000 });
  await cartao.first().click();
  await expect(balcao.getByTestId("avancar")).toHaveText("Começar preparo");

  // Configurações pelo menu Mais
  await p.goto("/dono");
  await irPeloMais(p, "Configurações");
  await p.waitForURL("**/dono/configuracoes");
  const tela = p.getByTestId("tela-configuracoes");
  await expect(tela.getByRole("heading", { level: 1, name: "Configurações" })).toBeVisible();
  await expect(tela.getByLabel("Nome", { exact: true })).toHaveValue("Vieiras");
  await expect(tela.getByTestId("campo-virada")).toHaveValue("05:00");
  await expect(tela.getByLabel("Atenção depois de (minutos)")).toHaveValue("3");
  await expect(tela.getByLabel("Atrasado depois de (minutos)")).toHaveValue("6");
  await expect(tela.getByTestId("interruptor-modo-simples")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(tela).toContainText("um clique leva o pedido de NOVO direto para ENTREGUE");
  // links para o que mora em outro lugar
  await expect(tela.getByTestId("link-funcionamento")).toHaveAttribute(
    "href",
    "/gestao/funcionamento",
  );
  await expect(tela.getByTestId("link-aviso")).toHaveAttribute("href", "/gestao/cardapio");
  // nada mudou: Salvar desligado
  await expect(tela.getByTestId("salvar-configuracoes")).toBeDisabled();

  // validação: o atraso tem que ser maior que a atenção; nome vazio; número que não é número
  await tela.getByLabel("Atenção depois de (minutos)").fill("5");
  await tela.getByLabel("Atrasado depois de (minutos)").fill("5");
  await tela.getByTestId("salvar-configuracoes").click();
  await expect(
    tela.getByText("O tempo de atraso precisa ser maior que o de atenção.").first(),
  ).toBeVisible();
  await tela.getByLabel("Atrasado depois de (minutos)").fill("abc");
  await tela.getByLabel("Nome", { exact: true }).fill("   ");
  await tela.getByTestId("salvar-configuracoes").click();
  await expect(tela.getByText("Escreva só números, em minutos.")).toBeVisible();
  await expect(tela.getByText("Escreva o nome do bar.")).toBeVisible();
  await expect(tela.getByTestId("estado-configuracoes")).toHaveText(
    "Confira os campos marcados em vermelho.",
  );
  // nada foi salvo: o balcão continua com "Começar preparo"
  await expect(balcao.getByTestId("avancar")).toHaveText("Começar preparo");

  // salvar de verdade
  await tela.getByLabel("Nome", { exact: true }).fill("Bar do Vieira");
  await tela.getByLabel("Atenção depois de (minutos)").fill("2");
  await tela.getByLabel("Atrasado depois de (minutos)").fill("4");
  await tela.getByTestId("campo-virada").selectOption("04:00");
  await expect(tela.getByTestId("frase-da-virada")).toContainText("até as 04:00");
  await tela.getByTestId("interruptor-modo-simples").click();
  await expect(tela.getByTestId("interruptor-modo-simples")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await tela.getByTestId("salvar-configuracoes").click();
  await expect(tela.getByTestId("estado-configuracoes")).toContainText("Configurações salvas");
  await expect(tela.getByTestId("salvar-configuracoes")).toBeDisabled();

  // o balcão, SEM recarregar, ganha o modo simples: um clique entrega
  await expect(balcao.getByTestId("avancar")).toHaveText("Marcar como entregue", {
    timeout: 8_000,
  });
  await balcao.getByTestId("avancar").click();
  await expect(balcao.getByTestId("aviso-acao")).toContainText("Pedido entregue.");
  await expect(balcao.getByTestId("aviso-acao-botao")).toHaveText("Desfazer");
  await expect(balcao.getByTestId("pedido")).toHaveCount(0, { timeout: 5_000 });
  await balcao.getByTestId("parar-de-atender").click();
  await expect(balcao.getByTestId("abrir-som")).toHaveCount(0);
  await celular.close();

  // recarregar: o que foi salvo está lá, e o nome novo aparece na barra do topo
  await p.reload();
  await expect(p.getByTestId("tela-configuracoes").getByLabel("Nome", { exact: true })).toHaveValue(
    "Bar do Vieira",
  );
  await expect(p.getByTestId("campo-virada")).toHaveValue("04:00");
  await expect(p.getByLabel("Atenção depois de (minutos)")).toHaveValue("2");
  await expect(p.getByLabel("Atrasado depois de (minutos)")).toHaveValue("4");
  await expect(p.getByTestId("interruptor-modo-simples")).toHaveAttribute("aria-checked", "true");
  await expect(p.getByRole("banner").getByText("Bar do Vieira")).toBeVisible();

  // volta ao padrão (modo simples desligado)
  await p.getByTestId("interruptor-modo-simples").click();
  await p.getByTestId("salvar-configuracoes").click();
  await expect(p.getByTestId("estado-configuracoes")).toContainText("Configurações salvas");
  await balcao.close();
});
