import { defineConfig, devices } from "@playwright/test";

/**
 * Testes ponta a ponta (celular): `npm run test:e2e`.
 *
 * EXIGE o Supabase local no ar com o seed (`npm run db:start && npm run db:reset`): sem ele, o teste
 * para logo no começo, com a instrução (e2e/global-setup.ts). Faz o build e sobe o app sozinho
 * (`next build` + `next start` na porta 3100), por isso NÃO pode haver um `next dev` rodando nesta pasta.
 *
 * O painel do balcão (e2e/painel.spec.ts), a gestão do cardápio (e2e/gestao.spec.ts), a Equipe e as Configurações do dono (e2e/donos.spec.ts, a mesma história da prévia, com o GoTrue de verdade) e os testes de falha da seção 16.4 (e2e/falhas-16-4.spec.ts, que
 * abrem o celular do cliente num segundo contexto) rodam num projeto de computador (1280 x 800).
 *
 * Dois celulares emulados no Chromium (só o Chromium é instalado: `npx playwright install chromium`):
 * Pixel 7 (Android) e iPhone 13 (tela e agente de usuário do iPhone, mas motor Chromium: não prova o
 * Safari de verdade; isso é do teste em aparelho real da seção 16.1 da preparação).
 */
const PORT = 3100;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.resultados",
  globalSetup: "./e2e/global-setup.ts",
  // Um de cada vez: os testes mexem no mesmo banco (um deles marca uma bebida como esgotada).
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  },
  projects: [
    // O painel do balcão roda em computador (1280 x 720 no mínimo): só o painel.spec e o falhas-16-4.spec usam este projeto.
    {
      name: "balcao-desktop",
      testMatch: /(painel|falhas-16-4|gestao|donos)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "pixel-7",
      // previa.spec e previa-rede.spec são da prévia sem Docker: têm configs e servidores próprios (npm run test:previa).
      testIgnore: /(painel|falhas-16-4|gestao|donos|estatisticas|previa(-rede)?)\.spec\.ts/,
      use: { ...devices["Pixel 7"] },
    },
    {
      name: "iphone-13",
      testIgnore: /(painel|falhas-16-4|gestao|donos|estatisticas|previa(-rede)?)\.spec\.ts/,
      // devices["iPhone 13"] pede o WebKit; aqui o motor é o Chromium com a tela e o agente do iPhone.
      use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" },
    },
  ],
  webServer: {
    command: `npm run build && npx next start -p ${PORT}`,
    url: BASE_URL,
    timeout: 600_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  },
});
