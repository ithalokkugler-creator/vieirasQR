import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/painel/access-denied";
import { TelaEstatisticas } from "@/components/estatisticas/tela-estatisticas";
import { Notice } from "@/components/ui/notice";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireOwner } from "@/lib/auth/session";
import { getPublicEnv } from "@/lib/env";
import { lerPeriodoDaUrl, enderecoDoPeriodo } from "@/lib/estatisticas/periodo";
import { lerDiaAtual, lerRelatorio } from "@/lib/estatisticas/servidor";

export const metadata: Metadata = { title: "Estatísticas" };

/**
 * D1, Estatísticas (/dono, só dono). O período vem do endereço (`?de=AAAA-MM-DD&ate=AAAA-MM-DD`), então
 * dá para recarregar e compartilhar; sem ele, vale "7 dias". O proxy já devolve 403 ao funcionário; esta
 * página confere de novo (segunda checagem), e a função do banco confere pela terceira vez.
 */
export default function DonoPage({ searchParams }: PageProps<"/dono">) {
  return (
    <Suspense fallback={<div aria-hidden="true" className="mx-auto h-40 max-w-7xl px-4 py-8" />}>
      <DonoConteudo searchParams={searchParams} />
    </Suspense>
  );
}

async function DonoConteudo({
  searchParams,
}: {
  searchParams: PageProps<"/dono">["searchParams"];
}) {
  try {
    await requireOwner("/dono");
  } catch (error) {
    // Funcionário que chegou até aqui. Qualquer outro erro, inclusive o redirect do Next, segue subindo.
    if (error instanceof AccessDeniedError) return <AccessDenied />;
    throw error;
  }

  const params = await searchParams;
  let dia;
  try {
    dia = await lerDiaAtual();
  } catch {
    return <Falha />;
  }
  const lido = lerPeriodoDaUrl(params, dia.hoje);

  let relatorio;
  try {
    relatorio = await lerRelatorio(lido.periodo);
  } catch {
    return <Falha />;
  }
  if (!relatorio.ok) {
    // somente_dono e sem_permissao: o papel mudou no meio do caminho
    if (relatorio.code === "somente_dono" || relatorio.code === "sem_permissao") {
      return <AccessDenied />;
    }
    return <Falha />;
  }

  return (
    <TelaEstatisticas
      relatorio={relatorio}
      periodo={lido.periodo}
      atalho={lido.atalho}
      hoje={dia.hoje}
      supabaseUrl={getPublicEnv().supabaseUrl}
      aviso={lido.aviso}
      enderecoDaPlanilha={enderecoDoPeriodo("/dono/exportar", lido.periodo)}
    />
  );
}

function Falha() {
  return (
    <main className="mx-auto max-w-7xl space-y-4 px-4 py-8">
      <h1 className="text-table text-fg">Estatísticas</h1>
      <Notice tone="danger">
        Não foi possível carregar as estatísticas agora. Recarregue a página em instantes.
      </Notice>
    </main>
  );
}
