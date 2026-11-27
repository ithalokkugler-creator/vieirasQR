"use server";

import { redirect } from "next/navigation";
import { LOGIN_ERROR_MESSAGES, messageForAuthError } from "@/lib/auth/auth-errors";
import { parseLoginForm, type LoginFieldErrors } from "@/lib/auth/login-schema";
import { safeNextPath } from "@/lib/auth/redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type LoginState = {
  /** Mensagem geral (credenciais, conexão, conta desativada) */
  error?: string;
  fieldErrors?: LoginFieldErrors;
  /** Devolve o e-mail digitado para o campo não esvaziar */
  email?: string;
};

export async function signInAction(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = parseLoginForm(formData);
  if (!parsed.success) {
    const rawEmail = formData.get("email");
    return {
      fieldErrors: parsed.fieldErrors,
      email: typeof rawEmail === "string" ? rawEmail : undefined,
    };
  }
  const { email, password, next } = parsed.data;

  let destination: string;
  try {
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      return { error: messageForAuthError(error), email };
    }

    // Conferimos o perfil já aqui para não deixar entrar conta desativada.
    // (As páginas conferem de novo: esta é só a mensagem certa na hora certa.)
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("active, role")
      .eq("id", data.user.id)
      .maybeSingle();
    if (profileError) {
      await supabase.auth.signOut({ scope: "local" });
      return { error: LOGIN_ERROR_MESSAGES.connection, email };
    }
    if (!profile?.active) {
      await supabase.auth.signOut({ scope: "local" });
      return { error: LOGIN_ERROR_MESSAGES.disabled, email };
    }

    destination = safeNextPath(next, profile.role === "owner" ? "/dono" : "/balcao");
  } catch (error) {
    console.error("[entrar] falha ao entrar:", error);
    // fetch lançando erro, variável de ambiente ausente etc.: nunca vira erro 500 na tela
    return { error: LOGIN_ERROR_MESSAGES.connection, email };
  }

  // redirect() lança uma exceção de controle do Next: fica fora do try/catch.
  redirect(destination);
}
