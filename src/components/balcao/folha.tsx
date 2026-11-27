"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { acaoDoEscNaBusca } from "@/lib/balcao/busca";
import { cn } from "@/lib/cn";

/**
 * Tecla Esc no campo de busca de uma folha: com texto, só limpa o texto (a folha continua aberta);
 * com o campo vazio, o Esc segue o caminho normal e fecha a folha (veja `acaoDoEscNaBusca`).
 */
export function aoTeclarNaBusca(texto: string, limpar: () => void) {
  return (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key !== "Escape" || acaoDoEscNaBusca(texto) !== "limpar") return;
    evento.preventDefault(); // o <dialog> não fecha neste toque
    limpar();
  };
}

/**
 * Folha do painel do balcão: um <dialog> nativo aberto com showModal(). O navegador cuida do foco
 * (preso dentro da folha), do Esc e do fundo inerte. O balcão é um computador (Chrome ou Edge), então
 * não há o problema do iPhone que fez a folha do cliente ser feita à mão.
 *
 * `posicao`: "centro" (confirmações e escolhas curtas), "direita" (comanda, Esgotados), "grande"
 * (Lançar pedido). O conteúdo só existe enquanto a folha está aberta, então cada abertura começa
 * limpa. Fecha com "Fechar", Esc ou um clique no fundo.
 */
export function Folha({
  aberta,
  aoFechar,
  titulo,
  children,
  rodape,
  posicao = "centro",
  testId,
}: {
  aberta: boolean;
  aoFechar: () => void;
  titulo: string;
  children: ReactNode;
  /** fica fixo embaixo, fora da rolagem (botões de confirmar) */
  rodape?: ReactNode;
  posicao?: "centro" | "direita" | "grande";
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const tituloId = useId();

  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (aberta && !dialogo.open) dialogo.showModal();
    if (!aberta && dialogo.open) dialogo.close();
  }, [aberta]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={tituloId}
      data-testid={testId}
      onClose={aoFechar}
      onClick={(e) => {
        if (e.target === e.currentTarget) aoFechar(); // clique no fundo
      }}
      className={cn(
        "bg-surface text-fg backdrop:bg-black/55",
        posicao === "centro" &&
          "m-auto w-[min(34rem,calc(100%-2rem))] rounded-card border-2 border-line-strong",
        posicao === "grande" &&
          "m-auto h-[min(52rem,calc(100dvh-2rem))] w-[min(56rem,calc(100%-2rem))] rounded-card border-2 border-line-strong",
        posicao === "direita" &&
          "mr-0 ml-auto h-dvh max-h-dvh w-[min(34rem,100%)] animate-slide-in-right border-y-0 border-r-0 border-l-2 border-line-strong",
      )}
    >
      {aberta ? (
        <div
          className={cn(
            "flex max-h-[inherit] flex-col",
            posicao !== "centro" && "h-full",
            posicao === "centro" && "max-h-[calc(100dvh-2rem)]",
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b-2 border-line px-5 py-4">
            <h2 id={tituloId} className="text-category text-fg">
              {titulo}
            </h2>
            <Button variant="secondary" onClick={aoFechar}>
              Fechar
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {rodape ? <footer className="border-t-2 border-line px-5 py-3">{rodape}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}
