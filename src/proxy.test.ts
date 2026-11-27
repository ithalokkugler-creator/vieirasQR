import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decideProxyAction,
  isDelegationActive,
  isMenuPath,
  isProtectedPath,
  isStrictOwnerPath,
  isTablesQrPath,
  PROTECTED_PREFIXES,
  requiresAccessCheck,
} from "@/lib/auth/routes";
import { config, proxy } from "./proxy";

/** Converte um padrão do matcher do Next ("/x/:path*", "/y") em expressão regular (suficiente para estes padrões). */
function matcherToRegExp(pattern: string): RegExp {
  const withParam = pattern.replace(/\/:path\*$/, "(?:/.*)?");
  return new RegExp(`^${withParam}$`);
}
const matches = (pathname: string) => config.matcher.some((p) => matcherToRegExp(p).test(pathname));

describe("matcher do proxy", () => {
  it("roda nas áreas da equipe e na tela de entrada, com subcaminhos", () => {
    for (const path of [
      "/balcao",
      "/balcao/mesas",
      "/balcao/mesas/12",
      "/gestao",
      "/gestao/cardapio",
      "/gestao/cardapio/imprimir",
      "/dono",
      "/dono/equipe",
      "/dono/configuracoes",
      "/entrar",
      "/entrar/encerrar",
    ]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it("roda nas rotas do cliente (/m/...) só para conferir o formato do token", () => {
    for (const path of [
      "/m/AbCdEfGh2345",
      "/m/AbCdEfGh2345/pedido",
      "/m/AbCdEfGh2345/acompanhar/123",
    ]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it("NÃO roda em arquivos estáticos, imagens, favicon nem na API", () => {
    for (const path of [
      "/_next/static/chunks/app.js",
      "/_next/image",
      "/favicon.ico",
      "/robots.txt",
      "/logo.svg",
      "/",
      "/api/pedidos",
      "/api/pedidos/abc",
      "/dev/design",
      "/balcaozinho",
      "/donos",
      "/entrarx",
    ]) {
      expect(matches(path), path).toBe(false);
    }
  });

  it("todo prefixo protegido está no matcher (e vice-versa, fora /entrar)", () => {
    for (const prefix of PROTECTED_PREFIXES) {
      expect(matches(prefix), prefix).toBe(true);
      expect(matches(`${prefix}/qualquer/coisa`), prefix).toBe(true);
    }
    const protectedFromMatcher = config.matcher
      .filter((p) => !p.startsWith("/entrar") && !p.startsWith("/m/"))
      .map((p) => p.replace("/:path*", ""));
    expect(protectedFromMatcher.sort()).toEqual([...PROTECTED_PREFIXES].sort());
  });
});

describe("regras de rota", () => {
  it("rotas protegidas, estritas de dono e delegáveis", () => {
    expect(isProtectedPath("/balcao")).toBe(true);
    expect(isProtectedPath("/gestao/cardapio")).toBe(true);
    expect(isProtectedPath("/dono/equipe")).toBe(true);
    expect(isProtectedPath("/m/abc")).toBe(false);
    expect(isProtectedPath("/entrar")).toBe(false);
    expect(isProtectedPath("/balcaozinho")).toBe(false);

    expect(isStrictOwnerPath("/dono")).toBe(true);
    expect(isStrictOwnerPath("/dono/equipe")).toBe(true);
    expect(isStrictOwnerPath("/gestao/funcionamento")).toBe(true);
    expect(isStrictOwnerPath("/balcao")).toBe(false);
    expect(isStrictOwnerPath("/gestao")).toBe(false);
    expect(isStrictOwnerPath("/gestao/cardapio")).toBe(false);
    expect(isStrictOwnerPath("/gestao/mesas")).toBe(false);
    expect(isStrictOwnerPath("/gestao/funcionamentox")).toBe(false);

    expect(isMenuPath("/gestao/cardapio")).toBe(true);
    expect(isMenuPath("/gestao/cardapio/imprimir")).toBe(true);
    expect(isMenuPath("/gestao")).toBe(false);
    expect(isMenuPath("/gestao/cardapiox")).toBe(false);
    expect(isMenuPath("/gestao/mesas")).toBe(false);

    expect(isTablesQrPath("/gestao/mesas")).toBe(true);
    expect(isTablesQrPath("/gestao/mesas/12")).toBe(true);
    expect(isTablesQrPath("/gestao/mesas/qr")).toBe(true);
    expect(isTablesQrPath("/gestao/mesasx")).toBe(false);
    expect(isTablesQrPath("/balcao/mesas")).toBe(false);

    expect(requiresAccessCheck("/dono")).toBe(true);
    expect(requiresAccessCheck("/gestao/funcionamento")).toBe(true);
    expect(requiresAccessCheck("/gestao/cardapio")).toBe(true);
    expect(requiresAccessCheck("/gestao/mesas")).toBe(true);
    expect(requiresAccessCheck("/balcao")).toBe(false);
    expect(requiresAccessCheck("/balcao/mesas")).toBe(false);
    expect(requiresAccessCheck("/gestao")).toBe(false);
  });

  it("isDelegationActive: flag desligada, contínua, no prazo, vencida e inválida", () => {
    const agora = Date.parse("2026-11-25T12:00:00.000Z");
    expect(isDelegationActive(false, null, agora)).toBe(false);
    expect(isDelegationActive(false, "2026-11-25T13:00:00.000Z", agora)).toBe(false);
    expect(isDelegationActive(true, null, agora)).toBe(true);
    expect(isDelegationActive(true, undefined, agora)).toBe(true);
    expect(isDelegationActive(true, "2026-11-25T13:00:00.000Z", agora)).toBe(true);
    expect(isDelegationActive(true, "2026-11-25T12:00:00.000Z", agora)).toBe(false);
    expect(isDelegationActive(true, "2026-11-25T11:59:59.000Z", agora)).toBe(false);
    expect(isDelegationActive(true, "data-invalida", agora)).toBe(false);
  });

  it("decisão: deslogado em rota protegida vai para o login com o caminho de volta", () => {
    expect(
      decideProxyAction({ pathname: "/balcao", hasSession: false, nextTarget: "/balcao?x=1" }),
    ).toEqual({
      action: "login",
      next: "/balcao?x=1",
    });
    expect(decideProxyAction({ pathname: "/dono", hasSession: false })).toEqual({
      action: "login",
      next: "/dono",
    });
  });

  it("decisão: rota pública segue sem login", () => {
    expect(decideProxyAction({ pathname: "/entrar", hasSession: false })).toEqual({
      action: "next",
    });
    expect(decideProxyAction({ pathname: "/m/abc", hasSession: false })).toEqual({
      action: "next",
    });
  });

  it("decisão: logado entra conforme papel e delegação; desconhecido segue para a página decidir", () => {
    const semDelegacao = { canManageMenu: false, canManageTablesQr: false };
    const soCardapio = { canManageMenu: true, canManageTablesQr: false };
    const soMesas = { canManageMenu: false, canManageTablesQr: true };
    const ambas = { canManageMenu: true, canManageTablesQr: true };

    expect(
      decideProxyAction({
        pathname: "/balcao",
        hasSession: true,
        role: "staff",
        delegation: semDelegacao,
      }),
    ).toEqual({ action: "next" });

    // /dono e /gestao/funcionamento são sempre exclusivos do dono, mesmo com delegações ativas
    for (const pathname of ["/dono", "/dono/equipe", "/gestao/funcionamento"]) {
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: ambas }),
      ).toEqual({ action: "forbidden" });
      expect(decideProxyAction({ pathname, hasSession: true, role: "owner" })).toEqual({
        action: "next",
      });
    }

    // /gestao/cardapio e impressão: liberado só para dono ou staff com canManageMenu
    for (const pathname of ["/gestao/cardapio", "/gestao/cardapio/imprimir"]) {
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: semDelegacao }),
      ).toEqual({ action: "forbidden" });
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: soMesas }),
      ).toEqual({ action: "forbidden" });
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: soCardapio }),
      ).toEqual({ action: "next" });
      expect(decideProxyAction({ pathname, hasSession: true, role: "staff" })).toEqual({
        action: "next",
      });
      expect(decideProxyAction({ pathname, hasSession: true, role: "owner" })).toEqual({
        action: "next",
      });
    }

    // /gestao/mesas e QR: liberado só para dono ou staff com canManageTablesQr
    for (const pathname of ["/gestao/mesas", "/gestao/mesas/12", "/gestao/mesas/qr"]) {
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: semDelegacao }),
      ).toEqual({ action: "forbidden" });
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: soCardapio }),
      ).toEqual({ action: "forbidden" });
      expect(
        decideProxyAction({ pathname, hasSession: true, role: "staff", delegation: soMesas }),
      ).toEqual({ action: "next" });
      expect(decideProxyAction({ pathname, hasSession: true, role: "staff" })).toEqual({
        action: "next",
      });
      expect(decideProxyAction({ pathname, hasSession: true, role: "owner" })).toEqual({
        action: "next",
      });
    }

    // não sei o papel (perfil ausente, inativo ou banco fora): a página decide
    expect(decideProxyAction({ pathname: "/dono", hasSession: true })).toEqual({ action: "next" });
  });
});

describe("proxy (sem Supabase no ar e sem sessão)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    // aponta para uma porta fechada: se o proxy tentasse falar com o Supabase, falharia
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_teste";
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  const call = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`));

  it.each([
    ["/balcao", "/entrar?next=%2Fbalcao"],
    ["/dono", "/entrar?next=%2Fdono"],
    ["/gestao/cardapio", "/entrar?next=%2Fgestao%2Fcardapio"],
    ["/balcao/mesas?aba=1", "/entrar?next=%2Fbalcao%2Fmesas%3Faba%3D1"],
  ])("redireciona %s para o login", async (path, expected) => {
    const response = await call(path);
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname + location.search).toBe(expected);
  });

  it("deixa /entrar passar", async () => {
    const response = await call("/entrar");
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("variáveis de ambiente ausentes não quebram o proxy: vira não logado", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const response = await call("/balcao");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/entrar?next=%2Fbalcao");
  });
});

describe("proxy: rotas do cliente (/m/<token>)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    // porta fechada: se o proxy tentasse falar com o Supabase, falharia (e não pode tentar)
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_teste";
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  const call = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`));

  it.each([
    "/m/abc",
    "/m/AAAAAAAAAAA", // 11 caracteres
    "/m/AAAAAAAAAAAAA", // 13 caracteres
    "/m/AAAAAAAAAAA0", // 0 não existe no alfabeto
    "/m/AAAAAAAAAAAl", // l não existe no alfabeto
    "/m/AAAAAAAAAAA%20",
    "/m/abc/pedido",
    "/m/abc/acompanhar/00000000-0000-4000-8000-000000000000",
    "/m",
  ])(
    "token fora do formato (%s): 404 de verdade, em HTML, sem cache e sem noindex faltando",
    async (path) => {
      const response = await call(path);
      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const html = await response.text();
      expect(html).toContain("Não reconhecemos este código. Chame um atendente, por favor.");
      expect(html).toContain('name="robots" content="noindex, nofollow"');
    },
  );

  it.each([
    "/m/AbCdEfGh2345",
    "/m/AbCdEfGh2345/pedido",
    "/m/AbCdEfGh2345/acompanhar/00000000-0000-4000-8000-000000000000",
  ])("token com formato de QR (%s): segue para a página, sem tocar no Supabase", async (path) => {
    const response = await call(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});
