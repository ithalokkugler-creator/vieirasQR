"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Aviso de "alterações não salvas" quando a pessoa tenta SAIR da tela com o editor sujo:
 *   - fechar a aba ou recarregar: o aviso do próprio navegador (`beforeunload`);
 *   - clicar num link do próprio site (a barra do topo: Pedidos, Mesas, Histórico...): o clique é
 *     interrompido e `perguntar` recebe a continuação; a tela mostra a pergunta em frase simples e,
 *     se a pessoa confirmar, chama a continuação (a navegação que ela tinha pedido).
 * O Next não tem um jeito oficial de barrar a navegação entre páginas, então o clique é interceptado
 * na fase de captura (antes do `<Link>` do Next).
 */
export function useGuardaDeSaida(ativo: boolean, perguntar: (continuar: () => void) => void) {
  const router = useRouter();
  const perguntarRef = useRef(perguntar);
  useEffect(() => {
    perguntarRef.current = perguntar;
  });

  useEffect(() => {
    if (!ativo) return;

    const aoSairDaAba = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    const aoClicar = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      if (link.target && link.target !== "_self") return;
      if (link.hasAttribute("download")) return;
      const destino = new URL(link.href, window.location.href);
      if (destino.origin !== window.location.origin) return;
      if (
        destino.pathname === window.location.pathname &&
        destino.search === window.location.search
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      perguntarRef.current(() =>
        router.push(`${destino.pathname}${destino.search}${destino.hash}`),
      );
    };

    window.addEventListener("beforeunload", aoSairDaAba);
    document.addEventListener("click", aoClicar, true);
    return () => {
      window.removeEventListener("beforeunload", aoSairDaAba);
      document.removeEventListener("click", aoClicar, true);
    };
  }, [ativo, router]);
}
