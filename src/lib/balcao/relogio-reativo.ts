import { agendadorPadrao, type Agendador } from "./conexao";

/**
 * O tique de 1 segundo da tela, FORA do hook do painel.
 *
 * Antes (CP2) o hook guardava "agora" num estado e a tela inteira se redesenhava a cada segundo.
 * Agora quem precisa do tempo (o "há N min" de cada cartão, a hora, o tempo de silêncio) assina este
 * relógio com `useSyncExternalStore` e uma função que devolve um valor SIMPLES (minutos, faixa): o
 * componente só se redesenha quando esse valor muda, ou seja, a cada minuto. Um temporizador só
 * serve a todos e só existe enquanto alguém assina.
 */
export type RelogioReativo = {
  subscribe(ouvinte: () => void): () => void;
  /** "Agora" no servidor em ms (relógio do servidor, nunca o do computador); nulo antes do 1º retrato. */
  agoraMs(): number | null;
  /** Relógio monotônico em ms (para o fim do silêncio do som). */
  monoMs(): number;
};

export function criarRelogioReativo(opcoes: {
  agoraServidorMs: () => number | null;
  monotonico?: () => number;
  agendador?: Agendador;
  intervaloMs?: number;
}): RelogioReativo {
  const mono = opcoes.monotonico ?? (() => performance.now());
  const agendador = opcoes.agendador ?? agendadorPadrao;
  const intervalo = opcoes.intervaloMs ?? 1000;
  const ouvintes = new Set<() => void>();
  let parar: (() => void) | null = null;

  return {
    subscribe(ouvinte) {
      ouvintes.add(ouvinte);
      if (!parar) {
        parar = agendador.cada(intervalo, () => {
          for (const o of [...ouvintes]) o();
        });
      }
      return () => {
        ouvintes.delete(ouvinte);
        if (ouvintes.size === 0 && parar) {
          parar();
          parar = null;
        }
      };
    },
    agoraMs: opcoes.agoraServidorMs,
    monoMs: mono,
  };
}
