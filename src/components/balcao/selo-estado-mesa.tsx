import { cn } from "@/lib/cn";
import { ROTULO_ESTADO_MESA, type EstadoMesa } from "@/lib/balcao/mesas";

/** Cor do selo de cada estado (fundo cheio com texto, sempre com a palavra do estado). */
export const ESTILO_DO_ESTADO: Record<EstadoMesa, { selo: string; faixa: string }> = {
  livre: { selo: "border border-line-strong bg-surface-2 text-fg", faixa: "bg-line-strong" },
  ocupada: { selo: "bg-primary-soft text-on-primary-soft", faixa: "bg-primary" },
  novo: { selo: "bg-state-new text-on-state-new", faixa: "bg-state-new" },
  em_preparo: { selo: "bg-state-prep text-on-state-prep", faixa: "bg-state-prep" },
  chamando: { selo: "bg-state-call text-on-state-call", faixa: "bg-state-call" },
  faltando: { selo: "bg-danger text-on-danger", faixa: "bg-danger animate-stripe-pulse" },
  bloqueada: { selo: "bg-danger text-on-danger", faixa: "bg-state-late" },
};

export function SeloDoEstado({ estado, className }: { estado: EstadoMesa; className?: string }) {
  return (
    <span
      data-testid="estado-da-mesa"
      className={cn(
        "inline-flex items-center rounded-control px-2.5 py-1 text-desc font-bold tracking-wide",
        ESTILO_DO_ESTADO[estado].selo,
        className,
      )}
    >
      {ROTULO_ESTADO_MESA[estado]}
    </span>
  );
}
