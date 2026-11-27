"use client";

import { criarPedidoDeTesteAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Button } from "@/components/ui/button";
import { formatCount } from "@/lib/format";
import { tempoMedioTexto } from "@/lib/balcao/fila";
import { TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { useFolhas } from "./folhas-do-balcao";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";

/**
 * Resumo do turno: o que a coluna da direita mostra quando nenhum pedido está selecionado. Pedidos
 * entregues hoje, tempo médio, bebidas esgotadas e o botão "Pedido de teste" (pedido falso na Mesa 0,
 * para treinar e conferir o som).
 */
export function ResumoDoTurno() {
  const { usuario } = useInfoDoBalcao();
  const { snapshot, telaAcesa, turno } = usePainelDoBalcao();
  const { executar, ocupado, encerrarTurno, avisar } = useAcoes();
  const { abrir } = useFolhas();
  if (!snapshot) return null;
  const { stats, sold_out: esgotados } = snapshot;

  return (
    <div className="space-y-5 p-4" data-testid="resumo-turno">
      <h2 className="text-category text-fg">Resumo do turno</h2>

      <dl className="grid grid-cols-2 gap-3">
        <Numero
          rotulo="Entregues hoje"
          valor={formatCount(stats.delivered)}
          testId="resumo-entregues"
        />
        <Numero
          rotulo="Tempo médio"
          valor={tempoMedioTexto(stats.avg_delivery_seconds)}
          testId="resumo-tempo-medio"
        />
        <Numero
          rotulo="Na fila agora"
          valor={formatCount(stats.open_pending + stats.open_preparing)}
          testId="resumo-na-fila"
        />
        <Numero rotulo="Recusados" valor={formatCount(stats.cancelled)} testId="resumo-recusados" />
      </dl>

      <section aria-labelledby="resumo-esgotados" className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 id="resumo-esgotados" className="text-item text-fg">
            Esgotados ({esgotados.length})
          </h3>
          <Button variant="secondary" onClick={() => abrir("esgotados")}>
            Ver lista
          </Button>
        </div>
        {esgotados.length > 0 ? (
          <ul className="flex flex-wrap gap-2" data-testid="resumo-lista-esgotados">
            {esgotados.slice(0, 8).map((bebida) => (
              <li
                key={bebida.id}
                className="rounded-control border-2 border-danger px-3 py-1 text-desc font-bold text-danger"
              >
                {bebida.name}
              </li>
            ))}
            {esgotados.length > 8 ? (
              <li className="px-1 py-1 text-desc font-bold text-muted">+ {esgotados.length - 8}</li>
            ) : null}
          </ul>
        ) : (
          <p className="text-body text-muted">Nada esgotado.</p>
        )}
      </section>

      <section className="space-y-2 border-t-2 border-line pt-4">
        <Button
          variant="secondary"
          fullWidth
          disabled={ocupado}
          data-testid="pedido-de-teste"
          onClick={() => void executar(() => criarPedidoDeTesteAction())}
        >
          Pedido de teste
        </Button>
        <p className="text-desc text-muted">
          Cria um pedido falso na Mesa 0 e toca o alerta. Serve para treinar e conferir o som; não
          entra nas estatísticas.
        </p>
      </section>

      <section className="space-y-1 text-desc text-muted">
        <p data-testid="estado-tela-acesa">
          {telaAcesa.situacao === "sem_suporte"
            ? TEXTOS_BALCAO.semWakeLock
            : telaAcesa.situacao === "ativo"
              ? "A tela está sendo mantida acesa."
              : "A tela pode apagar sozinha."}
        </p>
        <p className="hidden min-[1280px]:block">
          Teclado: as setas para cima e para baixo percorrem a fila; Enter avança o pedido
          selecionado.
        </p>
      </section>

      {usuario.papel === "owner" ? (
        turno.iniciado ? (
          <div className="border-t-2 border-line pt-4">
            <Button
              variant="secondary"
              disabled={ocupado}
              data-testid="parar-de-atender-resumo"
              onClick={() => {
                encerrarTurno();
                avisar("Você parou de atender como balcão neste aparelho.");
              }}
            >
              Parar de atender
            </Button>
          </div>
        ) : (
          <section className="space-y-2 border-t-2 border-line pt-4">
            <Button
              fullWidth
              disabled={ocupado}
              data-testid="abrir-assumir-balcao"
              onClick={() => abrir("assumir_balcao")}
            >
              Atender como balcão neste aparelho
            </Button>
            <p className="text-desc text-muted">
              Você está acompanhando ao vivo sem substituir o balcão. Ative aqui apenas se quiser
              atender pedidos neste aparelho.
            </p>
          </section>
        )
      ) : turno.iniciado ? (
        <div className="border-t-2 border-line pt-4">
          <Button
            variant="secondary"
            disabled={ocupado}
            data-testid="encerrar-turno"
            onClick={() => abrir("encerrar")}
          >
            Encerrar turno
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Numero({ rotulo, valor, testId }: { rotulo: string; valor: string; testId: string }) {
  return (
    <div className="rounded-card border-2 border-line bg-surface-2 px-4 py-3">
      <dt className="text-desc font-bold text-muted">{rotulo}</dt>
      <dd className="text-table text-fg tabular-nums" data-testid={testId}>
        {valor}
      </dd>
    </div>
  );
}
