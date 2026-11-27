import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/database.types";
import { parsePublicEnv } from "@/lib/env";

/**
 * Encerra a sessão e volta para /entrar. Usada quando a página descobre que a conta está desativada
 * ou sem perfil: só rota de servidor consegue gravar (apagar) cookies, Server Component não.
 *
 * É GET de propósito (é um redirecionamento); o pior que um link malicioso consegue é deslogar
 * a pessoa. O "motivo" é uma lista fechada, nunca um endereço.
 */
export async function GET(request: NextRequest) {
  const motivo = request.nextUrl.searchParams.get("motivo");
  const destination = request.nextUrl.clone();
  destination.pathname = "/entrar";
  destination.search = motivo === "desativada" ? "?motivo=desativada" : "";

  const response = NextResponse.redirect(destination);
  response.headers.set("cache-control", "private, no-store");

  try {
    const { supabaseUrl, supabasePublishableKey } = parsePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    });
    const supabase = createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    });
    // "local": encerra só esta sessão (este aparelho). Mesmo sem rede, os cookies locais são apagados.
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // sem Supabase ou sem variáveis: o redirecionamento acontece mesmo assim
  }

  return response;
}
