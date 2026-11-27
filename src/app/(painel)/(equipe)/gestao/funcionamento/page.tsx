import type { Metadata } from "next";
import { Suspense } from "react";
import { TelaFuncionamento } from "@/components/gestao/tela-funcionamento";
import { AccessDenied } from "@/components/painel/access-denied";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireOwner } from "@/lib/auth/session";
import { lerFuncionamento } from "@/lib/gestao/servidor";

export const metadata: Metadata = { title: "Funcionamento" };

// Tela autenticada: sem casca estática possível (veja o layout do grupo (equipe)).
export const instant = false;

// G5, Funcionamento: só o dono entra (o proxy devolve 403 ao funcionário; esta é a segunda checagem).
export default function FuncionamentoPage() {
  return (
    <Suspense
      fallback={<div aria-hidden="true" className="h-full animate-pulse bg-surface-2/40" />}
    >
      <FuncionamentoConteudo />
    </Suspense>
  );
}

async function FuncionamentoConteudo() {
  try {
    await requireOwner("/gestao/funcionamento");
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
  const funcionamento = await lerFuncionamento();
  return <TelaFuncionamento inicial={funcionamento} />;
}
