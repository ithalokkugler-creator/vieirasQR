import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database.types";
import {
  AccessDeniedError,
  canAccessMenu,
  canAccessTablesQr,
  checkAccess,
  loginUrl,
  redirectUrlFor,
} from "./access";
import { loadSessionState, type SessionRestaurant, type SessionState } from "./session-state";

type Fake = {
  claims?: { sub?: string; email?: string } | null;
  claimsError?: unknown;
  claimsThrows?: boolean;
  profile?: {
    id: string;
    restaurant_id: string;
    full_name: string;
    role: "owner" | "staff";
    active: boolean;
  } | null;
  profileError?: unknown;
  restaurant?: (Partial<SessionRestaurant> & { id: string; name: string; slug: string }) | null;
  restaurantError?: unknown;
  profileThrows?: boolean;
};

/** Cliente Supabase simulado: só o que loadSessionState usa (auth.getClaims e from().select().eq().maybeSingle()). */
function fakeSupabase(fake: Fake) {
  const calls: string[] = [];
  const client = {
    auth: {
      getClaims: async () => {
        calls.push("getClaims");
        if (fake.claimsThrows) throw new Error("fetch failed");
        return {
          data: fake.claims ? { claims: fake.claims } : null,
          error: fake.claimsError ?? null,
        };
      },
      getSession: async () => {
        throw new Error("getSession nunca deve ser usado para decidir acesso");
      },
    },
    from(table: string) {
      calls.push(`from:${table}`);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (fake.profileThrows) throw new Error("fetch failed");
              if (table === "profiles")
                return { data: fake.profile ?? null, error: fake.profileError ?? null };
              return { data: fake.restaurant ?? null, error: fake.restaurantError ?? null };
            },
          }),
        }),
      };
    },
  };
  return { client: client as unknown as SupabaseClient<Database>, calls };
}

const USER = "a0000000-0000-4000-8000-000000000001";
const RESTAURANT: SessionRestaurant = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Vieiras",
  slug: "vieiras",
  staff_can_manage_menu: false,
  staff_menu_access_until: null,
  staff_can_manage_tables_qr: false,
  staff_tables_qr_access_until: null,
};
const profile = (role: "owner" | "staff", active = true) => ({
  id: USER,
  restaurant_id: RESTAURANT.id,
  full_name: "Fulano",
  role,
  active,
});

describe("loadSessionState", () => {
  it("dono ativo: devolve usuário, perfil e restaurante", async () => {
    const { client } = fakeSupabase({
      claims: { sub: USER, email: "dono@vieiras.test" },
      profile: profile("owner"),
      restaurant: RESTAURANT,
    });
    expect(await loadSessionState(client)).toEqual({
      status: "ok",
      session: {
        user: { id: USER, email: "dono@vieiras.test" },
        profile: profile("owner"),
        restaurant: RESTAURANT,
      },
    });
  });

  it("funcionário ativo também entra e normaliza campos de delegação do restaurante", async () => {
    const { client } = fakeSupabase({
      claims: { sub: USER },
      profile: profile("staff"),
      restaurant: {
        id: RESTAURANT.id,
        name: RESTAURANT.name,
        slug: RESTAURANT.slug,
        staff_can_manage_menu: true,
        staff_menu_access_until: "2026-11-25T18:00:00.000Z",
      },
    });
    const state = await loadSessionState(client);
    expect(state.status).toBe("ok");
    expect(state.status === "ok" && state.session.profile.role).toBe("staff");
    expect(state.status === "ok" && state.session.user.email).toBeNull();
    expect(state.status === "ok" && state.session.restaurant).toEqual({
      ...RESTAURANT,
      staff_can_manage_menu: true,
      staff_menu_access_until: "2026-11-25T18:00:00.000Z",
      staff_can_manage_tables_qr: false,
      staff_tables_qr_access_until: null,
    });
  });

  it("sem claims (sem cookie ou token inválido) é anônimo e não consulta o banco", async () => {
    const { client, calls } = fakeSupabase({ claims: null });
    expect(await loadSessionState(client)).toEqual({ status: "anonymous" });
    expect(calls).toEqual(["getClaims"]);
  });

  it("erro do getClaims ou claims sem sub é anônimo", async () => {
    expect(
      await loadSessionState(
        fakeSupabase({ claims: null, claimsError: new Error("jwt expired") }).client,
      ),
    ).toEqual({ status: "anonymous" });
    expect(await loadSessionState(fakeSupabase({ claims: {} }).client)).toEqual({
      status: "anonymous",
    });
  });

  it("Supabase fora do ar na hora de validar a sessão é anônimo (não quebra)", async () => {
    expect(await loadSessionState(fakeSupabase({ claimsThrows: true }).client)).toEqual({
      status: "anonymous",
    });
  });

  it("perfil inexistente (RLS não mostra nada)", async () => {
    const state = await loadSessionState(
      fakeSupabase({ claims: { sub: USER }, profile: null }).client,
    );
    expect(state).toEqual({ status: "no-profile", userId: USER });
  });

  it("perfil desativado", async () => {
    const state = await loadSessionState(
      fakeSupabase({
        claims: { sub: USER },
        profile: profile("staff", false),
        restaurant: RESTAURANT,
      }).client,
    );
    expect(state).toEqual({ status: "inactive", userId: USER });
  });

  it("restaurante não acessível conta como conta desativada", async () => {
    const state = await loadSessionState(
      fakeSupabase({ claims: { sub: USER }, profile: profile("owner"), restaurant: null }).client,
    );
    expect(state).toEqual({ status: "inactive", userId: USER });
  });

  it("Supabase pendurado (renovação de token que não termina) estoura o tempo e vira anônimo", async () => {
    vi.useFakeTimers();
    try {
      const hanging = {
        auth: { getClaims: () => new Promise(() => {}) },
      } as unknown as SupabaseClient<Database>;
      const pending = loadSessionState(hanging);
      await vi.advanceTimersByTimeAsync(3000);
      await expect(pending).resolves.toEqual({ status: "anonymous" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("consulta do perfil pendurada vira indisponível", async () => {
    vi.useFakeTimers();
    try {
      const client = {
        auth: { getClaims: async () => ({ data: { claims: { sub: USER } }, error: null }) },
        from: () => ({
          select: () => ({ eq: () => ({ maybeSingle: () => new Promise(() => {}) }) }),
        }),
      } as unknown as SupabaseClient<Database>;
      const pending = loadSessionState(client);
      await vi.advanceTimersByTimeAsync(3000);
      await expect(pending).resolves.toEqual({ status: "unavailable" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("banco fora do ar ou com erro: indisponível, e não 'sem perfil'", async () => {
    expect(
      await loadSessionState(
        fakeSupabase({ claims: { sub: USER }, profileError: { message: "fetch failed" } }).client,
      ),
    ).toEqual({ status: "unavailable" });
    expect(
      await loadSessionState(fakeSupabase({ claims: { sub: USER }, profileThrows: true }).client),
    ).toEqual({
      status: "unavailable",
    });
    expect(
      await loadSessionState(
        fakeSupabase({
          claims: { sub: USER },
          profile: profile("owner"),
          restaurantError: { message: "x" },
        }).client,
      ),
    ).toEqual({ status: "unavailable" });
  });

  it("nunca decide acesso por getSession()", async () => {
    // o cliente simulado lança se getSession for chamado
    const { client } = fakeSupabase({
      claims: { sub: USER },
      profile: profile("owner"),
      restaurant: RESTAURANT,
    });
    await expect(loadSessionState(client)).resolves.toMatchObject({ status: "ok" });
  });
});

describe("checkAccess: papéis e delegação", () => {
  const ok = (
    role: "owner" | "staff",
    delegation: Partial<SessionRestaurant> = {},
  ): SessionState => ({
    status: "ok",
    session: {
      user: { id: USER, email: null },
      profile: profile(role),
      restaurant: { ...RESTAURANT, ...delegation },
    },
  });

  it("funcionário e dono entram nas páginas da equipe", () => {
    expect(checkAccess(ok("staff"), "staff").kind).toBe("allowed");
    expect(checkAccess(ok("owner"), "staff").kind).toBe("allowed");
  });

  it("só o dono entra nas páginas de dono; funcionário recebe acesso negado mesmo com delegações", () => {
    expect(checkAccess(ok("owner"), "owner").kind).toBe("allowed");
    expect(
      checkAccess(
        ok("staff", { staff_can_manage_menu: true, staff_can_manage_tables_qr: true }),
        "owner",
      ).kind,
    ).toBe("denied");
  });

  it("cardápio e mesas/QR: dono entra sempre; funcionário depende de delegação ativa", () => {
    const agora = Date.parse("2026-11-25T12:00:00.000Z");
    const futuro = "2026-11-25T13:00:00.000Z";
    const passado = "2026-11-25T11:00:00.000Z";

    const donoSemFlags = ok("owner");
    expect(checkAccess(donoSemFlags, "menu", agora).kind).toBe("allowed");
    expect(checkAccess(donoSemFlags, "tables_qr", agora).kind).toBe("allowed");
    if (donoSemFlags.status === "ok") {
      expect(canAccessMenu(donoSemFlags.session, agora)).toBe(true);
      expect(canAccessTablesQr(donoSemFlags.session, agora)).toBe(true);
    }

    const staffSem = ok("staff");
    expect(checkAccess(staffSem, "menu", agora).kind).toBe("denied");
    expect(checkAccess(staffSem, "tables_qr", agora).kind).toBe("denied");

    const staffMenuContinuo = ok("staff", {
      staff_can_manage_menu: true,
      staff_menu_access_until: null,
    });
    expect(checkAccess(staffMenuContinuo, "menu", agora).kind).toBe("allowed");
    expect(checkAccess(staffMenuContinuo, "tables_qr", agora).kind).toBe("denied");

    const staffNoPrazo = ok("staff", {
      staff_can_manage_menu: true,
      staff_menu_access_until: futuro,
      staff_can_manage_tables_qr: true,
      staff_tables_qr_access_until: futuro,
    });
    expect(checkAccess(staffNoPrazo, "menu", agora).kind).toBe("allowed");
    expect(checkAccess(staffNoPrazo, "tables_qr", agora).kind).toBe("allowed");

    const staffExpirado = ok("staff", {
      staff_can_manage_menu: true,
      staff_menu_access_until: passado,
      staff_can_manage_tables_qr: true,
      staff_tables_qr_access_until: "2026-11-25T12:00:00.000Z",
    });
    expect(checkAccess(staffExpirado, "menu", agora).kind).toBe("denied");
    expect(checkAccess(staffExpirado, "tables_qr", agora).kind).toBe("denied");
  });

  it("sem sessão vai para o login, em todas as exigências", () => {
    expect(checkAccess({ status: "anonymous" }, "staff")).toEqual({
      kind: "redirect",
      to: "login",
    });
    expect(checkAccess({ status: "anonymous" }, "menu")).toEqual({
      kind: "redirect",
      to: "login",
    });
    expect(checkAccess({ status: "anonymous" }, "tables_qr")).toEqual({
      kind: "redirect",
      to: "login",
    });
    expect(checkAccess({ status: "anonymous" }, "owner")).toEqual({
      kind: "redirect",
      to: "login",
    });
  });

  it("conta sem perfil ou desativada vai encerrar a sessão (aviso de conta desativada)", () => {
    expect(checkAccess({ status: "no-profile", userId: USER }, "staff")).toEqual({
      kind: "redirect",
      to: "disabled",
    });
    expect(checkAccess({ status: "inactive", userId: USER }, "owner")).toEqual({
      kind: "redirect",
      to: "disabled",
    });
  });

  it("banco fora do ar vai para o aviso de conexão, não para o login", () => {
    expect(checkAccess({ status: "unavailable" }, "staff")).toEqual({
      kind: "redirect",
      to: "connection",
    });
  });

  it("dono desativado não entra nem na área de dono", () => {
    expect(checkAccess({ status: "inactive", userId: USER }, "owner").kind).toBe("redirect");
  });
});

describe("endereços de redirecionamento", () => {
  it("login leva o caminho de volta, codificado", () => {
    expect(loginUrl("/gestao/cardapio?x=1")).toBe("/entrar?next=%2Fgestao%2Fcardapio%3Fx%3D1");
    expect(loginUrl()).toBe("/entrar");
  });
  it("cada destino", () => {
    expect(redirectUrlFor("login", "/balcao")).toBe("/entrar?next=%2Fbalcao");
    expect(redirectUrlFor("connection")).toBe("/entrar?erro=conexao");
    expect(redirectUrlFor("disabled")).toBe("/entrar/encerrar?motivo=desativada");
  });
  it("AccessDeniedError tem mensagem em português", () => {
    expect(new AccessDeniedError().message).toMatch(/só do dono/);
  });
});
