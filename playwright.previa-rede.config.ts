import { defineConfig, devices } from "@playwright/test";
import { descobrirIpRede } from "./scripts/previa/rede.mts";

/**
 * Prévia local com `--rede` (celular de verdade no mesmo Wi-Fi): `npm run test:previa` roda este
 * depois do principal. Sobe `npm run previa -- --rede` no IP da rede local do computador (portas e
 * pasta de dados próprias) e prova que o cardápio abre pelo IP, que o Realtime funciona por ele e que
 * a página de controle só abre com a chave. Sem rede local (nenhum IP privado), o teste se pula.
 */
const IP = descobrirIpRede();
const PORTA_APP = 3300;
const PORTA_SUPABASE = 54349;
// (a mesma chave está em e2e/previa-rede.spec.ts)
const CHAVE_CONTROLE_TESTE = "chave-de-teste-da-rede-0123456789";

export default defineConfig({
  testDir: "e2e",
  testMatch: /previa-rede\.spec\.ts/,
  outputDir: "e2e/.resultados",
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://${IP ?? "127.0.0.1"}:${PORTA_APP}`,
    trace: "retain-on-failure",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: "previa-rede" }],
  webServer: IP
    ? {
        command: "npm run previa -- --restaurar --sem-navegador --rede",
        url: `http://${IP}:${PORTA_APP}/entrar`,
        timeout: 360_000,
        reuseExistingServer: false,
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PREVIA_DADOS: ".local/previa-rede-teste",
          PREVIA_PORTA_APP: String(PORTA_APP),
          PREVIA_PORTA_SUPABASE: String(PORTA_SUPABASE),
          PREVIA_IP_REDE: IP,
          PREVIA_CHAVE_CONTROLE: CHAVE_CONTROLE_TESTE,
        },
      }
    : undefined,
});
