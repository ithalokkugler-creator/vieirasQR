import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  decideProxyAction,
  isDelegationActive,
  isMenuPath,
  isTablesQrPath,
  requiresAccessCheck,
  type StaffDelegation,
} from "@/lib/auth/routes";
import type { Database } from "@/lib/database.types";
import { FORBIDDEN_HTML } from "@/lib/auth/forbidden-html";
import { withTimeout } from "@/lib/auth/with-timeout";
import { parsePublicEnv } from "@/lib/env";
import { CODIGO_INVALIDO_HTML } from "@/lib/pedidos/codigo-invalido-html";
import { isValidTokenFormat } from "@/lib/pedidos/token";

/**
 * Proxy (no Next 16, o antigo middleware): roda antes das rotas listadas em `matcher`.
 *
 * 1. Renova a sessão do Supabase com getClaims() e grava os cookies renovados na requisição e na
 *    resposta (o Server Component não consegue gravar cookie, então tem que ser aqui).
 *    Rotas que leem a sessão precisam estar no matcher; se uma não estiver, o refresh token pode
 *    ser gasto numa renderização que não grava o cookie novo e a pessoa é deslogada.
 * 2. Quem não está logado em /balcao, /gestao e /dono (e subcaminhos) vai para /entrar?next=...
 * 3. Funcionário sem acesso em /dono ou /gestao/* recebe 403 de verdade ("Acesso negado", HTML
 *    direto do proxy, sem cache). A página confere de novo, como segunda checagem.
 *
 * 4. Cliente (/m/<token>...): só confere o FORMATO do token. Token que nem parece o de um QR de mesa
 *    recebe 404 de verdade (HTML direto, sem tocar no Supabase nem na sessão); o resto segue para a
 *    página. Nada de sessão nem de banco aqui: o cardápio do cliente é público e rápido.
 *
 * Supabase fora do ar NUNCA quebra a página: sem conseguir validar a sessão, trata-se como não logado.
 *
 * O matcher é uma lista literal (o Next a analisa no build). Fica de fora tudo que é estático
 * (/_next/*, imagens, favicon) e a API (/api/...). Ao criar uma rota nova da equipe, acrescente-a
 * aqui e em PROTECTED_PREFIXES (src/lib/auth/routes.ts); src/proxy.test.ts confere.
 */
export const config = {
  matcher: [
    "/balcao/:path*",
    "/gestao/:path*",
    "/dono/:path*",
    "/entrar",
    "/entrar/:path*",
    "/m/:path*",
  ],
};

/** Token do cliente na rota /m/<token>/...: o segundo trecho do caminho. */
function clientToken(pathname: string): string | null {
  const [, area, token] = pathname.split("/");
  return area === "m" ? (token ?? "") : null;
}

function copyResponseState(
  from: NextResponse,
  to: NextResponse,
  options: { keepCacheControl?: boolean } = {},
) {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  for (const header of ["cache-control", "expires", "pragma"]) {
    if (options.keepCacheControl && header === "cache-control") continue;
    const value = from.headers.get(header);
    if (value) to.headers.set(header, value);
  }
  return to;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Cliente: só a conferência de formato do token (404 de verdade), sem sessão e sem banco.
  const token = clientToken(pathname);
  if (token !== null) {
    if (isValidTokenFormat(token)) return NextResponse.next();
    return new NextResponse(CODIGO_INVALIDO_HTML, {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
    });
  }

  let response = NextResponse.next({ request });

  let sub: string | null = null;
  let role: "owner" | "staff" | undefined;
  let delegation: StaffDelegation | undefined;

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
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [key, value] of Object.entries(headers ?? {}))
            response.headers.set(key, value);
        },
      },
    });

    // Importante: nada entre o createServerClient e o getClaims (guia do Supabase).
    const { data, error } = await withTimeout(supabase.auth.getClaims());
    if (!error && data?.claims?.sub) {
      sub = data.claims.sub;
      if (requiresAccessCheck(pathname)) {
        // Leituras pequenas e planas (compatíveis com a prévia local), só nas rotas com restrição
        // de papel/delegação, para devolver 403 de verdade (com Cache Components o status de uma
        // página já começa em 200). Falha de leitura = "não sei": a página decide.
        try {
          const { data: profile } = await withTimeout(
            supabase
              .from("profiles")
              .select("role, active, restaurant_id")
              .eq("id", sub)
              .maybeSingle(),
          );
          if (profile?.active) {
            role = profile.role;
            if (role === "staff" && (isMenuPath(pathname) || isTablesQrPath(pathname))) {
              const { data: rest } = await withTimeout(
                supabase
                  .from("restaurants")
                  .select(
                    "staff_can_manage_menu, staff_menu_access_until, staff_can_manage_tables_qr, staff_tables_qr_access_until",
                  )
                  .eq("id", profile.restaurant_id)
                  .maybeSingle(),
              );
              if (rest) {
                delegation = {
                  canManageMenu: isDelegationActive(
                    rest.staff_can_manage_menu,
                    rest.staff_menu_access_until,
                  ),
                  canManageTablesQr: isDelegationActive(
                    rest.staff_can_manage_tables_qr,
                    rest.staff_tables_qr_access_until,
                  ),
                };
              }
            }
          }
        } catch {
          // sem resposta do banco: papel ou delegação desconhecidos
        }
      }
    }
  } catch {
    // Variáveis ausentes, Supabase fora do ar, rede caída: sem sessão confirmada.
    sub = null;
    role = undefined;
    delegation = undefined;
  }

  const decision = decideProxyAction({
    pathname,
    hasSession: sub !== null,
    role,
    delegation,
    nextTarget: `${pathname}${search}`,
  });

  if (decision.action === "login") {
    const url = request.nextUrl.clone();
    url.pathname = "/entrar";
    url.search = "";
    url.searchParams.set("next", decision.next);
    return copyResponseState(response, NextResponse.redirect(url));
  }

  if (decision.action === "forbidden") {
    const forbidden = new NextResponse(FORBIDDEN_HTML, {
      status: 403,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
      },
    });
    return copyResponseState(response, forbidden, { keepCacheControl: true });
  }

  return response;
}
