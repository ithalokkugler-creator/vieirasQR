import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Cliente Supabase simulado: o proxy usa auth.getClaims(), profiles (role, active, restaurant_id)
// e, só para staff em rotas delegáveis, restaurants (colunas de delegação).
type Scenario = {
  sub?: string | null;
  claimsThrows?: boolean;
  profile?: { role: "owner" | "staff"; active: boolean; restaurant_id?: string } | null;
  profileThrows?: boolean;
  restaurant?: {
    staff_can_manage_menu: boolean;
    staff_menu_access_until: string | null;
    staff_can_manage_tables_qr: boolean;
    staff_tables_qr_access_until: string | null;
  } | null;
  restaurantThrows?: boolean;
};
let scenario: Scenario = {};
let queries: string[] = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getClaims: async () => {
        if (scenario.claimsThrows) throw new Error("fetch failed");
        return { data: scenario.sub ? { claims: { sub: scenario.sub } } : null, error: null };
      },
    },
    from: (table: string) => {
      queries.push(table);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === "profiles") {
                if (scenario.profileThrows) throw new Error("fetch failed");
                return {
                  data: scenario.profile ? { restaurant_id: "r1", ...scenario.profile } : null,
                  error: null,
                };
              }
              if (scenario.restaurantThrows) throw new Error("fetch failed");
              return { data: scenario.restaurant ?? null, error: null };
            },
          }),
        }),
      };
    },
  }),
}));

const { proxy } = await import("./proxy");

const call = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`));

describe("proxy com sessão (cliente Supabase simulado)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_teste";
    scenario = {};
    queries = [];
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("funcionário em /dono recebe 403 de verdade, em HTML, sem cache", async () => {
    scenario = { sub: "u1", profile: { role: "staff", active: true } };
    const response = await call("/dono");
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const html = await response.text();
    expect(html).toContain("Acesso negado");
    expect(html).toContain('href="/balcao"');
    expect(html).toContain('name="robots" content="noindex');
    expect(queries).toEqual(["profiles"]);
  });

  it("funcionário em subcaminho de /dono ou /gestao/funcionamento recebe 403", async () => {
    scenario = {
      sub: "u1",
      profile: { role: "staff", active: true },
      restaurant: {
        staff_can_manage_menu: true,
        staff_menu_access_until: null,
        staff_can_manage_tables_qr: true,
        staff_tables_qr_access_until: null,
      },
    };
    expect((await call("/dono/equipe")).status).toBe(403);
    expect((await call("/gestao/funcionamento")).status).toBe(403);
    expect(queries).toEqual(["profiles", "profiles"]);
  });

  it("dono entra em /dono e /gestao/* sem consultar delegação em restaurants", async () => {
    scenario = { sub: "u1", profile: { role: "owner", active: true } };
    expect((await call("/dono")).status).toBe(200);
    expect((await call("/gestao/cardapio")).status).toBe(200);
    expect((await call("/gestao/mesas")).status).toBe(200);
    expect(queries).toEqual(["profiles", "profiles", "profiles"]);
  });

  it("funcionário em /gestao/cardapio e /gestao/mesas depende da delegação ativa", async () => {
    scenario = {
      sub: "u2",
      profile: { role: "staff", active: true },
      restaurant: {
        staff_can_manage_menu: false,
        staff_menu_access_until: null,
        staff_can_manage_tables_qr: false,
        staff_tables_qr_access_until: null,
      },
    };
    expect((await call("/balcao")).status).toBe(200);
    expect((await call("/gestao/cardapio")).status).toBe(403);
    expect((await call("/gestao/cardapio/imprimir")).status).toBe(403);
    expect((await call("/gestao/mesas")).status).toBe(403);
    expect((await call("/gestao/mesas/qr")).status).toBe(403);

    const futuro = new Date(Date.now() + 60 * 60_000).toISOString();
    scenario.restaurant = {
      staff_can_manage_menu: true,
      staff_menu_access_until: futuro,
      staff_can_manage_tables_qr: true,
      staff_tables_qr_access_until: null,
    };
    expect((await call("/gestao/cardapio")).status).toBe(200);
    expect((await call("/gestao/cardapio/imprimir")).status).toBe(200);
    expect((await call("/gestao/mesas")).status).toBe(200);
    expect((await call("/gestao/mesas/qr")).status).toBe(200);

    const passado = new Date(Date.now() - 60_000).toISOString();
    scenario.restaurant = {
      staff_can_manage_menu: true,
      staff_menu_access_until: passado,
      staff_can_manage_tables_qr: true,
      staff_tables_qr_access_until: passado,
    };
    expect((await call("/gestao/cardapio")).status).toBe(403);
    expect((await call("/gestao/mesas")).status).toBe(403);
  });

  it("não consulta o perfil nem o restaurante fora das rotas restritas", async () => {
    scenario = { sub: "u2", profileThrows: true, restaurantThrows: true };
    expect((await call("/balcao")).status).toBe(200);
    expect(queries).toEqual([]);
  });

  it("delegação desconhecida (erro ou ausente) segue para a página decidir", async () => {
    scenario = {
      sub: "u2",
      profile: { role: "staff", active: true },
      restaurantThrows: true,
    };
    expect((await call("/gestao/cardapio")).status).toBe(200);
    scenario = {
      sub: "u2",
      profile: { role: "staff", active: true },
      restaurant: null,
    };
    expect((await call("/gestao/mesas")).status).toBe(200);
  });

  it("papel desconhecido (perfil inativo, ausente ou banco sem resposta) segue para a página decidir", async () => {
    scenario = { sub: "u3", profile: { role: "staff", active: false } };
    expect((await call("/dono")).status).toBe(200);
    scenario = { sub: "u3", profile: null };
    expect((await call("/dono")).status).toBe(200);
    scenario = { sub: "u3", profileThrows: true };
    expect((await call("/dono")).status).toBe(200);
  });

  it("sem sessão: login com next; Supabase fora do ar na validação: também login, sem erro", async () => {
    scenario = { sub: null };
    const anonymous = await call("/dono/equipe");
    expect(anonymous.status).toBe(307);
    expect(new URL(anonymous.headers.get("location")!).search).toBe("?next=%2Fdono%2Fequipe");

    scenario = { claimsThrows: true };
    const down = await call("/balcao");
    expect(down.status).toBe(307);
    expect(new URL(down.headers.get("location")!).pathname).toBe("/entrar");
  });

  it("logado abrindo /entrar: o proxy só renova a sessão (quem redireciona é a página)", async () => {
    scenario = { sub: "u1", profile: { role: "owner", active: true } };
    const response = await call("/entrar");
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});
