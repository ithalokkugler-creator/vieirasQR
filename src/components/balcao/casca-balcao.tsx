"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { AvisoAcao } from "./aviso-acao";
import { BarraBalcao } from "./barra-balcao";
import { Faixas } from "./faixas";
import { FolhasProvider } from "./folhas-do-balcao";
import { useAcoes, usePainelDoBalcao } from "./painel-contexto";
import { TelaTurno } from "./tela-turno";

/**
 * A casca das telas do balcão (dentro do PainelProvider): enquanto o turno não foi liberado, só a S0
 * (iniciar turno); depois, barra do topo, faixas de estado e a página da vez (S1, S2 ou S3). A tela
 * ocupa exatamente a janela (nada de rolagem da página): as colunas rolam por dentro.
 */
export function CascaBalcao({ children }: { children: ReactNode }) {
  const { liberado, modoEdicao } = useAcoes();
  const pathname = usePathname();

  if (!liberado) {
    return (
      <>
        <TelaTurno />
        <AvisoAcao />
      </>
    );
  }

  return (
    <FolhasProvider>
      <div className="flex h-dvh flex-col overflow-hidden">
        <BarraBalcao />
        <Faixas />
        <div className="relative min-h-0 flex-1">
          {modoEdicao && pathname.startsWith("/balcao") ? (
            <SoComTurno />
          ) : (
            <ConteudoOuEstado>{children}</ConteudoOuEstado>
          )}
        </div>
      </div>
      <AvisoAcao />
    </FolhasProvider>
  );
}

/**
 * Sem retrato ainda: "Lendo os pedidos..." enquanto a primeira leitura corre; se a leitura falhou
 * (o servidor não conseguiu e o navegador também não), uma mensagem clara com "Tentar de novo".
 */
function ConteudoOuEstado({ children }: { children: ReactNode }) {
  const { snapshot, estado, rebuscar } = usePainelDoBalcao();
  if (snapshot) return <>{children}</>;

  const falhou = estado.falhasDeRebusca > 0;
  return (
    <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-6 px-6 text-center">
      {falhou ? (
        <>
          <Notice tone="danger" data-testid="erro-retrato">
            Não conseguimos ler os pedidos agora. Confira a internet e tente de novo.
          </Notice>
          <Button size="xl" data-testid="tentar-de-novo" onClick={() => void rebuscar("manual")}>
            Tentar de novo
          </Button>
        </>
      ) : (
        <p role="status" className="text-category text-muted" data-testid="lendo-pedidos">
          Lendo os pedidos...
        </p>
      )}
    </div>
  );
}

/**
 * Pedidos, Mesas e Histórico no modo "Só editar o cardápio": sem turno não há fila viva (nem som), então
 * a tela explica e oferece "Iniciar turno" ou voltar ao cardápio.
 */
function SoComTurno() {
  const { voltarParaIniciarTurno } = useAcoes();
  return (
    <div
      data-testid="so-com-turno"
      className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-6 px-6 text-center"
    >
      <h1 className="text-table text-fg">Você está no modo edição</h1>
      <p className="text-body text-muted">{TEXTOS_BALCAO.soParaTurno}</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button size="xl" data-testid="iniciar-turno-da-tela" onClick={voltarParaIniciarTurno}>
          {TEXTOS_BALCAO.iniciarTurno}
        </Button>
        <Link
          href="/gestao/cardapio"
          className={buttonClasses({ variant: "secondary", size: "xl" })}
        >
          Voltar ao cardápio
        </Link>
      </div>
    </div>
  );
}
