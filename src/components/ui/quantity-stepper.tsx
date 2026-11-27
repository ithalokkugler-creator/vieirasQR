import { Button } from "./button";
import { MinusIcon, PlusIcon } from "./icons";
import { cn } from "@/lib/cn";

type QuantityStepperProps = {
  value: number;
  /** Nome da bebida, usado nos rótulos para leitor de tela */
  label: string;
  onDecrement?: () => void;
  onIncrement?: () => void;
  /** Trava o "−" (ex.: na conferência, 1 unidade é o mínimo: para tirar a bebida existe "Remover") */
  decrementDisabled?: boolean;
  /** Trava o "+" (ex.: limite de 20 unidades) */
  incrementDisabled?: boolean;
  className?: string;
};

/** Contador "− 2 +": botões de 48 x 48 px com 8 px entre eles e o número (preparação, 9.4). */
export function QuantityStepper({
  value,
  label,
  onDecrement,
  onIncrement,
  decrementDisabled,
  incrementDisabled,
  className,
}: QuantityStepperProps) {
  return (
    <div
      role="group"
      aria-label={`Quantidade de ${label}`}
      className={cn("flex items-center gap-2", className)}
    >
      <Button
        variant="secondary"
        size="icon"
        aria-label={`Tirar uma unidade de ${label}`}
        onClick={onDecrement}
        disabled={decrementDisabled}
      >
        <MinusIcon />
      </Button>
      <output aria-live="polite" className="min-w-8 text-center text-item text-fg tabular-nums">
        {value}
      </output>
      <Button
        size="icon"
        aria-label={`Adicionar uma unidade de ${label}`}
        onClick={onIncrement}
        disabled={incrementDisabled}
      >
        <PlusIcon />
      </Button>
    </div>
  );
}
