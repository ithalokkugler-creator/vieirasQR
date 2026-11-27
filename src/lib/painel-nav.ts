import type { SessionProfile } from "@/lib/auth/session-state";

export type NavItem = {
  label: string;
  href: string;
  /** false = ainda sem página (aparece desabilitado, com "em breve") */
  available: boolean;
};

export type PermissoesNav = {
  canManageMenu: boolean;
  canManageTablesQr: boolean;
};

const PEDIDOS_ITEM: NavItem = { label: "Pedidos", href: "/balcao", available: true };
const MESAS_ITEM: NavItem = { label: "Mesas", href: "/balcao/mesas", available: true };
const CARDAPIO_ITEM: NavItem = { label: "Cardápio", href: "/gestao/cardapio", available: true };
const HISTORICO_ITEM: NavItem = { label: "Histórico", href: "/balcao/historico", available: true };
const MESAS_QR_ITEM: NavItem = { label: "Mesas e QR", href: "/gestao/mesas", available: true };

/**
 * O que fica sempre à vista na barra do dono: só o trabalho do dia a dia. Com tudo do dono ao lado,
 * a barra quebrava em duas linhas a 1280 x 720 e roubava altura da fila.
 */
const BARRA_DO_DONO: NavItem[] = [PEDIDOS_ITEM, MESAS_ITEM, CARDAPIO_ITEM, HISTORICO_ITEM];

/**
 * O que é do dono, no menu "Mais" (o funcionário nem vê o botão; o proxy e as páginas também o barram).
 * Item sem página ainda (`available: false`) aparece desabilitado, com "em breve", sem link quebrado.
 */
const MAIS_DO_DONO: NavItem[] = [
  { label: "Estatísticas", href: "/dono", available: true },
  MESAS_QR_ITEM,
  { label: "Funcionamento", href: "/gestao/funcionamento", available: true },
  { label: "Equipe", href: "/dono/equipe", available: true },
  { label: "Configurações", href: "/dono/configuracoes", available: true },
];

export const ROLE_LABELS: Record<SessionProfile["role"], string> = {
  owner: "Dono",
  staff: "Funcionário",
};

/**
 * Itens à vista na barra do topo: dono vê o trabalho do dia a dia (incluindo Cardápio);
 * funcionário vê Pedidos, Mesas, Histórico e só ganha Cardápio / Mesas e QR quando liberados.
 */
export function navItemsFor(
  role: SessionProfile["role"] = "owner",
  perms?: Partial<PermissoesNav>,
): NavItem[] {
  if (role === "owner") return [...BARRA_DO_DONO];
  return [
    PEDIDOS_ITEM,
    MESAS_ITEM,
    ...(perms?.canManageMenu ? [CARDAPIO_ITEM] : []),
    HISTORICO_ITEM,
    ...(perms?.canManageTablesQr ? [MESAS_QR_ITEM] : []),
  ];
}

/** Itens do menu "Mais" da barra (vazio para o funcionário: o menu nem aparece). */
export function maisItemsFor(role: SessionProfile["role"]): NavItem[] {
  return role === "owner" ? [...MAIS_DO_DONO] : [];
}

/** Item ativo para o caminho atual: o de prefixo mais longo que combina. */
export function activeHref(pathname: string, items: NavItem[]): string | null {
  let best: NavItem | null = null;
  for (const item of items) {
    const matches = pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (matches && (!best || item.href.length > best.href.length)) best = item;
  }
  return best?.href ?? null;
}
