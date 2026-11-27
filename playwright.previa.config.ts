import { defineConfig, devices } from "@playwright/test";

/**
 * Teste ponta a ponta da PRÉVIA LOCAL sem Docker: `npm run test:previa`.
 *
 * Sobe sozinho `npm run previa -- --restaurar` (banco PGlite novo numa pasta própria, `.local/previa-teste`,
 * em portas próprias), então NÃO usa o Docker, NÃO usa o .env.local e NÃO mexe nos dados da prévia que
 * a pessoa abre no dia a dia. Não pode haver outro `next dev` rodando nesta pasta (o Next só deixa um).
 *
 * Roda só `e2e/previa.spec.ts`, `e2e/estatisticas.spec.ts` (D1) e `e2e/donos.spec.ts` (D2 Equipe e D3 Configurações, etapa 5). Os testes de Docker (`npm run test:e2e`) continuam como estavam.
 */
const PORTA_APP = 3200;
const PORTA_SUPABASE = 54339;
const BASE_URL = `http://127.0.0.1:${PORTA_APP}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: /(previa|estatisticas|donos)\.spec\.ts/,
  outputDir: "e2e/.resultados",
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: "previa" }],
  webServer: {
    command: "npm run previa -- --restaurar --sem-navegador",
    url: `${BASE_URL}/__previa`,
    timeout: 360_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PREVIA_DADOS: ".local/previa-teste",
      PREVIA_PORTA_APP: String(PORTA_APP),
      PREVIA_PORTA_SUPABASE: String(PORTA_SUPABASE),
    },
  },
});
