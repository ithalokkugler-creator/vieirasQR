/**
 * Relógio do servidor para o painel.
 *
 * O computador do balcão pode estar com a hora errada (ou mudar sozinha). Por isso o tempo de
 * espera de um pedido NUNCA usa `Date.now()`: usa o `server_time` do último retrato do painel mais
 * o tempo decorrido num relógio MONOTÔNICO (`performance.now()`), que não sofre ajuste de hora.
 *
 *   agora(servidor) ~= server_time + (monotônico agora - monotônico do instante do retrato)
 *
 * O instante do retrato é o MEIO da chamada (início e fim da requisição): o `server_time` foi
 * gravado em algum ponto entre os dois, então o meio erra no máximo metade da ida e volta
 * (poucas dezenas de ms; bem abaixo da precisão que "há 3 min" precisa).
 *
 * Limite conhecido: se o computador suspender (tampa fechada), `performance.now()` pode não contar
 * o tempo dormindo. Ao voltar, a aba fica visível e a rebusca (que refaz a âncora) roda na hora.
 */

/**
 * Converte o timestamp do Postgres em milissegundos. O Postgres devolve microssegundos
 * ("2026-11-18T10:00:00.123456+00:00") e nem todo navegador aceita mais de 3 casas: normaliza.
 * Texto que não é data devolve NaN.
 */
export function parseInstante(texto: string): number {
  const normalizado = texto
    .replace(/(\.\d{3})\d+/, "$1")
    .replace(/(\.\d{1,2})(?=\D|$)/, (m) => m.padEnd(4, "0"));
  return Date.parse(normalizado);
}

export type RelogioServidor = {
  /** Fixa a âncora: o servidor estava em `serverTime` no instante monotônico `monoMeio`. */
  sincronizar(serverTime: string, monoMeio: number): boolean;
  /** Estimativa de "agora" no servidor, em ms desde 1970; nulo antes da primeira sincronização. */
  agoraMs(): number | null;
  /** ms desde 1970 do último `server_time` aceito. */
  ultimoServerMs(): number | null;
};

export function criarRelogioServidor(monotonico: () => number): RelogioServidor {
  let serverMs: number | null = null;
  let mono: number | null = null;
  return {
    sincronizar(serverTime, monoMeio) {
      const ms = parseInstante(serverTime);
      if (Number.isNaN(ms)) return false;
      serverMs = ms;
      mono = monoMeio;
      return true;
    },
    agoraMs() {
      if (serverMs === null || mono === null) return null;
      return serverMs + Math.max(0, monotonico() - mono);
    },
    ultimoServerMs() {
      return serverMs;
    },
  };
}
