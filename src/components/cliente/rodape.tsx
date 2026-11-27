import { formatPercent } from "@/lib/format";

/**
 * Rodapé do cardápio (C1 e seção 15.1): aviso de bebida alcoólica, taxa de serviço opcional (quando
 * houver) e a nota de privacidade, que abre sem JavaScript (<details>).
 */
export function Rodape({ serviceFeePercent }: { serviceFeePercent: number }) {
  return (
    <footer className="space-y-3 border-t border-line pt-5 pb-6 text-desc text-muted">
      <p>Venda de bebida alcoólica proibida para menores de 18 anos. Se beber, não dirija.</p>
      {serviceFeePercent > 0 && (
        <p>
          Taxa de serviço de {formatPercent(serviceFeePercent)}% (opcional) não incluída nos preços.
        </p>
      )}
      <details>
        <summary className="inline-flex min-h-btn cursor-pointer items-center font-bold text-fg underline">
          Privacidade
        </summary>
        <p className="pb-2">
          Este cardápio não pede seu nome nem seu telefone. Guardamos no seu aparelho apenas o
          pedido em andamento.
        </p>
      </details>
    </footer>
  );
}
