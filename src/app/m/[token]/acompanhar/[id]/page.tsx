import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AcompanharPedido } from "@/components/cliente/acompanhar-pedido";
import { ChamarAtendente } from "@/components/cliente/chamar-atendente";
import { ErroCarregar } from "@/components/cliente/erro-carregar";
import { CLIENT_ROOT_ID } from "@/components/cliente/ids";
import { buttonClasses } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { toOrderView } from "@/lib/pedidos/acompanhamento";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { getOrderLive } from "@/lib/pedidos/pedido";

export const metadata: Metadata = {
  title: "Seu pedido",
  robots: { index: false, follow: false },
};

/**
 * C4: confirmação pós-pedido (ou aviso de cancelamento). O endereço leva só o id do pedido (e o
 * token da mesa, para os botões de voltar e comanda), então a tela funciona mesmo sem nada guardado
 * no aparelho. O estado inicial vem do servidor dentro do <Suspense> (ao vivo, nunca em cache).
 */
export default function AcompanharPage({ params }: PageProps<"/m/[token]/acompanhar/[id]">) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto min-h-dvh w-full max-w-client px-4 pt-8" aria-busy="true">
          <p role="status" className="text-body text-muted">
            Carregando seu pedido...
          </p>
        </main>
      }
    >
      <PedidoDaMesa params={params} />
    </Suspense>
  );
}

async function PedidoDaMesa({
  params,
}: {
  params: PageProps<"/m/[token]/acompanhar/[id]">["params"];
}) {
  const { token, id } = await params;

  let result;
  try {
    result = await getOrderLive(id);
  } catch {
    return <ErroCarregar href={`/m/${token}/acompanhar/${id}`} token={token} />;
  }

  if (!result.ok) {
    return (
      <main id={CLIENT_ROOT_ID} className="mx-auto w-full max-w-client space-y-4 px-4 py-8">
        <Notice tone="danger" data-testid="pedido-nao-encontrado">
          {MESSAGES.pedidoNaoEncontrado}
        </Notice>
        <Link href={`/m/${token}`} className={buttonClasses({ size: "lg", fullWidth: true })}>
          Voltar ao cardápio
        </Link>
        <ChamarAtendente token={token} variant="link" />
      </main>
    );
  }

  return <AcompanharPedido token={token} initial={toOrderView(result)} />;
}
