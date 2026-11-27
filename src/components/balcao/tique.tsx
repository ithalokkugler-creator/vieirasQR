"use client";

import { esperaEmSegundos } from "@/lib/balcao/deteccao";
import {
  codificarEspera,
  decodificarEspera,
  duracaoCurta,
  horaNoFuso,
  minutosDeEspera,
  rotuloDeTempo,
} from "@/lib/balcao/fila";
import { parseInstante } from "@/lib/balcao/relogio";
import { useRelogioSelecao } from "./painel-contexto";

/**
 * Componentes pequenos que mostram TEMPO. O relógio da tela anda a cada segundo, mas cada um destes
 * só se redesenha quando o texto que mostra muda (a cada minuto): a tela de pedidos não se
 * redesenha por causa do tique (seção "Desempenho" do CP3). O tempo é sempre o do servidor.
 */

/** Espera de um pedido e sua faixa (normal, atenção, atrasado). Redesenha a cada minuto ou faixa. */
export function useEspera(createdAt: string, warnAfterS: number, lateAfterS: number) {
  const codigo = useRelogioSelecao((agora) =>
    agora === null
      ? -1
      : codificarEspera(esperaEmSegundos({ created_at: createdAt }, agora), warnAfterS, lateAfterS),
  );
  return decodificarEspera(codigo);
}

/** Minutos inteiros desde um instante (texto do banco); 0 antes do relógio existir. */
export function useMinutosDesde(instante: string): number {
  return useRelogioSelecao((agora) => {
    if (agora === null) return 0;
    const inicio = parseInstante(instante);
    return Number.isNaN(inicio) ? 0 : minutosDeEspera((agora - inicio) / 1000);
  });
}

/** "agora", "há 4 min", "há 1 h 05 min". */
export function HaQuantoTempo({ desde, className }: { desde: string; className?: string }) {
  const minutos = useMinutosDesde(desde);
  return <span className={className}>{rotuloDeTempo(minutos)}</span>;
}

/** "35 min", "1 h 12 min" (sem o "há"), para "Comanda aberta há ...". */
export function DuracaoDesde({ desde, className }: { desde: string; className?: string }) {
  const minutos = useMinutosDesde(desde);
  return (
    <span className={className}>{minutos < 1 ? "menos de 1 min" : duracaoCurta(minutos)}</span>
  );
}

/** "Comanda nova" no primeiro minuto, depois "Comanda há 35 min" (cabe no cartão da mesa). */
export function TempoDaComanda({ desde, className }: { desde: string; className?: string }) {
  const minutos = useMinutosDesde(desde);
  return (
    <span className={className}>
      {minutos < 1 ? "Comanda nova" : `Comanda há ${duracaoCurta(minutos)}`}
    </span>
  );
}

/** Minutos que faltam até um instante do servidor (arredondado para cima); 0 se já passou. */
export function useMinutosAte(alvo: string | null): number {
  return useRelogioSelecao((agora) => {
    if (agora === null || alvo === null) return 0;
    const fim = parseInstante(alvo);
    if (Number.isNaN(fim)) return 0;
    return Math.max(0, Math.ceil((fim - agora) / 60_000));
  });
}

/** Minutos que faltam para o silêncio do som acabar (relógio monotônico do navegador). */
export function useMinutosDeSilencio(silenciadoAteMs: number | null): number {
  return useRelogioSelecao((_agora, mono) =>
    silenciadoAteMs === null ? 0 : Math.max(0, Math.ceil((silenciadoAteMs - mono) / 60_000)),
  );
}

/** A hora no fuso do restaurante, "21:47" (muda a cada minuto). */
export function HoraAgora({ timeZone, className }: { timeZone: string; className?: string }) {
  const minuto = useRelogioSelecao((agora) => (agora === null ? -1 : Math.floor(agora / 60_000)));
  return (
    <time className={className} suppressHydrationWarning>
      {minuto < 0 ? "--:--" : horaNoFuso(minuto * 60_000, timeZone)}
    </time>
  );
}

/** "Voltam em 8 min": o texto fica no componente para o aviso não redesenhar a barra toda. */
export function RestanteDaPausa({ ate }: { ate: string }) {
  const minutos = useMinutosAte(ate);
  return <span>{minutos <= 1 ? "menos de 1 min" : `${minutos} min`}</span>;
}
