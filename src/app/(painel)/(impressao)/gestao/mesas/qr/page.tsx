import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { ImpressaoQr, type QrDaMesa } from "@/components/gestao/impressao-qr";
import { AccessDenied } from "@/components/painel/access-denied";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireTablesQrAccess } from "@/lib/auth/session";
import { origemDosCabecalhos, resolverOrigemDoSite } from "@/lib/gestao/endereco-do-qr";
import { enderecoDaMesa } from "@/lib/gestao/impressao-qr";
import { desenharQr } from "@/lib/gestao/qr";
import { lerMesasDaGestao, lerRestauranteParaImpressao } from "@/lib/gestao/servidor";

export const metadata: Metadata = { title: "Imprimir QR codes" };

/**
 * G4, Imprimir QR codes (/gestao/mesas/qr, dono ou equipe com acesso liberado). Fica FORA da casca do
 * balcão (grupo de rotas `(impressao)`): é uma folha para imprimir, sem barra, sem turno e sem tela de
 * "Iniciar turno" na frente. O QR é desenhado aqui, no servidor (veja src/lib/gestao/qr.ts); o
 * navegador só recebe o caminho do desenho.
 */
export default function ImprimirQrPage({ searchParams }: PageProps<"/gestao/mesas/qr">) {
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
  searchParams: PageProps<"/gestao/mesas/qr">["searchParams"];
}) {
  try {
    await requireTablesQrAccess("/gestao/mesas/qr");
  } catch (error) {
    if (error instanceof AccessDeniedError) return <AccessDenied />;
    throw error;
  }

  const [mesas, restaurante, cabecalhos, consulta] = await Promise.all([
    lerMesasDaGestao(),
    lerRestauranteParaImpressao(),
    headers(),
    searchParams,
  ]);

  const origem = resolverOrigemDoSite({
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    origemAtual: origemDosCabecalhos(cabecalhos),
  });

  // Só as mesas ativas: o QR de uma mesa desativada responde "Não reconhecemos este código".
  const qrs: QrDaMesa[] = mesas
    .filter((m) => m.ativa)
    .map((m) => {
      const endereco = enderecoDaMesa(origem.origem, m.token);
      const qr = desenharQr(endereco);
      return { numero: m.numero, modulos: qr.modulos, caminho: qr.caminho, endereco };
    });

  const pedida = Number(Array.isArray(consulta.mesa) ? consulta.mesa[0] : consulta.mesa);

  return (
    <ImpressaoQr
      restaurante={restaurante.nome}
      mesas={qrs}
      mesaInicial={Number.isInteger(pedida) && pedida > 0 ? pedida : null}
      avisoDoDominio={origem.aviso}
    />
  );
}
