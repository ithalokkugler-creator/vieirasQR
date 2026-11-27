/**
 * Motor de som do painel (seções 6 e 11.4 da preparação). Só lógica e API: a tela (CP3) liga os
 * botões "Iniciar turno", "Silenciar" e a faixa "O som está desligado neste navegador".
 *
 * SONS. Sintetizados com Web Audio (nenhum arquivo de áudio):
 *   - pedido novo / pedido atrasado: dois tons, uns 0,5 s (880 Hz depois 1318,5 Hz);
 *   - chamado de atendente: um tom só, mais grave e mais longo (587,3 Hz, triângulo).
 *
 * QUANDO TOCA
 *   - pedido NOVO (pending sem seen_at) ou ATRASADO (espera >= late_after_s): toca na hora em que o
 *     pedido entra no conjunto e REPETE a cada 20 s enquanto houver algum. Um pedido que chega
 *     enquanto outro já está tocando também toca na hora (e reinicia a contagem dos 20 s).
 *   - chamado novo: um toque, na hora (sem repetição).
 *   - `atualizar()` pode ser chamado a cada segundo: só id NOVO dispara som.
 *
 * SILÊNCIO. `silenciar(5 | 15)` cala por esse tempo e volta sozinho. Pedidos e chamados que
 * chegaram durante o silêncio tocam ao voltar (continuam "novos não vistos"). O fim do silêncio é
 * conferido pelo relógio monotônico (não depende só do temporizador, que o navegador estrangula
 * em aba de fundo).
 *
 * BLOQUEIO. O navegador só libera áudio depois de um gesto do usuário: `desbloquear()` precisa
 * rodar dentro do clique em "Iniciar turno". Se mesmo assim o AudioContext não ficar "running"
 * (política de autoplay, aba suspensa pelo sistema, Safari "interrupted"), a situação vira
 * "bloqueado" e a tela mostra "O som está desligado neste navegador. Clique aqui para ligar."; o
 * clique chama `desbloquear()` de novo.
 */

export type NomeDoSom = "pedido" | "chamado";

export type Nota = { frequencia: number; inicio: number; duracao: number; onda: OscillatorType };

/** Partitura de cada som (segundos). Exportada para testar a duração e a diferença entre eles. */
export const PARTITURAS: Record<NomeDoSom, Nota[]> = {
  pedido: [
    { frequencia: 880, inicio: 0, duracao: 0.22, onda: "sine" },
    { frequencia: 1318.51, inicio: 0.26, duracao: 0.26, onda: "sine" },
  ],
  chamado: [{ frequencia: 587.33, inicio: 0, duracao: 0.45, onda: "triangle" }],
};

export const REPETICAO_MS = 20_000;
export const SILENCIOS_MIN = [5, 15] as const;
export type SilencioMin = (typeof SILENCIOS_MIN)[number];

/** O pedaço do AudioContext que usamos (o do navegador satisfaz; nos testes é simulado). */
export type ParametroLike = {
  setValueAtTime(valor: number, tempo: number): unknown;
  exponentialRampToValueAtTime(valor: number, tempo: number): unknown;
};
export type OsciladorLike = {
  type: OscillatorType;
  frequency: ParametroLike;
  connect(destino: unknown): unknown;
  start(tempo: number): void;
  stop(tempo: number): void;
};
export type GanhoLike = { gain: ParametroLike; connect(destino: unknown): unknown };
export type ContextoDeAudioLike = {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: unknown;
  resume(): Promise<void>;
  close(): Promise<void>;
  createOscillator(): OsciladorLike;
  createGain(): GanhoLike;
  addEventListener(tipo: "statechange", fn: () => void): void;
  removeEventListener(tipo: "statechange", fn: () => void): void;
};

export type SituacaoDoSom = "nao_iniciado" | "ligado" | "bloqueado" | "indisponivel";

export type EstadoSom = {
  situacao: SituacaoDoSom;
  silenciado: boolean;
  /** Quando o silêncio acaba, no relógio monotônico (ms); nulo se não está em silêncio. */
  silenciadoAteMs: number | null;
};

export type EntradaDoSom = {
  /** public_id dos pedidos novos não vistos ou atrasados (tocam e repetem). */
  alertaPedido: ReadonlySet<string>;
  /** id dos chamados abertos (tocam uma vez cada). */
  chamados: ReadonlySet<string>;
};

export type OpcoesMotorDeSom = {
  /** Cria o AudioContext (nulo se o navegador não tem). Chamado dentro de `desbloquear()`. */
  criarContexto: () => ContextoDeAudioLike | null;
  monotonico?: () => number;
  repeticaoMs?: number;
};

export type MotorDeSom = {
  getEstado(): EstadoSom;
  subscribe(ouvinte: () => void): () => void;
  /** Deve rodar dentro de um clique. Devolve true se o som ficou liberado. */
  desbloquear(): Promise<boolean>;
  /** Toca o alerta de pedido uma vez (a conferência "Ouviu o som?"), ignora silêncio. */
  tocarConferencia(): Promise<boolean>;
  atualizar(entrada: EntradaDoSom): void;
  silenciar(minutos: SilencioMin): void;
  /** Volta ao som antes de o silêncio acabar. */
  voltarAoSom(): void;
  parar(): void;
};

export function criarMotorDeSom(opcoes: OpcoesMotorDeSom): MotorDeSom {
  const mono = opcoes.monotonico ?? (() => performance.now());
  const repeticaoMs = opcoes.repeticaoMs ?? REPETICAO_MS;

  let ctx: ContextoDeAudioLike | null = null;
  let situacao: SituacaoDoSom = "nao_iniciado";
  let silenciadoAteMs: number | null = null;
  let entrada: EntradaDoSom = { alertaPedido: new Set(), chamados: new Set() };
  let avisadosPedido = new Set<string>();
  let avisadosChamado = new Set<string>();
  let timerRepeticao: ReturnType<typeof setTimeout> | null = null;
  let timerFimSilencio: ReturnType<typeof setTimeout> | null = null;
  let ativo = true;

  let estado: EstadoSom = { situacao, silenciado: false, silenciadoAteMs: null };
  const ouvintes = new Set<() => void>();

  const estaSilenciado = () => silenciadoAteMs !== null && mono() < silenciadoAteMs;

  function publicar(): void {
    const silenciado = estaSilenciado();
    if (
      estado.situacao === situacao &&
      estado.silenciado === silenciado &&
      estado.silenciadoAteMs === (silenciado ? silenciadoAteMs : null)
    ) {
      return;
    }
    estado = { situacao, silenciado, silenciadoAteMs: silenciado ? silenciadoAteMs : null };
    for (const ouvinte of [...ouvintes]) ouvinte();
  }

  function aoMudarEstadoDoContexto(): void {
    if (!ctx || !ativo) return;
    if (ctx.state === "running") {
      if (situacao === "bloqueado") situacao = "ligado";
    } else if (situacao === "ligado") {
      // o navegador suspendeu o áudio (aba dormindo, Safari "interrupted"): tenta voltar sozinho
      situacao = "bloqueado";
      void ctx.resume().catch(() => {});
    }
    publicar();
  }

  /** Toca a partitura se o contexto estiver rodando; tenta `resume()` se não estiver. */
  async function tocar(nome: NomeDoSom): Promise<boolean> {
    if (!ctx || !ativo) return false;
    if (ctx.state !== "running") {
      try {
        await ctx.resume();
      } catch {
        // sem gesto do usuário o navegador recusa
      }
      if (ctx.state !== "running") {
        situacao = "bloqueado";
        publicar();
        return false;
      }
      if (situacao !== "ligado") {
        situacao = "ligado";
        publicar();
      }
    }
    const t0 = ctx.currentTime + 0.02;
    for (const nota of PARTITURAS[nome]) {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      const inicio = t0 + nota.inicio;
      const fim = inicio + nota.duracao;
      osc.type = nota.onda;
      osc.frequency.setValueAtTime(nota.frequencia, inicio);
      ganho.gain.setValueAtTime(0.0001, inicio);
      ganho.gain.exponentialRampToValueAtTime(0.5, inicio + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.0001, fim);
      osc.connect(ganho);
      ganho.connect(ctx.destination);
      osc.start(inicio);
      osc.stop(fim + 0.02);
    }
    return true;
  }

  function limparRepeticao(): void {
    if (timerRepeticao) clearTimeout(timerRepeticao);
    timerRepeticao = null;
  }

  function agendarRepeticao(espera: number): void {
    limparRepeticao();
    timerRepeticao = setTimeout(aoRepetir, Math.max(0, espera));
  }

  function aoRepetir(): void {
    timerRepeticao = null;
    if (!ativo || entrada.alertaPedido.size === 0) return;
    if (estaSilenciado()) {
      agendarRepeticao((silenciadoAteMs ?? mono()) - mono());
      return;
    }
    void tocar("pedido");
    agendarRepeticao(repeticaoMs);
  }

  /** Confere o que precisa tocar agora e agenda a repetição. Idempotente. */
  function reavaliar(): void {
    if (!ativo || situacao === "nao_iniciado" || situacao === "indisponivel") return;
    // silêncio que já acabou (o temporizador pode estar estrangulado): limpa e avisa a tela
    if (silenciadoAteMs !== null && mono() >= silenciadoAteMs) silenciadoAteMs = null;
    publicar();

    // esquecer o que saiu da fila: se voltar a entrar, é "novo" de novo
    avisadosPedido = new Set([...avisadosPedido].filter((id) => entrada.alertaPedido.has(id)));
    avisadosChamado = new Set([...avisadosChamado].filter((id) => entrada.chamados.has(id)));

    if (entrada.alertaPedido.size === 0) limparRepeticao();

    if (estaSilenciado()) {
      // nada toca agora; ao acabar o silêncio, `aoFimDoSilencio` reavalia
      if (entrada.alertaPedido.size > 0 && !timerRepeticao) {
        agendarRepeticao((silenciadoAteMs ?? mono()) - mono());
      }
      return;
    }

    const pedidosNovos = [...entrada.alertaPedido].filter((id) => !avisadosPedido.has(id));
    const chamadosNovos = [...entrada.chamados].filter((id) => !avisadosChamado.has(id));

    if (pedidosNovos.length > 0) {
      for (const id of pedidosNovos) avisadosPedido.add(id);
      void tocar("pedido");
      agendarRepeticao(repeticaoMs); // a contagem dos 20 s recomeça a cada pedido novo
    } else if (entrada.alertaPedido.size > 0 && !timerRepeticao) {
      agendarRepeticao(repeticaoMs);
    }
    if (chamadosNovos.length > 0) {
      for (const id of chamadosNovos) avisadosChamado.add(id);
      void tocar("chamado");
    }
  }

  function aoFimDoSilencio(): void {
    timerFimSilencio = null;
    if (silenciadoAteMs !== null && mono() >= silenciadoAteMs) silenciadoAteMs = null;
    publicar();
    reavaliar();
  }

  return {
    getEstado: () => estado,
    subscribe(ouvinte) {
      ouvintes.add(ouvinte);
      return () => ouvintes.delete(ouvinte);
    },

    async desbloquear() {
      if (!ativo) return false;
      if (!ctx) {
        try {
          ctx = opcoes.criarContexto();
        } catch {
          ctx = null;
        }
        if (!ctx) {
          situacao = "indisponivel";
          publicar();
          return false;
        }
        ctx.addEventListener("statechange", aoMudarEstadoDoContexto);
      }
      try {
        await ctx.resume(); // dentro do clique: libera o áudio da página
      } catch {
        // recusado: fica "bloqueado" abaixo
      }
      situacao = ctx.state === "running" ? "ligado" : "bloqueado";
      publicar();
      if (situacao === "ligado") reavaliar();
      return situacao === "ligado";
    },

    async tocarConferencia() {
      return tocar("pedido");
    },

    atualizar(nova) {
      entrada = nova;
      reavaliar();
    },

    silenciar(minutos) {
      silenciadoAteMs = mono() + minutos * 60_000;
      if (timerFimSilencio) clearTimeout(timerFimSilencio);
      timerFimSilencio = setTimeout(aoFimDoSilencio, minutos * 60_000);
      publicar();
    },

    voltarAoSom() {
      if (timerFimSilencio) clearTimeout(timerFimSilencio);
      timerFimSilencio = null;
      silenciadoAteMs = null;
      publicar();
      reavaliar();
    },

    parar() {
      ativo = false;
      limparRepeticao();
      if (timerFimSilencio) clearTimeout(timerFimSilencio);
      timerFimSilencio = null;
      if (ctx) {
        ctx.removeEventListener("statechange", aoMudarEstadoDoContexto);
        void ctx.close().catch(() => {});
      }
      ctx = null;
    },
  };
}

/** Cria o AudioContext do navegador (com o prefixo antigo do Safari). Nulo se não houver. */
export function criarContextoDoNavegador(): ContextoDeAudioLike | null {
  if (typeof window === "undefined") return null;
  const Construtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Construtor) return null;
  return new Construtor() as unknown as ContextoDeAudioLike;
}
