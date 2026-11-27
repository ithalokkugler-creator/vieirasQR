import type { Metadata } from "next";
import { Suspense } from "react";
import { CardapioImpressoPagina } from "@/components/gestao/cardapio-impresso";
import { AccessDenied } from "@/components/painel/access-denied";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireMenuAccess } from "@/lib/auth/session";
import { montarCardapioImpresso } from "@/lib/gestao/cardapio-impresso";
import { lerCardapioDaGestao, lerRestauranteParaImpressao } from "@/lib/gestao/servidor";

export const metadata: Metadata = { title: "Imprimir cardápio" };

/**
 * Imprimir cardápio (/gestao/cardapio/imprimir, dono ou equipe com acesso ao cardápio): a página A4
 * do cardápio físico (seção 15.1), montada na hora a partir do cadastro. Fora da casca do balcão
 * (grupo `(impressao)`): é uma folha, sem barra e sem tela de turno na frente.
 */
export default function ImprimirCardapioPage({
  searchParams,
}: PageProps<"/gestao/cardapio/imprimir">) {
  return (
    <Suspense
      fallback={<div aria-hidden="true" className="min-h-dvh animate-pulse bg-surface-2/40" />}
    >
      <Conteudo searchParams={searchParams} />
    </Suspense>
  );
}

async function Conteudo({
  searchParams,
}: {
  searchParams: PageProps<"/gestao/cardapio/imprimir">["searchParams"];
}) {
  try {
    await requireMenuAccess("/gestao/cardapio/imprimir");
  } catch (error) {
    if (error instanceof AccessDeniedError) return <AccessDenied />;
    throw error;
  }
  const [cardapio, restaurante, consulta] = await Promise.all([
    lerCardapioDaGestao(),
    lerRestauranteParaImpressao(),
    searchParams,
  ]);
  const marcar = consulta.esgotadas === "marcar";

  const folha = montarCardapioImpresso({
    restaurante: restaurante.nome,
    categorias: cardapio.categorias,
    taxaDeServicoPercentual: restaurante.taxaDeServicoPercentual,
    agora: new Date(),
    fuso: restaurante.fuso,
    marcarEsgotadas: marcar,
  });

  return (
    <CardapioImpressoPagina
      cardapio={folha}
      hrefMarcar={{
        href: marcar ? "/gestao/cardapio/imprimir" : "/gestao/cardapio/imprimir?esgotadas=marcar",
        marcando: marcar,
      }}
    />
  );
}
