import { expect, type BrowserContext, type Page } from "@playwright/test";

/**
 * Ajudantes do painel do balcão compartilhados pelas suítes `painel.spec.ts` e `falhas-16-4.spec.ts`
 * (tudo que não depende do banco: login, iniciar turno, som contado e cartões da fila).
 */
export const BALCAO = { email: "balcao@vieiras.test", password: "N4m7Ug7vAf8vepQ5" };
export const DONO = { email: "dono@vieiras.test", password: "sXr4SKNC8vekEK63" };

/** Conta os osciladores que o Web Audio criou: pedido novo = 2 por toque, chamado = 1. */
export async function instrumentarAudio(
  context: BrowserContext,
  opcoes: { bloqueado?: boolean } = {},
) {
  await context.addInitScript((bloqueado) => {
    const w = window as unknown as {
      __sons: { osciladores: number };
      AudioContext: typeof AudioContext;
    };
    w.__sons = { osciladores: 0 };
    const Original = w.AudioContext;
    w.AudioContext = class extends Original {
      createOscillator() {
        w.__sons.osciladores++;
        return super.createOscillator();
      }
      // som bloqueado: o navegador nunca libera o contexto
      get state() {
        return bloqueado ? ("suspended" as AudioContextState) : super.state;
      }
      resume() {
        return bloqueado ? Promise.resolve() : super.resume();
      }
    };
  }, opcoes.bloqueado ?? false);
}

export const osciladores = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __sons: { osciladores: number } }).__sons.osciladores,
  );

/** Login. Para funcionário termina na S0 (iniciar turno); para dono entra direto na casca. */
export async function entrar(page: Page, conta = BALCAO, ir = "/balcao") {
  await page.goto(`/entrar?next=${encodeURIComponent(ir)}`);
  await page.getByLabel("E-mail").fill(conta.email);
  await page.getByLabel("Senha").fill(conta.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(`**${ir}`);
  if (conta.email === DONO.email) {
    await expect(page.getByTestId("barra-balcao")).toBeVisible();
    await expect(page.getByTestId("iniciar-turno")).toHaveCount(0);
  } else {
    await expect(page.getByTestId("iniciar-turno")).toBeVisible();
  }
}

export const conectado = (page: Page) =>
  expect(page.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 20_000,
  });

/** S0 inteira: iniciar turno, "Ouviu o som?", "Sim, ouvi". Termina no painel. */
export async function iniciarTurno(page: Page) {
  await conectado(page);
  await page.getByTestId("iniciar-turno").click();
  await expect(page.getByRole("heading", { name: "Ouviu o som?" })).toBeVisible();
  await page.getByRole("button", { name: "Sim, ouvi" }).click();
  await expect(page.getByTestId("planta-espaco")).toBeVisible();
  await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
}

/** Dono ativa "Atender como balcão" (pela faixa offline ou pelo resumo em /balcao). */
export async function assumirBalcaoComoDono(page: Page) {
  await conectado(page);
  const pelaFaixa = page.getByTestId("abrir-assumir-balcao-faixa");
  if ((await pelaFaixa.count()) > 0 && (await pelaFaixa.isVisible())) {
    await pelaFaixa.click();
  } else {
    await page.getByTestId("abrir-assumir-balcao").click();
  }
  await expect(page.getByTestId("folha-assumir-balcao")).toBeVisible();
  await page.getByTestId("confirmar-assumir-balcao").click();
  await expect(page.getByTestId("faixa-dono-atendendo")).toBeVisible();
  await expect(page.getByTestId("estado-som")).toHaveText("Som ligado");
}

export async function entrarEIniciar(page: Page) {
  await entrar(page);
  await iniciarTurno(page);
}

export const cartao = (page: Page, publicId: string) =>
  page.locator(`[data-testid="pedido"][data-public-id="${publicId}"]`);

export const aviso = (page: Page) => page.getByTestId("aviso-acao");
