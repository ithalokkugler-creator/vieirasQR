"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { NavItem } from "@/lib/painel-nav";

/**
 * "Mais": o acesso do dono ao que não é do dia a dia (Estatísticas, Mesas e QR, Funcionamento, Equipe e
 * Configurações). O funcionário nem vê o botão. Serve a barra do
 * balcão e a barra simples do /dono.
 *
 * Disclosure de navegação: o botão abre uma lista de links logo abaixo; Esc, um clique fora ou sair
 * dela com o Tab fecham. Item sem página ainda aparece como texto "em breve" (nada para clicar, nenhum
 * link quebrado).
 */
export function MenuMais({ itens, atual }: { itens: NavItem[]; atual: string | null }) {
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLLIElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const listaId = useId();

  useEffect(() => {
    if (!aberto) return;
    const aoClicarFora = (e: PointerEvent) => {
      if (e.target instanceof Node && !raiz.current?.contains(e.target)) setAberto(false);
    };
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setAberto(false);
      botao.current?.focus();
    };
    document.addEventListener("pointerdown", aoClicarFora);
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("pointerdown", aoClicarFora);
      document.removeEventListener("keydown", aoTeclar);
    };
  }, [aberto]);

  return (
    <li
      ref={raiz}
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setAberto(false);
      }}
    >
      <button
        ref={botao}
        type="button"
        data-testid="abrir-mais"
        aria-expanded={aberto}
        aria-controls={aberto ? listaId : undefined}
        onClick={() => setAberto((v) => !v)}
        className={cn(
          "inline-flex min-h-btn items-center gap-1 rounded-control px-2 text-body font-bold 2xl:px-2.5",
          atual ? "bg-primary text-on-primary" : "text-fg hover:bg-surface-2",
        )}
      >
        Mais
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="1.25rem"
          height="1.25rem"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cn("transition-transform", aberto && "rotate-180")}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {aberto ? (
        <ul
          id={listaId}
          data-testid="menu-mais"
          className="absolute top-full left-0 z-30 mt-1 w-60 space-y-1 rounded-card border-2 border-line-strong bg-surface p-1"
        >
          {itens.map((item) => (
            <li key={item.href}>
              {item.available ? (
                <Link
                  href={item.href}
                  aria-current={item.href === atual ? "page" : undefined}
                  onClick={() => setAberto(false)}
                  className={cn(
                    "flex min-h-btn items-center rounded-control px-3 text-body font-bold",
                    item.href === atual
                      ? "bg-primary text-on-primary"
                      : "text-fg hover:bg-surface-2",
                  )}
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  data-testid="item-em-breve"
                  className="flex min-h-btn items-center justify-between rounded-control px-3 text-body font-bold text-muted"
                >
                  {item.label} <span className="text-desc font-normal">em breve</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
