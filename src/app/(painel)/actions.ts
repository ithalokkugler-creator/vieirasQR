"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Sair: encerra a sessão deste aparelho e volta para /entrar. */
export async function signOutAction() {
  try {
    const supabase = await createSupabaseServerClient();
    // "local": só este aparelho. Mesmo sem rede, os cookies de sessão daqui são apagados.
    await supabase.auth.signOut({ scope: "local" });
  } catch (error) {
    console.error("[sair] falha ao encerrar a sessão:", error);
  }
  redirect("/entrar");
}
