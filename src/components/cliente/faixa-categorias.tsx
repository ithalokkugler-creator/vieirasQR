"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { cn } from "@/lib/cn";
import { categorySectionId } from "./ids";

export type CategoryTab = { id: string; label: string };

/**
 * Faixa de categorias que gruda no topo ao rolar. Tocar numa categoria rola até a seção (a seção
 * tem scroll-margin para não ficar atrás da faixa); a categoria ativa acompanha a rolagem.
 * Sem JavaScript os botões são âncoras comuns e continuam levando à seção.
 * A última categoria aparece cortada na borda: é o que avisa que a faixa desliza.
 */
export function FaixaCategorias({ tabs }: { tabs: CategoryTab[] }) {
  const [active, setActive] = useState(tabs[0]?.id ?? "");
  const navRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const locked = useRef(false); // rolagem por toque em andamento: a rolagem não muda a ativa

  // Categoria ativa conforme a rolagem: a última cujo título já passou por baixo da faixa.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (locked.current) return;
      const barBottom = navRef.current?.getBoundingClientRect().bottom ?? 0;
      let current = tabs[0]?.id ?? "";
      for (const tab of tabs) {
        const section = document.getElementById(categorySectionId(tab.id));
        if (section && section.getBoundingClientRect().top <= barBottom + 24) current = tab.id;
      }
      const atEnd =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      if (atEnd && tabs.length > 0) current = tabs[tabs.length - 1].id;
      setActive(current);
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    frame = requestAnimationFrame(update);
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [tabs]);

  // Mantém a categoria ativa à vista dentro da própria faixa.
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>("[aria-current='true']");
    if (!strip || !tab) return;
    const left = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior: "auto" });
  }, [active]);

  const go = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    const section = document.getElementById(categorySectionId(id));
    if (!section) return; // sem a seção, deixa o navegador seguir o link
    event.preventDefault();
    setActive(id);
    // Durante a rolagem do toque a categoria ativa não segue a rolagem; solta no fim dela (scrollend,
    // onde existe) ou depois de 1,5 s, e confere onde a página parou.
    locked.current = true;
    let timer = 0;
    const release = () => {
      clearTimeout(timer);
      window.removeEventListener("scrollend", release);
      locked.current = false;
      window.dispatchEvent(new Event("scroll"));
    };
    window.addEventListener("scrollend", release, { once: true });
    timer = window.setTimeout(release, 1500);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  return (
    <nav
      ref={navRef}
      aria-label="Categorias"
      className="sticky top-0 z-20 -mx-4 mt-4 border-t border-b border-line bg-page"
    >
      <div
        ref={stripRef}
        className="relative flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 py-2 [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === active;
          return (
            <a
              key={tab.id}
              href={`#${categorySectionId(tab.id)}`}
              aria-current={isActive ? "true" : undefined}
              onClick={(event) => go(event, tab.id)}
              className={cn(
                "inline-flex min-h-btn shrink-0 items-center rounded-control border-2 px-4 text-body font-bold whitespace-nowrap select-none",
                isActive
                  ? "border-primary bg-primary-soft text-on-primary-soft"
                  : "border-line-strong bg-surface text-fg",
              )}
            >
              {tab.label}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
