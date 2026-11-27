import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { contasDoAuth } from "./auth-admin";

type Resposta = { data?: unknown; error?: { code?: string; status?: number } | null };

function admin(respostas: { create?: Resposta; update?: Resposta; delete?: Resposta }) {
  const createUser = vi.fn(async () => respostas.create ?? { data: { user: null }, error: null });
  const updateUserById = vi.fn(async () => respostas.update ?? { data: {}, error: null });
  const deleteUser = vi.fn(async () => respostas.delete ?? { data: {}, error: null });
  const cliente = { auth: { admin: { createUser, updateUserById, deleteUser } } };
  return { cliente: cliente as unknown as SupabaseClient, createUser, updateUserById, deleteUser };
}

describe("contasDoAuth (o que a tela Equipe pede ao Auth com a chave secret)", () => {
  it("cria a conta já confirmada, com o nome nos metadados", async () => {
    const a = admin({ create: { data: { user: { id: "u1" } }, error: null } });
    const r = await contasDoAuth(a.cliente).criar("ana@x.test", "SENHA", "Ana");
    expect(r).toEqual({ ok: true, id: "u1" });
    expect(a.createUser).toHaveBeenCalledWith({
      email: "ana@x.test",
      password: "SENHA",
      email_confirm: true,
      user_metadata: { full_name: "Ana" },
    });
  });

  it("e-mail repetido (email_exists ou user_already_exists) vira motivo próprio", async () => {
    for (const code of ["email_exists", "user_already_exists"]) {
      const a = admin({ create: { data: { user: null }, error: { code, status: 422 } } });
      expect(await contasDoAuth(a.cliente).criar("a@x.test", "S", "A")).toEqual({
        ok: false,
        motivo: "email_repetido",
      });
    }
  });

  it("outro erro, ou exceção de rede, vira falha genérica sem vazar o e-mail nem a senha no log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = admin({
      create: { data: { user: null }, error: { code: "unexpected_failure", status: 500 } },
    });
    expect(await contasDoAuth(a.cliente).criar("a@x.test", "SENHA-SECRETA", "A")).toEqual({
      ok: false,
      motivo: "erro",
    });
    const quebrado = {
      auth: {
        admin: {
          createUser: vi.fn(async () => {
            throw new Error("rede caiu: a@x.test SENHA-SECRETA");
          }),
        },
      },
    } as unknown as SupabaseClient;
    expect(await contasDoAuth(quebrado).criar("a@x.test", "SENHA-SECRETA", "A")).toEqual({
      ok: false,
      motivo: "erro",
    });
    const registrado = JSON.stringify(log.mock.calls);
    expect(registrado).not.toContain("SENHA-SECRETA");
    expect(registrado).not.toContain("a@x.test");
    log.mockRestore();
  });

  it("troca a senha e diz se deu certo", async () => {
    const ok = admin({});
    expect(await contasDoAuth(ok.cliente).trocarSenha("u1", "NOVA")).toBe(true);
    expect(ok.updateUserById).toHaveBeenCalledWith("u1", { password: "NOVA" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ruim = admin({ update: { error: { code: "user_not_found" } } });
    expect(await contasDoAuth(ruim.cliente).trocarSenha("u1", "NOVA")).toBe(false);
    log.mockRestore();
  });

  it("apagar nunca lança (é uma limpeza)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ruim = admin({ delete: { error: { code: "x" } } });
    await expect(contasDoAuth(ruim.cliente).apagar("u1")).resolves.toBeUndefined();
    expect(ruim.deleteUser).toHaveBeenCalledWith("u1");
    log.mockRestore();
  });
});
