"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { activeHref, type NavItem } from "@/lib/painel-nav";
import { MenuMais } from "./menu-mais";

const BASE = "inline-flex min-h-btn items-center rounded-control px-4 text-body font-bold";

/**
 * Navegação da barra simples do /dono: os mesmos itens da barra do balcão e, para o dono, o menu "Mais".
 * Itens sem página ainda aparecem desabilitados.
 */
export function PanelNav({ items, maisItems = [] }: { items: NavItem[]; maisItems?: NavItem[] }) {
  const pathname = usePathname();
  const current = activeHref(pathname, items);
  const currentNoMais = activeHref(pathname, maisItems);

  return (
    <nav aria-label="Principal">
      <ul className="flex flex-wrap gap-1">
        {items.map((item) => (
          <li key={item.href}>
            {item.available ? (
              <Link
                href={item.href}
                aria-current={item.href === current ? "page" : undefined}
                className={cn(
                  BASE,
                  item.href === current
                    ? "bg-primary text-on-primary"
                    : "text-fg hover:bg-surface-2",
                )}
              >
                {item.label}
              </Link>
            ) : (
              <span aria-disabled="true" className={cn(BASE, "text-muted")}>
                {item.label}
                <span className="ml-2 text-desc font-normal">em breve</span>
              </span>
            )}
          </li>
        ))}
        {maisItems.length > 0 ? <MenuMais itens={maisItems} atual={currentNoMais} /> : null}
      </ul>
    </nav>
  );
}
