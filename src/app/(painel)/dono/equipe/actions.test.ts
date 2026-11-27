import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessDeniedError } from "@/lib/auth/access";
import type { AppSession } from "@/lib/auth/session-state";
import { MENSAGENS_DONOS } from "@/lib/donos/mensagens";

const requireOwnerMock = vi.fn<() => Promise<AppSession>>();
const rpcMock = vi.fn<(fn: string, args?: unknown) => Promise<{ data: unknown; error: null }>>();
const lerDelegacoesMock = vi.fn();

vi.mock("server-only", () => ({}));

vi.mock("@/lib/auth/session", () => ({
  requireOwner: () => requireOwnerMock(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: (fn: string, args?: unknown) => rpcMock(fn, args),
  }),
}));

vi.mock("@/lib/donos/servidor", () => ({
  lerEquipe: vi.fn(),
  lerDelegacoes: () => lerDelegacoesMock(),
}));

const actions = await import("./actions");

const REST_ID = "11111111-1111-4111-8111-111111111111";
const UUID = "a1b2c3d4-0000-4000-8000-000000000001";

const OWNER_SESSION: AppSession = {
  user: { id: UUID, email: "dono@vieiras.test" },
  profile: {
    id: UUID,
    restaurant_id: REST_ID,
    full_name: "Dono",
    role: "owner",
    active: true,
  },
  restaurant: {
    id: REST_ID,
    name: "Vieiras",
    slug: "vieiras",
    staff_can_manage_menu: false,
    staff_menu_access_until: null,
    staff_can_manage_tables_qr: false,
    staff_tables_qr_access_until: null,
  },
};

describe("actions de delegação em /dono/equipe", () => {
  beforeEach(() => {
    requireOwnerMock.mockReset().mockResolvedValue(OWNER_SESSION);
    rpcMock.mockReset();
    lerDelegacoesMock.mockReset();
  });

  it("funcionário recebe somenteDono e não toca no banco", async () => {
    requireOwnerMock.mockRejectedValue(new AccessDeniedError());

    const r1 = await actions.definirDelegacaoAction({
      area: "menu",
      liberado: true,
      duracaoMinutos: 60,
    });
    expect(r1).toEqual({
      ok: false,
      codigo: "somente_dono",
      mensagem: MENSAGENS_DONOS.somenteDono,
      rebuscar: false,
    });

    const r2 = await actions.lerDelegacoesAction();
    expect(r2).toEqual({
      ok: false,
      mensagem: MENSAGENS_DONOS.somenteDono,
    });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(lerDelegacoesMock).not.toHaveBeenCalled();
  });

  it("valida a entrada antes de chamar a RPC", async () => {
    const r = await actions.definirDelegacaoAction({
      area: "outra",
      liberado: true,
      duracaoMinutos: 60,
    });
    expect(r).toMatchObject({ ok: false, codigo: "entrada_invalida" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("dono chama set_staff_delegation e lerDelegacoesAction retorna estado atual", async () => {
    const ate = "2026-11-25T20:00:00.000Z";
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, changed: true, area: "menu", enabled: true, access_until: ate },
      error: null,
    });
    const r1 = await actions.definirDelegacaoAction({
      area: "menu",
      liberado: true,
      duracaoMinutos: 60,
    });
    expect(r1).toEqual({
      ok: true,
      mudou: true,
      mensagem: "Edição do cardápio liberada para o balcão por 1 hora.",
      dados: { area: "menu", liberado: true, ate },
    });
    expect(rpcMock).toHaveBeenCalledWith("set_staff_delegation", {
      p_area: "menu",
      p_enabled: true,
      p_duration_minutes: 60,
    });

    const estado = {
      timezone: "America/Sao_Paulo",
      menu: { liberado: true, ate },
      tablesQr: { liberado: false, ate: null },
    };
    lerDelegacoesMock.mockResolvedValueOnce(estado);
    expect(await actions.lerDelegacoesAction()).toEqual({ ok: true, delegacoes: estado });

    lerDelegacoesMock.mockRejectedValueOnce(new Error("falha"));
    expect(await actions.lerDelegacoesAction()).toEqual({
      ok: false,
      mensagem: MENSAGENS_DONOS.falhaInterna,
    });
  });
});
