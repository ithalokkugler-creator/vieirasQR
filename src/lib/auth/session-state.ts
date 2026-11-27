import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { withTimeout } from "./with-timeout";

/**
 * Estado da sessão de quem faz a requisição, lido SEMPRE pelo servidor:
 *  1. getClaims() confere a assinatura do JWT (nunca confiamos só no cookie nem em getSession());
 *  2. o perfil e o restaurante são lidos com o cliente do usuário, então a RLS vale também aqui.
 *
 * Este arquivo não importa nada do Next, para poder ser testado com um cliente simulado.
 */

export type SessionUser = { id: string; email: string | null };
export type SessionProfile = {
  id: string;
  restaurant_id: string;
  full_name: string;
  role: Database["public"]["Enums"]["user_role"];
  active: boolean;
};
export type SessionRestaurant = {
  id: string;
  name: string;
  slug: string;
  staff_can_manage_menu: boolean;
  staff_menu_access_until: string | null;
  staff_can_manage_tables_qr: boolean;
  staff_tables_qr_access_until: string | null;
};

export type AppSession = {
  user: SessionUser;
  profile: SessionProfile;
  restaurant: SessionRestaurant;
};

export type SessionState =
  /** Sem sessão válida (sem cookie, token inválido ou expirado) */
  | { status: "anonymous" }
  /** Há sessão, mas não deu para ler o banco (Supabase fora do ar, erro de rede) */
  | { status: "unavailable" }
  /** Há sessão, mas não existe perfil visível para este usuário */
  | { status: "no-profile"; userId: string }
  /** Perfil existe, mas está desativado (ou o restaurante não está acessível) */
  | { status: "inactive"; userId: string }
  | { status: "ok"; session: AppSession };

export async function loadSessionState(supabase: SupabaseClient<Database>): Promise<SessionState> {
  let userId: string;
  let email: string | null;
  try {
    const { data, error } = await withTimeout(supabase.auth.getClaims());
    const sub = data?.claims?.sub;
    if (error || !sub) return { status: "anonymous" };
    userId = sub;
    email = typeof data.claims.email === "string" ? data.claims.email : null;
  } catch {
    // Supabase fora do ar na hora de renovar o token: tratamos como não logado.
    return { status: "anonymous" };
  }

  try {
    const { data: profile, error: profileError } = await withTimeout(
      supabase
        .from("profiles")
        .select("id, restaurant_id, full_name, role, active")
        .eq("id", userId)
        .maybeSingle(),
    );
    if (profileError) return { status: "unavailable" };
    if (!profile) return { status: "no-profile", userId };
    if (!profile.active) return { status: "inactive", userId };

    const { data: restaurant, error: restaurantError } = await withTimeout(
      supabase
        .from("restaurants")
        .select(
          "id, name, slug, staff_can_manage_menu, staff_menu_access_until, staff_can_manage_tables_qr, staff_tables_qr_access_until",
        )
        .eq("id", profile.restaurant_id)
        .maybeSingle(),
    );
    if (restaurantError) return { status: "unavailable" };
    if (!restaurant) return { status: "inactive", userId };

    return {
      status: "ok",
      session: {
        user: { id: userId, email },
        profile,
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          slug: restaurant.slug,
          staff_can_manage_menu: Boolean(restaurant.staff_can_manage_menu),
          staff_menu_access_until: restaurant.staff_menu_access_until ?? null,
          staff_can_manage_tables_qr: Boolean(restaurant.staff_can_manage_tables_qr),
          staff_tables_qr_access_until: restaurant.staff_tables_qr_access_until ?? null,
        },
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}
