import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Testes de integração: contra o Supabase LOCAL de verdade (e, se estiver no ar, contra o site).
 * Fora do `npm test` padrão. Rode com `npm run test:integration`. Veja o README.
 * Não sobe nada sozinho: se o Supabase local não estiver no ar, os testes se pulam com um aviso.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // um arquivo de cada vez: todos mexem no mesmo banco
    fileParallelism: false,
  },
});
