import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ChamarAtendente } from "@/components/cliente/chamar-atendente";
import { ConferirPedido } from "@/components/cliente/conferir-pedido";
import { ErroCarregar } from "@/components/cliente/erro-carregar";
import { CLIENT_ROOT_ID } from "@/components/cliente/ids";
import { buttonClasses } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { loadClientPage } from "@/lib/pedidos/pagina";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Confira seu pedido",
  robots: { index: false, follow: false },
};

/** C3: conferir e enviar. Endereço de verdade, para o voltar do celular retornar ao cardápio. */
export default function PedidoPage({ params }: PageProps<"/m/[token]/pedido">) {
  return (
    <Suspense
      fallback={
        <main
          className="mx-auto min-h-dvh w-full max-w-client space-y-4 px-4 pt-4"
          aria-busy="true"
        >
          <p role="status" className="text-body text-muted">
            Carregando seu pedido...
          </p>
        </main>
      }
    >
      <ConferirDaMesa params={params} />
    </Suspense>
  );
}

async function ConferirDaMesa({ params }: { params: PageProps<"/m/[token]/pedido">["params"] }) {
  const { token } = await params;
  const data = await loadClientPage(token);

  if (data.kind === "not_found") notFound();
  if (data.kind === "error") return <ErroCarregar href={`/m/${token}/pedido`} token={token} />;
  if (data.kind === "empty") {
    return (
      <main id={CLIENT_ROOT_ID} className="mx-auto w-full max-w-client space-y-4 px-4 py-8">
        <Notice>{MESSAGES.cardapioVazio}</Notice>
        <Link href={`/m/${token}`} className={buttonClasses({ size: "lg", fullWidth: true })}>
          Voltar ao cardápio
        </Link>
        <ChamarAtendente token={token} variant="link" />
      </main>
    );
  }

  return (
    <ConferirPedido
      token={token}
      tableNumber={data.table.table_number}
      catalog={data.catalog}
      serviceFeePercent={data.menu.restaurant.service_fee_percent}
      closedMessage={data.closedMessage}
    />
  );
}
