import type { Metadata } from "next";
import { Suspense } from "react";
import { TelaConfiguracoes } from "@/components/donos/tela-configuracoes";
import { AccessDenied } from "@/components/painel/access-denied";
import { Notice } from "@/components/ui/notice";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireOwner } from "@/lib/auth/session";
import { lerConfiguracoes } from "@/lib/donos/servidor";

export const metadata: Metadata = { title: "Configurações" };

/**
 * D3, Configurações (/dono/configuracoes, só dono). O proxy já devolve 403 ao funcionário; esta página
 * confere de novo (segunda checagem) e a função do banco que salva confere pela terceira vez.
 */
export default function ConfiguracoesPage() {
  return (
    <Suspense fallback={<div aria-hidden="true" className="mx-auto h-40 max-w-3xl px-4 py-8" />}>
      <ConfiguracoesConteudo />
    </Suspense>
  );
}

async function ConfiguracoesConteudo() {
  try {
    await requireOwner("/dono/configuracoes");
  } catch (error) {
    if (error instanceof AccessDeniedError) return <AccessDenied />;
    throw error;
  }

  let configuracoes;
  try {
    configuracoes = await lerConfiguracoes();
  } catch {
    return (
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-8">
        <h1 className="text-table text-fg">Configurações</h1>
        <Notice tone="danger">
          Não foi possível carregar as configurações agora. Recarregue a página em instantes.
        </Notice>
      </main>
    );
  }
  return <TelaConfiguracoes inicial={configuracoes} />;
}
