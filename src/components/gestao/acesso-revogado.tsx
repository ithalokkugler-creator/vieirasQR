import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

/**
 * Aviso exibido quando uma delegação temporária é revogada ou expira com a tela já aberta.
 * Substitui a interface de edição para impedir novas alterações e oferece volta rápida aos pedidos.
 */
export function AcessoRevogado({
  testId,
  titulo,
  mensagem,
}: {
  testId: string;
  titulo: string;
  mensagem: string;
}) {
  return (
    <main className="h-full overflow-y-auto" data-testid={testId}>
      <section className="mx-auto flex max-w-client flex-col items-center gap-6 px-4 py-16 text-center">
        <h1 className="text-category text-fg">{titulo}</h1>
        <p role="status" className="text-body text-muted">
          {mensagem}
        </p>
        <Link href="/balcao" className={buttonClasses({ variant: "secondary", size: "lg" })}>
          Voltar aos pedidos
        </Link>
      </section>
    </main>
  );
}
