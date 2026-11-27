import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

type InterruptorProps = Omit<ComponentProps<"button">, "onChange" | "role" | "children"> & {
  /** ligado = "sim": bolinha à direita e trilho na cor de destaque (ex.: Disponível) */
  ligado: boolean;
  onChange: (ligado: boolean) => void;
  /** Palavra que acompanha o interruptor (a cor nunca vem sozinha): "Disponível" */
  rotuloLigado: string;
  /** "ESGOTADO", "Desligado"... */
  rotuloDesligado: string;
  /** O estado desligado é um alerta (ex.: ESGOTADO): a palavra sai em vermelho, sempre com o texto. */
  desligadoEhAlerta?: boolean;
};

/**
 * Interruptor de 48 px de altura, no padrão que todo mundo reconhece: ligado = bolinha à DIREITA e
 * trilho na cor de destaque (verde); desligado = bolinha à ESQUERDA e trilho neutro. Sempre com a
 * palavra do estado ao lado (a cor nunca vem sozinha). role="switch" e aria-checked coerentes com o
 * visual: aria-checked="true" é o lado direito. O leitor de tela anuncia o nome (aria-label) e o estado.
 */
export function Interruptor({
  ligado,
  onChange,
  rotuloLigado,
  rotuloDesligado,
  desligadoEhAlerta = false,
  className,
  ...props
}: InterruptorProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      onClick={() => onChange(!ligado)}
      className={cn(
        "inline-flex min-h-btn items-center gap-3 rounded-control px-2 text-body font-bold disabled:cursor-not-allowed disabled:opacity-50",
        !ligado && desligadoEhAlerta ? "text-danger" : "text-fg",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative h-8 w-14 shrink-0 rounded-full border-2 transition-colors duration-150",
          ligado ? "border-primary bg-primary" : "border-line-strong bg-surface-2",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-6 rounded-full transition-[left] duration-150",
            ligado ? "left-[1.625rem] bg-on-primary" : "left-0.5 bg-muted",
          )}
        />
      </span>
      <span className="min-w-[6.5rem] text-left">{ligado ? rotuloLigado : rotuloDesligado}</span>
    </button>
  );
}
