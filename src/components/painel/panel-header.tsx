import { SeletorTema } from "@/components/balcao/seletor-tema";
import { Badge } from "@/components/ui/badge";
import { canAccessMenu, canAccessTablesQr } from "@/lib/auth/access";
import { requireStaff } from "@/lib/auth/session";
import { cn } from "@/lib/cn";
import { maisItemsFor, navItemsFor, ROLE_LABELS } from "@/lib/painel-nav";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PanelNav } from "./panel-nav";
import { SignOutButton } from "./sign-out-button";

async function balcaoFisicoOnline(restaurantId: string): Promise<boolean> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase
      .from("restaurants")
      .select("panel_last_seen_at")
      .eq("id", restaurantId)
      .maybeSingle();
    const lastSeenAt = data?.panel_last_seen_at ?? null;
    return Boolean(lastSeenAt && Date.now() - Date.parse(lastSeenAt) <= 2 * 60 * 1000);
  } catch {
    return false;
  }
}

/**
 * Barra do topo do painel (S1): nome do restaurante, navegação, status do balcão, tema,
 * "Olá, {nome}", papel e Sair.
 * Lê a sessão, então só é usada dentro de <Suspense> (Cache Components).
 */
export async function PanelHeader() {
  const session = await requireStaff();
  const { profile, restaurant } = session;
  const itens = navItemsFor(profile.role, {
    canManageMenu: canAccessMenu(session),
    canManageTablesQr: canAccessTablesQr(session),
  });
  const balcaoOnline = await balcaoFisicoOnline(restaurant.id);

  return (
    <header className="border-b-2 border-line bg-surface">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <p className="text-item text-fg">{restaurant.name}</p>
        <div className="order-3 w-full md:order-none md:w-auto md:flex-1">
          <PanelNav items={itens} maisItems={maisItemsFor(profile.role)} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span
            data-testid="status-balcao-fisico"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-control px-2.5 py-1 text-desc font-bold",
              balcaoOnline ? "bg-primary-soft text-on-primary-soft" : "bg-surface-2 text-muted",
            )}
          >
            <span aria-hidden="true" className="size-2.5 rounded-full bg-current" />
            {balcaoOnline ? "Balcão online" : "Balcão offline"}
          </span>
          <SeletorTema />
          <p className="hidden text-body text-fg xl:block">
            Olá, <strong>{profile.full_name}</strong>
          </p>
          <Badge>{ROLE_LABELS[profile.role]}</Badge>
          <SignOutButton />
        </div>
      </div>
    </header>
  );
}

export function PanelHeaderSkeleton() {
  return (
    <div aria-hidden="true" className="border-b-2 border-line bg-surface">
      <div className="mx-auto h-20 max-w-7xl px-4 py-3">
        <div className="h-12 w-64 animate-pulse rounded-control bg-surface-2" />
      </div>
    </div>
  );
}
