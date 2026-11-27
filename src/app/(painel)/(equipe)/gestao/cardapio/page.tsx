import type { Metadata } from "next";
import { Suspense } from "react";
import { TelaCardapio } from "@/components/gestao/tela-cardapio";
import { AccessDenied } from "@/components/painel/access-denied";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireMenuAccess } from "@/lib/auth/session";
import { lerCardapioDaGestao, lerMesaDePrevia } from "@/lib/gestao/servidor";

export const metadata: Metadata = { title: "Cardápio" };

// Tela autenticada e em tempo real: sem casca estática possível (veja o layout do grupo (equipe)).
export const instant = false;

/** G1, Cardápio (/gestao/cardapio). Dentro da casca do balcão: o turno, o som e a conexão seguem vivos. */
export default function CardapioPage() {
  return (
    <Suspense
      fallback={<div aria-hidden="true" className="h-full animate-pulse bg-surface-2/40" />}
    >
      <CardapioConteudo />
    </Suspense>
  );
}

async function CardapioConteudo() {
  // Segunda checagem no servidor (o proxy já barra sem delegação): garante também que as leituras
  // abaixo só rodem em tempo de requisição (Cache Components).
  try {
    await requireMenuAccess("/gestao/cardapio");
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      return (
        <div className="h-full overflow-y-auto">
          <AccessDenied />
        </div>
      );
    }
    throw error;
  }
  const [dados, mesaDePrevia] = await Promise.all([lerCardapioDaGestao(), lerMesaDePrevia()]);
  return <TelaCardapio inicial={dados} mesaDePrevia={mesaDePrevia} />;
}
