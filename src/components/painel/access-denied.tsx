import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

/** Tela de "Acesso negado" (funcionário tentando abrir uma área só do dono). */
export function AccessDenied() {
  return (
    <section className="mx-auto flex max-w-client flex-col items-center gap-6 px-4 py-16 text-center">
      <h1 className="text-category text-fg">Acesso negado</h1>
      <p className="text-body text-muted">
        Esta área é só do dono do restaurante. Se você precisa dela, fale com o dono.
      </p>
      <Link href="/balcao" className={buttonClasses({ variant: "secondary", size: "lg" })}>
        Voltar ao painel
      </Link>
    </section>
  );
}
