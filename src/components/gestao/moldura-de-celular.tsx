"use client";

/**
 * "Ver como o cliente vê" (G1): o cardápio REAL de uma mesa ativa numa moldura de celular de 390 px
 * (um iframe do mesmo site, então vale o tema e a largura de um celular de verdade). O que se vê é o
 * cardápio de produção, em cache; uma mudança feita agora já aparece, porque cada ação da gestão
 * expira o cache. Quem fizer um pedido aí faz um pedido de verdade para aquela mesa.
 */
export function MolduraDeCelular({ numero, token }: { numero: number; token: string }) {
  const endereco = `/m/${token}`;
  return (
    <div className="space-y-3">
      <p className="text-desc text-muted">
        É o cardápio de verdade da Mesa {numero}. Um pedido feito aí chega de verdade ao balcão.
      </p>
      <div className="mx-auto w-fit max-w-full rounded-[2.5rem] border-[10px] border-fg bg-fg">
        <iframe
          title={`Cardápio da Mesa ${numero}, como o cliente vê`}
          src={endereco}
          data-testid="moldura-iframe"
          className="block h-[min(38rem,calc(100dvh-17rem))] w-[390px] max-w-full rounded-[1.75rem] bg-page"
        />
      </div>
      <p className="text-center">
        <a
          href={endereco}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-btn items-center text-body font-bold text-fg underline underline-offset-4"
        >
          Abrir em outra aba ↗
        </a>
      </p>
    </div>
  );
}
