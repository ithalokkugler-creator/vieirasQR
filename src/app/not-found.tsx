import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-client flex-col items-center justify-center gap-6 px-4 py-8 text-center">
      <h1 className="text-category text-fg">Página não encontrada</h1>
      <p className="text-body text-muted">O endereço não existe ou mudou de lugar.</p>
      <Link href="/" className={buttonClasses({ variant: "secondary" })}>
        Voltar ao início
      </Link>
    </main>
  );
}
