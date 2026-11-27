"use client";

import { resolverChamadoAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Button } from "@/components/ui/button";
import type { PanelServiceCall } from "@/lib/balcao/contratos";
import { etiquetaDaFicha, rotuloDoChamado } from "@/lib/balcao/fila";
import { useAcoes } from "./painel-contexto";
import { HaQuantoTempo } from "./tique";

/**
 * Chamado de atendente ou pedido de conta, no topo da fila, em roxo: "MESA 9 · CHAMANDO
 * ATENDENTE" com o botão "Atendido". A cor vem sempre com a frase.
 */
export function CartaoChamado({ chamado }: { chamado: PanelServiceCall }) {
  const { executar, ocupado } = useAcoes();
  const ficha = etiquetaDaFicha(chamado.tab_number, chamado.tab_label);
  return (
    <div
      data-testid="chamado"
      data-kind={chamado.kind}
      className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-state-call px-4 py-3 text-on-state-call"
    >
      <div>
        <p className="text-item font-extrabold tracking-wide">
          MESA {chamado.table_number}
          {ficha ? ` · ${ficha}` : ""} · {rotuloDoChamado(chamado.kind)}
        </p>
        <HaQuantoTempo desde={chamado.created_at} className="text-desc font-bold tabular-nums" />
      </div>
      <Button
        variant="secondary"
        disabled={ocupado}
        data-testid="atendido"
        onClick={() => void executar(() => resolverChamadoAction({ callId: chamado.id }))}
      >
        Atendido
      </Button>
    </div>
  );
}
