import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database.types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(),
}));

const { lerDelegacoes } = await import("./servidor");

function mockClient(result: { data: unknown; error: { code?: string; message?: string } | null }) {
  const single = vi.fn(async () => result);
  const limit = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ select }));
  return { from } as unknown as SupabaseClient<Database>;
}

describe("lerDelegacoes", () => {
  it("computa ativo/inativo com isDelegationActive e zera prazo expirado ou desligado", async () => {
    const futuro = new Date(Date.now() + 60 * 60_000).toISOString();
    const passado = new Date(Date.now() - 60_000).toISOString();

    const r1 = await lerDelegacoes(
      mockClient({
        data: {
          timezone: "America/Sao_Paulo",
          staff_can_manage_menu: true,
          staff_menu_access_until: futuro,
          staff_can_manage_tables_qr: true,
          staff_tables_qr_access_until: passado,
        },
        error: null,
      }),
    );
    expect(r1).toEqual({
      timezone: "America/Sao_Paulo",
      menu: { liberado: true, ate: futuro },
      tablesQr: { liberado: false, ate: null },
    });

    const r2 = await lerDelegacoes(
      mockClient({
        data: {
          timezone: "America/Manaus",
          staff_can_manage_menu: true,
          staff_menu_access_until: null,
          staff_can_manage_tables_qr: false,
          staff_tables_qr_access_until: futuro,
        },
        error: null,
      }),
    );
    expect(r2).toEqual({
      timezone: "America/Manaus",
      menu: { liberado: true, ate: null },
      tablesQr: { liberado: false, ate: null },
    });
  });

  it("lança erro claro quando a consulta ao banco falha", async () => {
    const erroSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      lerDelegacoes(mockClient({ data: null, error: { code: "42501", message: "negado" } })),
    ).rejects.toThrow("Não foi possível ler as permissões do balcão.");
    erroSpy.mockRestore();
  });
});
