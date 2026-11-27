import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-client flex-col items-center justify-center gap-6 px-4 py-8 text-center">
      <h1 className="text-category text-fg">VieirasQR</h1>
      <p className="text-body text-muted">
        Pedidos de bebidas pelo celular, direto da mesa para o balcão.
      </p>
      <Link href="/entrar" className={buttonClasses({ variant: "secondary", size: "lg" })}>
        Entrar (equipe)
      </Link>
    </main>
  );
}
