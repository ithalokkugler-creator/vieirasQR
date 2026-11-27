"use client";

import { cn } from "@/lib/cn";
import { useAcoes } from "./painel-contexto";

/**
 * O aviso do resultado de cada ação ("Pedido em preparo.", "Pedido recusado.", a recusa em
 * português). Fica na base da tela, some sozinho e é anunciado pelo leitor de tela. O contêiner existe
 * sempre (uma região viva precisa existir antes de o texto chegar).
 */
export function AvisoAcao() {
  const { aviso, limparAviso } = useAcoes();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      <div
        role={aviso?.tipo === "erro" ? "alert" : "status"}
        aria-live={aviso?.tipo === "erro" ? "assertive" : "polite"}
        data-testid="aviso-acao"
        data-tipo={aviso?.tipo}
        className={cn(
          "flex max-w-2xl items-center gap-3 rounded-control border-2 px-5 py-3 text-body font-bold",
          aviso
            ? aviso.tipo === "erro"
              ? "pointer-events-auto border-danger bg-danger text-on-danger"
              : "pointer-events-auto border-fg bg-fg text-page"
            : "invisible border-transparent",
        )}
      >
        <span>{aviso?.texto}</span>
        {aviso?.acao ? (
          <button
            type="button"
            data-testid="aviso-acao-botao"
            onClick={() => {
              const executarAcao = aviso.acao!.executar;
              limparAviso();
              executarAcao();
            }}
            className={cn(
              "shrink-0 rounded-control px-3 py-1 text-desc font-bold transition-[filter] duration-150 hover:brightness-95 active:brightness-90",
              aviso.tipo === "erro"
                ? "bg-on-danger text-danger focus-visible:outline-on-danger"
                : "bg-page text-fg focus-visible:outline-page",
            )}
          >
            {aviso.acao.rotulo}
          </button>
        ) : null}
      </div>
    </div>
  );
}
