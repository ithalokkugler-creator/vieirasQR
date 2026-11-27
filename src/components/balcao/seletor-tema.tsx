"use client";

import { useEffect, useSyncExternalStore } from "react";
import { MoonIcon, SunIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { applyTheme, readStoredTheme, storeTheme, type ThemeChoice } from "@/lib/theme";

/**
 * Seletor claro/escuro do painel do balcão (a luz do bar muda ao longo da noite): um botão que
 * alterna, com o ícone do tema em uso. A escolha vai para o
 * localStorage (tudo em try/catch: modo privado ou dados bloqueados só deixam de lembrar) e é
 * aplicada antes da primeira pintura por um script no layout (THEME_INIT_SCRIPT), então a tela não
 * pisca ao carregar. Sem escolha guardada, vale o tema do sistema, e o botão mostra qual é.
 */

const EVENTO = "vqr-tema";

function inscrever(aviso: () => void): () => void {
  const consulta = window.matchMedia("(prefers-color-scheme: dark)");
  window.addEventListener(EVENTO, aviso);
  consulta.addEventListener("change", aviso);
  return () => {
    window.removeEventListener(EVENTO, aviso);
    consulta.removeEventListener("change", aviso);
  };
}

/** O tema que está valendo agora (o atributo do <html> ou, sem ele, o do sistema). */
function temaEmUso(): "light" | "dark" {
  const atributo = document.documentElement.getAttribute("data-theme");
  if (atributo === "light" || atributo === "dark") return atributo;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Aplica o tema guardado. O script do layout raiz já faz isso na carga da página; quando se chega ao
 * painel por navegação interna (entrar -> /balcao) ele não roda de novo, então o painel repete aqui.
 */
export function aplicarTemaGuardado() {
  let guardado: ThemeChoice = "system";
  try {
    guardado = readStoredTheme(window.localStorage);
  } catch {
    guardado = "system";
  }
  if (guardado === "system") return;
  applyTheme(guardado, document.documentElement);
  window.dispatchEvent(new Event(EVENTO));
}

/**
 * Troca o tema sem transições: o texto muda de cor na hora, e um fundo que ainda estivesse
 * "deslizando" por 150 ms deixaria o texto sem contraste por um instante.
 */
function semTransicoes(trocar: () => void) {
  const raiz = document.documentElement;
  raiz.classList.add("sem-transicoes");
  trocar();
  // força o navegador a aplicar o estilo novo antes de religar as transições
  void window.getComputedStyle(raiz).backgroundColor;
  requestAnimationFrame(() => requestAnimationFrame(() => raiz.classList.remove("sem-transicoes")));
}

function escolher(escolha: ThemeChoice) {
  semTransicoes(() => applyTheme(escolha, document.documentElement));
  let guardou = false;
  try {
    guardou = storeTheme(window.localStorage, escolha);
  } catch {
    guardou = false;
  }
  void guardou; // sem armazenamento a escolha vale só até recarregar; não há o que avisar
  window.dispatchEvent(new Event(EVENTO));
}

export function SeletorTema({ className }: { className?: string }) {
  useEffect(() => aplicarTemaGuardado(), []);
  const tema = useSyncExternalStore(inscrever, temaEmUso, () => null);
  const escuro = tema === "dark";
  const Icone = escuro ? MoonIcon : SunIcon;

  return (
    <button
      type="button"
      aria-label="Tema escuro"
      aria-pressed={escuro}
      title={
        escuro ? "Tema escuro ligado. Toque para o claro." : "Tema claro. Toque para o escuro."
      }
      data-testid="tema-alternar"
      data-tema={tema ?? undefined}
      onClick={() => escolher(escuro ? "light" : "dark")}
      className={cn(
        "inline-flex min-h-btn items-center gap-2 rounded-control border-2 px-2.5 text-body font-bold",
        escuro
          ? "border-primary bg-primary-soft text-on-primary-soft"
          : "border-line-strong bg-surface text-fg hover:bg-surface-2",
        className,
      )}
    >
      <Icone />
      <span className="sr-only 2xl:not-sr-only">{escuro ? "Escuro" : "Claro"}</span>
    </button>
  );
}
