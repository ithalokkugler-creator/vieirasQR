import { expect, test, devices } from "@playwright/test";
import { descobrirIpRede } from "../scripts/previa/rede.mts";

/**
 * Prévia local com `--rede` (veja playwright.previa-rede.config.ts): o app e o Supabase simulado
 * escutam no IP da rede local, não em 127.0.0.1. Prova que:
 *
 *   - o cardápio da mesa abre e envia um pedido pelo IP (como um celular no mesmo Wi-Fi);
 *   - o Realtime (WebSocket) funciona por esse IP: o painel mostra "Conectado" e o pedido chega rápido;
 *   - a página de controle (entrar como dono, restaurar dados) NÃO abre para quem não tem a chave
 *     que aparece no terminal, nem pelo app nem direto no servidor simulado;
 *   - nada escuta em 127.0.0.1.
 */

const IP = descobrirIpRede();
const CHAVE = "chave-de-teste-da-rede-0123456789"; // a mesma de playwright.previa-rede.config.ts
const PORTA_SUPABASE = 54349;

test.skip(!IP, "Este computador não tem endereço de rede local (Wi-Fi ou cabo): nada a testar.");

test("celular na rede: cardápio pelo IP, pedido, Realtime e controle protegido por chave", async ({
  browser,
  page,
  baseURL,
}) => {
  const base = baseURL!;
  expect(base).toBe(`http://${IP}:3300`);

  // nada escuta em 127.0.0.1 (só no IP da rede)
  await expect(
    fetch("http://127.0.0.1:3300/entrar", { signal: AbortSignal.timeout(4000) }),
  ).rejects.toThrow();

  // a página de controle recusa quem não tem a chave: pelo app e direto no servidor simulado
  const semChave = await fetch(`${base}/__previa`);
  expect(semChave.status).toBe(403);
  expect(await semChave.text()).toContain("--rede");
  const direto = await fetch(`http://${IP}:${PORTA_SUPABASE}/__previa`);
  expect(direto.status).toBe(403);
  const chaveErrada = await fetch(`${base}/__previa?chave=errada`);
  expect(chaveErrada.status).toBe(403);

  // com a chave (o endereço impresso no terminal), abre; os links das mesas usam o IP
  await page.goto(`/__previa?chave=${CHAVE}`);
  await expect(page.getByText("Prévia local · dados fictícios").first()).toBeVisible();
  const link = await page.getByRole("link", { name: "Mesa 1", exact: true }).getAttribute("href");
  expect(link).toMatch(new RegExp(`^http://${IP!.replaceAll(".", "\.")}:3300/m/[A-Za-z0-9]{12}$`));
  // o cookie da chave vale nas ações seguintes (sem ?chave= na URL)
  await page.goto("/__previa");
  await expect(page.getByRole("button", { name: "Entrar como balcão" })).toBeVisible();

  // balcão: um clique, iniciar turno; o WebSocket do Realtime abre pelo IP
  await page.getByRole("button", { name: "Entrar como balcão" }).click();
  await page.waitForURL("**/balcao");
  await page.getByTestId("iniciar-turno").click();
  await page.getByRole("button", { name: "Sim, ouvi" }).click();
  await expect(page.getByTestId("planta-espaco")).toBeVisible();
  await expect(page.getByTestId("estado-conexao").first()).toContainText("Conectado", {
    timeout: 15_000,
  });

  // "celular" abrindo o cardápio pelo IP
  const contexto = await browser.newContext({
    ...devices["Pixel 7"],
    baseURL: base,
    locale: "pt-BR",
  });
  const telefone = await contexto.newPage();
  await telefone.goto(link!);
  await expect(telefone.getByRole("heading", { level: 1 })).toHaveText("Vieiras");
  await expect(telefone.getByText("MESA 1", { exact: true })).toBeVisible();
  await telefone
    .locator('[data-tela="cardapio"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await telefone
    .getByRole("button", { name: "Adicionar Brahma 600 ml", exact: true })
    .first()
    .click();
  await telefone.getByRole("link", { name: /Ver meu pedido/ }).click();
  await telefone
    .locator('[data-tela="conferir"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
  await telefone.getByRole("button", { name: "ENVIAR PEDIDO" }).click();
  await expect(telefone).toHaveURL(/\/acompanhar\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(telefone.getByRole("heading", { name: "Pedido enviado!" })).toBeVisible();

  // o pedido chega ao painel pelo Realtime, em poucos segundos
  await expect(page.getByTestId("pedido")).toHaveCount(1, { timeout: 5_000 });
  await contexto.close();
});
