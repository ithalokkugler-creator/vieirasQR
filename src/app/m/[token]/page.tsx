import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CardapioView } from "@/components/cliente/cardapio-view";
import { ChamarAtendente } from "@/components/cliente/chamar-atendente";
import { ErroCarregar } from "@/components/cliente/erro-carregar";
import { EsqueletoCardapio } from "@/components/cliente/esqueleto";
import { CLIENT_ROOT_ID } from "@/components/cliente/ids";
import { TopoMesa } from "@/components/cliente/topo-mesa";
import { Notice } from "@/components/ui/notice";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { loadClientPage } from "@/lib/pedidos/pagina";

export const metadata: Metadata = {
  title: "Cardápio",
  robots: { index: false, follow: false },
};

/**
 * C1: o cardápio da mesa. A mesa vem ao vivo e o cardápio do cache (veja lib/pedidos/cardapio.ts);
 * os dois são lidos dentro do <Suspense>, que é o que o Cache Components exige para tudo que depende
 * da requisição. O esqueleto aparece no mesmo instante e o cardápio chega em seguida, já em HTML.
 */
export default function CardapioPage({ params }: PageProps<"/m/[token]">) {
  return (
    <Suspense fallback={<EsqueletoCardapio />}>
      <CardapioDaMesa params={params} />
    </Suspense>
  );
}

async function CardapioDaMesa({ params }: { params: PageProps<"/m/[token]">["params"] }) {
  const { token } = await params;
  const data = await loadClientPage(token);

  if (data.kind === "not_found") notFound(); // not-found.tsx: "Não reconhecemos este código."
  if (data.kind === "error") return <ErroCarregar href={`/m/${token}`} token={token} />;

  if (data.kind === "empty") {
    return (
      <main id={CLIENT_ROOT_ID} className="mx-auto w-full max-w-client space-y-4 px-4 pb-8">
        <TopoMesa
          restaurantName={data.table.restaurant_name}
          tableNumber={data.table.table_number}
          instruction={false}
        >
          <ChamarAtendente token={token} />
        </TopoMesa>
        <Notice>{MESSAGES.cardapioVazio}</Notice>
      </main>
    );
  }

  return (
    <CardapioView
      token={token}
      table={data.table}
      menu={data.menu}
      catalog={data.catalog}
      closedMessage={data.closedMessage}
    />
  );
}
