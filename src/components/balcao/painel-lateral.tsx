import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/**
 * A coluna da direita das telas S1 e S2 (pedido selecionado, comanda da mesa).
 *
 * De 1280 px para cima é a terceira coluna, sempre à vista. No tablet deitado (1024 x 768) ela abre
 * POR CIMA do resto, deslizando da direita, e a fila continua à esquerda, sem perder o lugar:
 * fechada fica fora da tela e invisível (nem foco, nem leitor de tela). O pai precisa ser `relative`.
 */
export function PainelLateral({
  aberto,
  aoFechar,
  rotulo,
  testId,
  children,
}: {
  aberto: boolean;
  aoFechar: () => void;
  rotulo: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={rotulo}
      data-testid={testId}
      data-aberto={aberto}
      className={cn(
        "flex min-h-0 flex-col border-l-2 border-line bg-surface",
        "max-[1279px]:absolute max-[1279px]:inset-y-0 max-[1279px]:right-0 max-[1279px]:z-20 max-[1279px]:w-[min(27rem,100%)]",
        "max-[1279px]:transition-[transform,visibility] max-[1279px]:duration-200",
        !aberto && "max-[1279px]:invisible max-[1279px]:translate-x-full",
      )}
    >
      <div className="flex justify-end border-b-2 border-line p-2 min-[1280px]:hidden">
        <Button variant="secondary" onClick={aoFechar} data-testid="fechar-painel-lateral">
          Fechar
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </aside>
  );
}
