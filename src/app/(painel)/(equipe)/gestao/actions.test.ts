import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSession } from "@/lib/auth/session-state";
import { MENSAGENS_GESTAO } from "@/lib/gestao/mensagens";

let currentSession: AppSession;
const updateTagMock = vi.fn<(tag: string) => void>();
const rpcMock = vi.fn<(fn: string, args?: unknown) => Promise<{ data: unknown; error: null }>>();
const lerCardapioMock = vi.fn();
const lerMesasMock = vi.fn();

vi.mock("next/cache", () => ({
  updateTag: (tag: string) => updateTagMock(tag),
}));

vi.mock("@/lib/auth/session", () => ({
  requireStaff: async () => currentSession,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: (fn: string, args?: unknown) => rpcMock(fn, args),
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
  }),
}));

vi.mock("@/lib/gestao/servidor", () => ({
  lerCardapioDaGestao: () => lerCardapioMock(),
  lerMesasDaGestao: () => lerMesasMock(),
  mesaParaATela: (m: unknown) => m,
}));

const actions = await import("./actions");

const REST_ID = "11111111-1111-4111-8111-111111111111";
const UUID = "a1b2c3d4-0000-4000-8000-000000000001";

function makeSession(
  role: "owner" | "staff",
  delegation: Partial<AppSession["restaurant"]> = {},
): AppSession {
  return {
    user: { id: UUID, email: null },
    profile: {
      id: UUID,
      restaurant_id: REST_ID,
      full_name: "Teste",
      role,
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
      ...delegation,
    },
  };
}

const bebidaInput = {
  categoriaId: UUID,
  nome: "Chope",
  descricao: null,
  precoCentavos: 1000,
  contemAlcool: true,
  destaque: false,
  disponivel: true,
};

describe("guardas das Server Actions de /gestao", () => {
  beforeEach(() => {
    currentSession = makeSession("staff");
    updateTagMock.mockClear();
    rpcMock.mockReset();
    lerCardapioMock.mockReset();
    lerMesasMock.mockReset();
  });

  it("alterarDisponibilidadeDaBebidaAction segue liberado para funcionário sem delegação", async () => {
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, changed: true, id: UUID, name: "Chope", is_available: false },
      error: null,
    });
    const r = await actions.alterarDisponibilidadeDaBebidaAction({ id: UUID, disponivel: false });
    expect(r).toMatchObject({ ok: true, mudou: true });
    expect(rpcMock).toHaveBeenCalledWith("set_product_available", {
      p_id: UUID,
      p_available: false,
    });
    expect(updateTagMock).toHaveBeenCalledTimes(1);
  });

  it("ações e leitura de cardápio exigem delegação de cardápio (ou dono)", async () => {
    const recusado = {
      ok: false,
      codigo: "acesso_nao_liberado",
      mensagem: MENSAGENS_GESTAO.acessoNaoLiberado,
      rebuscar: false,
    };

    expect(await actions.lerCardapioDaGestaoAction()).toEqual({
      ok: false,
      mensagem: MENSAGENS_GESTAO.acessoNaoLiberado,
    });
    expect(await actions.criarCategoriaAction({ nome: "Cervejas" })).toEqual(recusado);
    expect(await actions.editarCategoriaAction({ id: UUID, nome: "Cervejas" })).toEqual(recusado);
    expect(await actions.ordenarCategoriasAction({ ids: [UUID] })).toEqual(recusado);
    expect(await actions.apagarCategoriaAction({ id: UUID })).toEqual(recusado);
    expect(await actions.criarBebidaAction(bebidaInput)).toEqual(recusado);
    expect(await actions.editarBebidaAction({ id: UUID, ...bebidaInput })).toEqual(recusado);
    expect(await actions.apagarBebidaAction({ id: UUID })).toEqual(recusado);
    expect(await actions.ordenarBebidasAction({ categoriaId: UUID, ids: [UUID] })).toEqual(
      recusado,
    );
    expect(
      await actions.definirFotoDaBebidaAction({ id: UUID, miniatura: "a", cheia: "b" }),
    ).toEqual(recusado);
    expect(await actions.removerFotoDaBebidaAction({ id: UUID })).toEqual(recusado);
    expect(await actions.salvarAvisoAction({ texto: "Aviso", ativo: true })).toEqual(recusado);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(lerCardapioMock).not.toHaveBeenCalled();

    // delegação vencida também é barrada
    currentSession = makeSession("staff", {
      staff_can_manage_menu: true,
      staff_menu_access_until: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(await actions.criarCategoriaAction({ nome: "Cervejas" })).toEqual(recusado);
    expect(rpcMock).not.toHaveBeenCalled();

    // delegação ativa libera leitura e escrita
    currentSession = makeSession("staff", {
      staff_can_manage_menu: true,
      staff_menu_access_until: new Date(Date.now() + 60_000).toISOString(),
    });
    lerCardapioMock.mockResolvedValueOnce({ categorias: [], aviso: { texto: null, ativo: false } });
    expect(await actions.lerCardapioDaGestaoAction()).toMatchObject({ ok: true });
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, id: UUID, name: "Cervejas", sort_order: 10 },
      error: null,
    });
    expect(await actions.criarCategoriaAction({ nome: "Cervejas" })).toMatchObject({ ok: true });
    expect(updateTagMock).toHaveBeenCalledTimes(1);
  });

  it("ações e leitura de mesas/QR exigem delegação de mesas/QR (ou dono)", async () => {
    const recusado = {
      ok: false,
      codigo: "acesso_nao_liberado",
      mensagem: MENSAGENS_GESTAO.acessoNaoLiberado,
      rebuscar: false,
    };

    // mesmo com delegação de cardápio, mesas seguem bloqueadas
    currentSession = makeSession("staff", { staff_can_manage_menu: true });
    expect(await actions.lerMesasDaGestaoAction()).toEqual({
      ok: false,
      mensagem: MENSAGENS_GESTAO.acessoNaoLiberado,
    });
    expect(await actions.criarMesaAction({})).toEqual(recusado);
    expect(await actions.alterarLugaresAction({ mesaId: UUID, lugares: 4 })).toEqual(recusado);
    expect(await actions.ativarMesaAction({ mesaId: UUID, ativa: false })).toEqual(recusado);
    expect(await actions.gerarNovoQrAction({ mesaId: UUID })).toEqual(recusado);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(lerMesasMock).not.toHaveBeenCalled();

    currentSession = makeSession("staff", {
      staff_can_manage_tables_qr: true,
      staff_tables_qr_access_until: null,
    });
    lerMesasMock.mockResolvedValueOnce([]);
    expect(await actions.lerMesasDaGestaoAction()).toEqual({ ok: true, mesas: [] });
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, id: UUID, number: 1, seats: 4, shape: "square", qr_token: "AbCdEfGh2345" },
      error: null,
    });
    expect(await actions.criarMesaAction({})).toMatchObject({ ok: true });
  });

  it("funcionamento continua exclusivo do dono mesmo com ambas as delegações ativas", async () => {
    currentSession = makeSession("staff", {
      staff_can_manage_menu: true,
      staff_can_manage_tables_qr: true,
    });
    const somenteDono = {
      ok: false,
      codigo: "somente_dono",
      mensagem: MENSAGENS_GESTAO.somenteDono,
      rebuscar: false,
    };
    expect(await actions.aceitarPedidosAction({ aceitar: false })).toEqual(somenteDono);
    expect(await actions.salvarHorarioAction({ horario: null })).toEqual(somenteDono);
    expect(rpcMock).not.toHaveBeenCalled();

    currentSession = makeSession("owner");
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, changed: true, ordering_enabled: false },
      error: null,
    });
    expect(await actions.aceitarPedidosAction({ aceitar: false })).toMatchObject({ ok: true });
  });
});
