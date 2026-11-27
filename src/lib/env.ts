import { z } from "zod";

/**
 * Variáveis de ambiente do Supabase, validadas com mensagens claras em português.
 *
 * - NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY podem ir para o navegador.
 * - SUPABASE_SECRET_KEY (sem prefixo público) só existe no servidor. Só é lida por
 *   src/lib/supabase/admin.ts, que importa "server-only".
 *
 * As funções parse* são puras (recebem o objeto de variáveis) para poderem ser testadas.
 */

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

const HINT =
  "Copie .env.example para .env.local e preencha os valores (com o Supabase local no ar, " +
  "`npx supabase status` mostra a URL e as chaves). Depois reinicie o servidor.";

type Source = Record<string, string | undefined>;

function required(source: Source, name: string): string {
  const value = source[name]?.trim();
  if (!value) {
    throw new EnvError(`Falta a variável de ambiente ${name}. ${HINT}`);
  }
  return value;
}

export type PublicEnv = { supabaseUrl: string; supabasePublishableKey: string };

export function parsePublicEnv(source: Source): PublicEnv {
  const supabaseUrl = required(source, "NEXT_PUBLIC_SUPABASE_URL");
  const supabasePublishableKey = required(source, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  if (!z.url({ protocol: /^https?$/ }).safeParse(supabaseUrl).success) {
    throw new EnvError(
      `NEXT_PUBLIC_SUPABASE_URL não é um endereço válido (recebi "${supabaseUrl}"). ` +
        "Exemplo: http://127.0.0.1:54321",
    );
  }
  return { supabaseUrl, supabasePublishableKey };
}

export function parseSecretKey(source: Source): string {
  return required(source, "SUPABASE_SECRET_KEY");
}

/**
 * Lê as variáveis públicas. Os acessos a process.env.NEXT_PUBLIC_* precisam estar escritos por
 * extenso: é assim que o Next as troca pelo valor no código do navegador.
 */
export function getPublicEnv(): PublicEnv {
  return parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
}
