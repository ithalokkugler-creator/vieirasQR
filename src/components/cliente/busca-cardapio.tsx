"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { CLIENT_ROOT_ID } from "./ids";

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function applyMenuFilter(query: string, nonAlcoholicOnly: boolean): boolean {
  const root = document.getElementById(CLIENT_ROOT_ID);
  if (!root) return false;

  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const hasFilter = terms.length > 0 || nonAlcoholicOnly;

  for (const item of root.querySelectorAll<HTMLElement>("[data-product-item]")) {
    if (!hasFilter) {
      item.hidden = false;
      continue;
    }
    const isAlcoholic = item.dataset.alcoholic === "true";
    const text = normalize(item.dataset.searchText ?? "");
    const matches =
      (!nonAlcoholicOnly || !isAlcoholic) && terms.every((term) => text.includes(term));
    item.hidden = !matches;
  }

  for (const sec of root.querySelectorAll<HTMLElement>("[data-featured-section]")) {
    sec.hidden = hasFilter;
  }

  for (const sec of root.querySelectorAll<HTMLElement>("[data-category-section]")) {
    if (!hasFilter) {
      sec.hidden = false;
      continue;
    }
    const items = sec.querySelectorAll<HTMLElement>("[data-product-item]");
    sec.hidden = Array.from(items).every((item) => item.hidden);
  }

  if (!hasFilter) return false;

  return !Array.from(root.querySelectorAll<HTMLElement>("[data-product-item]")).some(
    (item) => !item.hidden && !item.closest<HTMLElement>("[data-featured-section]")?.hidden,
  );
}

/**
 * Busca rápida e filtro "Sem álcool" do cardápio (renderizado só quando há >= 12 bebidas).
 * Opera direto sobre o DOM já entregue pelo servidor dentro de `#${CLIENT_ROOT_ID}` sem duplicar dados.
 */
export function BuscaCardapio() {
  const [query, setQuery] = useState("");
  const [nonAlcoholicOnly, setNonAlcoholicOnly] = useState(false);
  const [empty, setEmpty] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    applyMenuFilter(query, nonAlcoholicOnly);
  }, [query, nonAlcoholicOnly]);

  const updateFilter = (nextQuery: string, nextNonAlcoholic: boolean) => {
    setQuery(nextQuery);
    setNonAlcoholicOnly(nextNonAlcoholic);
    setEmpty(applyMenuFilter(nextQuery, nextNonAlcoholic));
  };

  const reset = () => {
    updateFilter("", false);
    inputRef.current?.focus();
  };

  return (
    <div className="space-y-3 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-36">
          <span className="sr-only">Buscar bebida</span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => updateFilter(event.target.value, nonAlcoholicOnly)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                updateFilter("", nonAlcoholicOnly);
              }
            }}
            placeholder="Buscar bebida..."
            autoComplete="off"
            data-testid="busca-cardapio"
            className="block min-h-btn w-full min-w-0 rounded-control border-2 border-line-strong bg-surface pr-4 pl-11 text-body text-fg placeholder:text-muted"
          />
        </label>

        <button
          type="button"
          aria-pressed={nonAlcoholicOnly}
          data-testid="filtro-sem-alcool"
          onClick={() => updateFilter(query, !nonAlcoholicOnly)}
          className={cn(
            "inline-flex min-h-btn max-w-full min-w-btn shrink-0 items-center justify-center rounded-control border-2 px-4 text-center text-body font-bold select-none",
            "transition-colors duration-150",
            nonAlcoholicOnly
              ? "border-fg bg-fg text-page"
              : "border-line-strong bg-surface text-fg hover:bg-surface-2",
          )}
        >
          Sem álcool
        </button>
      </div>

      {empty && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-line bg-surface p-4"
        >
          <p className="text-body text-fg">Nenhuma bebida encontrada.</p>
          <button
            type="button"
            data-testid="limpar-busca-cardapio"
            onClick={reset}
            className="min-h-btn min-w-btn rounded-control border-2 border-line-strong bg-surface px-4 text-body font-bold text-fg hover:bg-surface-2"
          >
            Limpar busca
          </button>
        </div>
      )}
    </div>
  );
}
