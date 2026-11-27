"use client";

import { pausarPedidosAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { Button } from "@/components/ui/button";
import { TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { useFolhas } from "./folhas-do-balcao";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";
import { RestanteDaPausa, useMinutosAte } from "./tique";

/**
 * Faixas de estado, por toda a largura, logo abaixo da barra do topo:
 *   dono atendendo / balcão offline · modo edição · sem conexão (vermelha) · reconectado ·
 *   som bloqueado no navegador · pedidos pausados.
 * A cor sempre vem com texto.
 */
export function Faixas() {
  const { usuario } = useInfoDoBalcao();
  const { conexao, snapshot, som, turno } = usePainelDoBalcao();
  const { modoEdicao, encerrarTurno, avisar } = useAcoes();
  const { abrir } = useFolhas();
  const pausaAte = snapshot?.restaurant.paused_until ?? null;
  const ehDono = usuario.papel === "owner";
  const mostrarDonoAtendendo = ehDono && turno.iniciado;
  const mostrarBalcaoOffline =
    ehDono &&
    !turno.iniciado &&
    snapshot?.restaurant.require_live_panel !== false &&
    snapshot?.restaurant.panel_online === false;

  return (
    <div className="shrink-0" data-testid="faixas">
      {mostrarDonoAtendendo ? (
        <div
          role="status"
          data-testid="faixa-dono-atendendo"
          className="flex flex-wrap items-center justify-center gap-4 border-b-2 border-line bg-primary-soft px-4 py-2 text-item text-on-primary-soft"
        >
          <span>Você está atendendo como balcão neste aparelho.</span>
          <Button
            variant="secondary"
            data-testid="parar-de-atender"
            onClick={() => {
              encerrarTurno();
              avisar("Você parou de atender como balcão neste aparelho.");
            }}
          >
            Parar de atender
          </Button>
        </div>
      ) : null}

      {mostrarBalcaoOffline ? (
        <div
          role="status"
          data-testid="faixa-balcao-offline"
          className="flex flex-wrap items-center justify-center gap-4 border-b-2 border-line bg-surface-2 px-4 py-2 text-item text-fg"
        >
          <span>Balcão físico offline — clientes não podem pedir pelo celular agora.</span>
          <Button data-testid="abrir-assumir-balcao-faixa" onClick={() => abrir("assumir_balcao")}>
            Atender como balcão
          </Button>
        </div>
      ) : null}

      {modoEdicao ? <FaixaDoModoEdicao /> : null}

      {conexao === "sem_conexao" ? (
        <div
          role="alert"
          data-testid="faixa-sem-conexao"
          className="w-full bg-danger px-4 py-3 text-center text-category text-on-danger"
        >
          {TEXTOS_BALCAO.semConexao}
        </div>
      ) : null}

      {conexao === "reconectado" ? (
        <div
          role="status"
          data-testid="faixa-reconectado"
          className="w-full bg-primary px-4 py-3 text-center text-item text-on-primary"
        >
          {TEXTOS_BALCAO.reconectado}
        </div>
      ) : null}

      {som.situacao === "bloqueado" ? (
        <button
          type="button"
          data-testid="faixa-som-bloqueado"
          onClick={() => void som.desbloquear()}
          className="block w-full bg-warning px-4 py-3 text-center text-item text-on-warning hover:brightness-95"
        >
          {TEXTOS_BALCAO.somBloqueado}
        </button>
      ) : null}

      {pausaAte ? <FaixaDePausa ate={pausaAte} /> : null}
    </div>
  );
}

function FaixaDePausa({ ate }: { ate: string }) {
  const { executar, ocupado } = useAcoes();
  const minutos = useMinutosAte(ate);
  if (minutos <= 0) return null; // acabou; o próximo retrato tira a faixa

  return (
    <div
      role="status"
      data-testid="faixa-pausa"
      className="flex flex-wrap items-center justify-center gap-4 bg-warning px-4 py-2 text-item text-on-warning"
    >
      <span>
        Pedidos pelo celular pausados. Voltam em <RestanteDaPausa ate={ate} />.
      </span>
      <Button
        variant="secondary"
        disabled={ocupado}
        data-testid="retomar-faixa"
        onClick={() => void executar(() => pausarPedidosAction({ minutos: 0 }))}
      >
        Retomar agora
      </Button>
    </div>
  );
}

/**
 * Modo "Só editar o cardápio": este computador não tem turno (nenhum batimento, som ou tela acesa),
 * então o cardápio do cliente não conta com ele. Se outro computador estiver com o turno iniciado,
 * os pedidos continuam chegando lá. "Iniciar turno" leva de volta à S0.
 */
function FaixaDoModoEdicao() {
  const { voltarParaIniciarTurno } = useAcoes();
  return (
    <div
      role="status"
      data-testid="faixa-modo-edicao"
      className="flex flex-wrap items-center justify-center gap-4 bg-warning px-4 py-2 text-item text-on-warning"
    >
      <span>{TEXTOS_BALCAO.faixaModoEdicao}</span>
      <Button
        variant="secondary"
        data-testid="iniciar-turno-da-faixa"
        onClick={voltarParaIniciarTurno}
      >
        {TEXTOS_BALCAO.iniciarTurno}
      </Button>
    </div>
  );
}
