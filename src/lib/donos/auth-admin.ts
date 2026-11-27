import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * O que a tela Equipe precisa do Auth (GoTrue) e SÓ o servidor pode fazer, com a chave secret: criar a
 * conta de acesso, trocar a senha e desfazer uma conta que ficou sem perfil. Fica atrás desta interface
 * para a lógica das ações (acoes.ts) ser testada sem rede. Quem monta o cliente é a Server Action
 * (createSupabaseAdminClient, "server-only"); este arquivo só usa o que recebe.
 *
 * Nada aqui registra e-mail ou senha no log: só o código do erro.
 */

export type ResultadoDeCriarConta =
  { ok: true; id: string } | { ok: false; motivo: "email_repetido" | "erro" };

export type ContasDoAuth = {
  criar(email: string, senha: string, nome: string): Promise<ResultadoDeCriarConta>;
  trocarSenha(id: string, senha: string): Promise<boolean>;
  apagar(id: string): Promise<void>;
};

export function contasDoAuth(admin: SupabaseClient): ContasDoAuth {
  return {
    async criar(email, senha, nome) {
      try {
        const { data, error } = await admin.auth.admin.createUser({
          email,
          password: senha,
          // sem e-mail de confirmação nesta versão (não há servidor de e-mail): a conta já nasce confirmada
          email_confirm: true,
          user_metadata: { full_name: nome },
        });
        if (error || !data.user) {
          const codigo = error?.code ?? "sem código";
          if (codigo === "email_exists" || codigo === "user_already_exists") {
            return { ok: false, motivo: "email_repetido" };
          }
          console.error(`[equipe] criar conta: erro do Auth (${codigo}, status ${error?.status})`);
          return { ok: false, motivo: "erro" };
        }
        return { ok: true, id: data.user.id };
      } catch (error) {
        console.error("[equipe] criar conta: falha ao chamar o Auth", (error as Error).name);
        return { ok: false, motivo: "erro" };
      }
    },

    async trocarSenha(id, senha) {
      try {
        const { error } = await admin.auth.admin.updateUserById(id, { password: senha });
        if (error) {
          console.error(`[equipe] trocar senha: erro do Auth (${error.code ?? "sem código"})`);
          return false;
        }
        return true;
      } catch (error) {
        console.error("[equipe] trocar senha: falha ao chamar o Auth", (error as Error).name);
        return false;
      }
    },

    async apagar(id) {
      try {
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error) console.error(`[equipe] desfazer conta: erro do Auth (${error.code ?? "?"})`);
      } catch (error) {
        console.error("[equipe] desfazer conta: falha ao chamar o Auth", (error as Error).name);
      }
    },
  };
}
