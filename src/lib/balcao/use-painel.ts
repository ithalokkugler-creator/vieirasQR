"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { criarControladorDoNavegador } from "./cliente-navegador";
import type { EstadoPainel, MotivoRebusca } from "./conexao";
import type { PanelSnapshot } from "./contratos";
import { analisarFila, entradaDoSom, sinaisIguais, type SinaisPainel } from "./deteccao";
import { criarRelogioReativo } from "./relogio-reativo";
import {
  criarContextoDoNavegador,
  criarMotorDeSom,
  type EstadoSom,
  type MotorDeSom,
  type SilencioMin,
} from "./som";
import { criarTelaAcesa, type EstadoTelaAcesa, type TelaAcesa } from "./tela-acesa";

/**
 * Hook do painel do balcão: dados, conexão, turno, som e tela acesa num lugar só. As telas finais
 * (CP3) o usam por um único provedor (src/components/balcao/painel-contexto.tsx), no layout de
 * /balcao: as telas S0 a S3 dividem o mesmo turno, o mesmo som e a mesma conexão.
 *
 *   const painel = usePainel({ restaurantId, snapshotInicial });
 *   painel.snapshot            retrato mais novo (nulo antes do primeiro)
 *   painel.conexao             "conectado" | "reconectando" | "sem_conexao" | "reconectado"
 *   painel.sinais              { pedidosNovosNaoVistos, chamadosAbertos, pedidosAtrasados, ... }
 *   painel.relogio             o tique de 1 s FORA do hook (assina quem precisa do "há N min")
 *   painel.turno.iniciar()     chamar DENTRO do clique de "Iniciar turno" (libera o som)
 *   painel.som / painel.telaAcesa
 *   painel.rebuscar()          depois de uma ação, para a tela refletir na hora
 *
 * O `snapshotInicial` (primeira renderização no servidor) só vale na montagem: depois dele, quem
 * manda é a rebusca (a resposta mais nova sempre vence).
 */

export type UsarPainelOpcoes = {
  restaurantId: string;
  snapshotInicial: PanelSnapshot | null;
  papel?: "owner" | "staff";
};

const SOM_INICIAL: EstadoSom = {
  situacao: "nao_iniciado",
  silenciado: false,
  silenciadoAteMs: null,
};
const TELA_INICIAL: EstadoTelaAcesa = { situacao: "inativo", pedidos: 0 };

export function usePainel({ restaurantId, snapshotInicial, papel }: UsarPainelOpcoes) {
  const [controlador] = useState(() =>
    criarControladorDoNavegador({ restaurantId, snapshotInicial, papel }),
  );
  const estado: EstadoPainel = useSyncExternalStore(
    controlador.subscribe,
    controlador.getEstado,
    controlador.getEstado,
  );

  // O tique de 1 s NÃO é estado deste hook: se fosse, a tela inteira se redesenharia a cada
  // segundo. Quem mostra tempo ("há 3 min", hora, silêncio) assina `relogio` e só se redesenha quando
  // o valor que lê muda (a cada minuto).
  const relogio = useMemo(
    () => criarRelogioReativo({ agoraServidorMs: () => controlador.agoraServidorMs() }),
    [controlador],
  );

  // Sinais do som e das faixas (novo não visto, chamado, atrasado): recalculados a cada segundo e a
  // cada retrato novo, mas o estado só muda (e a tela só se redesenha) se o resultado mudou.
  const [sinais, setSinais] = useState<SinaisPainel | null>(null);
  useEffect(() => {
    const snapshot = estado.snapshot;
    if (!snapshot) return; // o retrato nunca volta a ser nulo depois do primeiro
    const recalcular = () => {
      const agora = controlador.agoraServidorMs();
      if (agora === null) return;
      const novos = analisarFila(snapshot, agora);
      setSinais((anterior) => (anterior && sinaisIguais(anterior, novos) ? anterior : novos));
    };
    recalcular();
    return relogio.subscribe(recalcular);
  }, [controlador, relogio, estado.snapshot]);

  // ---- som e tela acesa: criados no clique de "Iniciar turno", só no navegador ---------------
  const motorRef = useRef<MotorDeSom | null>(null);
  const telaRef = useRef<TelaAcesa | null>(null);
  const [som, setSom] = useState<EstadoSom>(SOM_INICIAL);
  const [telaAcesa, setTelaAcesa] = useState<EstadoTelaAcesa>(TELA_INICIAL);

  useEffect(
    () => () => {
      motorRef.current?.parar();
      motorRef.current = null;
      void telaRef.current?.desativar();
      telaRef.current = null;
    },
    [],
  );

  const iniciarTurno = useCallback(async (): Promise<{ somLigado: boolean }> => {
    // O desbloqueio do som PRECISA começar dentro do clique: nada antes dele que espere (await).
    if (!motorRef.current) {
      const motor = criarMotorDeSom({ criarContexto: criarContextoDoNavegador });
      motor.subscribe(() => setSom(motor.getEstado()));
      motorRef.current = motor;
    }
    const desbloqueio = motorRef.current.desbloquear();
    if (!telaRef.current) {
      const tela = criarTelaAcesa(navigator, document);
      tela.subscribe(() => setTelaAcesa(tela.getEstado()));
      telaRef.current = tela;
    }
    const tela = telaRef.current.ativar();
    controlador.iniciarTurno();
    const [somLigado] = await Promise.all([desbloqueio, tela]);
    if (somLigado) await motorRef.current?.tocarConferencia(); // "Ouviu o som?"
    return { somLigado };
  }, [controlador]);

  const encerrarTurno = useCallback(() => {
    controlador.pararTurno();
    void telaRef.current?.desativar();
    motorRef.current?.parar();
    motorRef.current = null;
    setSom(SOM_INICIAL);
  }, [controlador]);

  // alimenta o motor: id novo toca; os já avisados não tocam de novo
  useEffect(() => {
    if (estado.turnoIniciado && sinais) motorRef.current?.atualizar(entradaDoSom(sinais));
  }, [estado.turnoIniciado, sinais]);

  return {
    estado,
    snapshot: estado.snapshot,
    conexao: estado.conexao,
    sinais,
    relogio,
    rebuscar: (motivo: MotivoRebusca = "acao") => controlador.rebuscar(motivo),
    turno: { iniciado: estado.turnoIniciado, iniciar: iniciarTurno, encerrar: encerrarTurno },
    som: {
      ...som,
      desbloquear: () => motorRef.current?.desbloquear() ?? Promise.resolve(false),
      tocarConferencia: () => motorRef.current?.tocarConferencia() ?? Promise.resolve(false),
      silenciar: (minutos: SilencioMin) => motorRef.current?.silenciar(minutos),
      voltarAoSom: () => motorRef.current?.voltarAoSom(),
    },
    telaAcesa,
  };
}

export type Painel = ReturnType<typeof usePainel>;
