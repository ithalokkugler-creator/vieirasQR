import type { Metadata } from "next";
import { Suspense } from "react";
import { TelaMesasDaGestao } from "@/components/gestao/tela-mesas-da-gestao";
import { AccessDenied } from "@/components/painel/access-denied";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireTablesQrAccess } from "@/lib/auth/session";
import { lerMesasDaGestao, mesaParaATela } from "@/lib/gestao/servidor";

export const metadata: Metadata = { title: "Mesas e QR" };

// Tela autenticada: sem casca estática possível (veja o layout do grupo (equipe)).
export const instant = false;

// G3, Mesas: dono ou funcionário com acesso liberado (o proxy devolve 403 se negado; segunda checagem aqui).
export default function MesasPage() {
  return (
    <Suspense
      fallback={<div aria-hidden="true" className="h-full animate-pulse bg-surface-2/40" />}
    >
      <MesasConteudo />
    </Suspense>
  );
}

async function MesasConteudo() {
  try {
    await requireTablesQrAccess("/gestao/mesas");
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
  const mesas = await lerMesasDaGestao();
  // O token do QR fica no servidor: a tela só ganha número, lugares e situação.
  return <TelaMesasDaGestao inicial={mesas.map(mesaParaATela)} />;
}
