import type { Metadata } from "next";
import { Suspense } from "react";
import { TelaEquipe } from "@/components/donos/tela-equipe";
import { AccessDenied } from "@/components/painel/access-denied";
import { Notice } from "@/components/ui/notice";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireOwner } from "@/lib/auth/session";
import { lerDelegacoes, lerEquipe } from "@/lib/donos/servidor";

export const metadata: Metadata = { title: "Equipe" };

/**
 * D2, Equipe (/dono/equipe, só dono). O proxy já devolve 403 ao funcionário; esta página confere de novo
 * (segunda checagem) e a função do banco que lista as contas confere pela terceira vez.
 */
export default function EquipePage() {
  return (
    <Suspense fallback={<div aria-hidden="true" className="mx-auto h-40 max-w-3xl px-4 py-8" />}>
      <EquipeConteudo />
    </Suspense>
  );
}

async function EquipeConteudo() {
  try {
    await requireOwner("/dono/equipe");
  } catch (error) {
    if (error instanceof AccessDeniedError) return <AccessDenied />;
    throw error;
  }

  let leitura;
  let delegacoes;
  try {
    [leitura, delegacoes] = await Promise.all([lerEquipe(), lerDelegacoes()]);
  } catch {
    return <Falha />;
  }
  if (!leitura.ok) return <AccessDenied />;
  return <TelaEquipe inicial={leitura.membros} delegacoesInicial={delegacoes} />;
}

function Falha() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <h1 className="text-table text-fg">Equipe</h1>
      <Notice tone="danger">
        Não foi possível carregar a equipe agora. Recarregue a página em instantes.
      </Notice>
    </main>
  );
}
