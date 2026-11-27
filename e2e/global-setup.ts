import { supabaseLocal } from "./ambiente";

/**
 * Antes de tudo: o Supabase local precisa estar no ar e com o seed. Sem isso, os testes não têm o
 * que testar, então paramos com a instrução em vez de pular em silêncio.
 */
export default async function globalSetup() {
  const { url, admin } = supabaseLocal();
  try {
    const response = await fetch(`${url}/rest/v1/`, {
      headers: { apikey: process.env.SUPABASE_SECRET_KEY! },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    throw new Error(
      `O Supabase local não respondeu em ${url} (${(error as Error).message}).\n` +
        "Os testes e2e precisam dele no ar e com o seed:\n" +
        "  npm run db:start && npm run db:reset   (Docker ligado)\n" +
        "Depois rode `npm run test:e2e` de novo.",
    );
  }

  const mesas = await admin.from("tables").select("id", { count: "exact", head: true });
  if (mesas.error || !mesas.count) {
    throw new Error(
      "O Supabase local está no ar, mas sem as mesas do seed. Rode `npm run db:reset` e tente de novo.",
    );
  }
}
