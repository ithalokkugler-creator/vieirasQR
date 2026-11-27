import {
  BALCAO_EVENTS,
  balcaoTopic,
  type PanelSnapshot,
  type PanelSnapshotResult,
} from "./contratos";
import { analisarFila, type SinaisPainel } from "./deteccao";
import { criarRelogioServidor, parseInstante } from "./relogio";

/**
 * Conexão do painel do balcão com o banco: tempo real + rebusca (seções 2.4 e 11.4 da preparação).
 *
 * IDEIA CENTRAL. A mensagem do canal `balcao:<restaurant_id>` é só um AVISO ("algo mudou"): o
 * conteúdo nunca é usado. Ao receber, o painel RELÊ o retrato inteiro (`get_panel_snapshot`). Por
 * isso mensagem repetida, fora de ordem ou perdida é inofensiva, e o que garante que nada se perde
 * são as camadas de rebusca (que valem mesmo sem mensagem):
 *
 *   1. aviso em tempo real  -> rebusca (com debounce curto: rajada vira uma rebusca só)
 *   2. canal ficou SUBSCRIBED (inclusive reconexões) -> rebusca. A rebusca vem DEPOIS da inscrição:
 *      o que foi criado antes de o canal estar de pé entra no retrato; o que for criado depois chega
 *      pelo aviso. Não há janela em que um pedido pode passar sem ser visto.
 *   3. aba voltou a ficar visível, ou a internet voltou -> rebusca
 *   4. a cada 20 s, sempre -> rebusca
 *
 * REGRAS DAS REBUSCAS
 *   * Nunca duas ao mesmo tempo. Pedido de rebusca com uma em andamento marca "mais uma depois".
 *   * A resposta mais NOVA sempre vence: comparamos o `server_time` do retrato com o do que já está
 *     na tela e descartamos o mais velho (cobre resposta atrasada de uma requisição abandonada por
 *     timeout e o retrato da primeira renderização no servidor chegando depois de um mais novo).
 *   * Requisição que passa de `timeoutBuscaMs` é abandonada (conta como falha) e libera a vaga.
 *
 * ESTADO DE CONEXÃO PARA A TELA (`conexao`)
 *   conectado     canal SUBSCRIBED, a última rebusca deu certo e uma rebusca ocorreu DEPOIS da inscrição.
 *   reconectando  canal fora de SUBSCRIBED há menos de `limiteSemConexaoMs` (10 s) ou uma rebusca falhou.
 *   sem_conexao   canal fora de SUBSCRIBED há 10 s ou mais, OU duas rebuscas seguidas falharam, OU o
 *                 navegador avisou que está sem internet (evento offline), OU a sessão acabou.
 *   reconectado   momentâneo (`reconectadoMs`): volta a "conectado" depois de ter estado em sem_conexao
 *                 ("Reconectado. Pedidos atualizados."). Queda curta (reconectando) volta direto a conectado.
 *
 * BATIMENTO (camada 4): `record_panel_heartbeat` a cada 30 s com o turno iniciado, e na hora em que a
 * aba volta a ficar visível ou a internet volta. O limite do banco é 2 min. Veja a nota sobre
 * estrangulamento de temporizadores em `Agendador` e no README.
 *
 * Tudo que toca o mundo (cliente do Supabase, relógio, aba, rede, temporizadores periódicos) entra
 * por parâmetro, então o módulo inteiro é testado com relógio falso e canal simulado.
 */

// ---------------------------------------------------------------------------------------
// Dependências
// ---------------------------------------------------------------------------------------
export type MensagemDoCanal = { event?: string; payload?: unknown };

export type CanalLike = {
  /** 'closed' | 'errored' | 'joined' | 'joining' | 'leaving' no realtime-js. */
  state?: string;
  on(
    tipo: "broadcast",
    filtro: { event: string },
    callback: (mensagem: MensagemDoCanal) => void,
  ): CanalLike;
  subscribe(callback?: (status: string, erro?: Error) => void, timeoutMs?: number): CanalLike;
};

export type ClienteRealtimeLike = {
  channel(topico: string, opcoes: { config: { private: boolean } }): CanalLike;
  removeChannel(canal: CanalLike): Promise<unknown>;
  realtime: {
    setAuth(token?: string | null): Promise<void>;
    connect(): void;
    isConnected(): boolean;
  };
  auth: {
    onAuthStateChange(callback: (evento: string, sessao: unknown) => void): {
      data: { subscription: { unsubscribe(): void } };
    };
  };
};

export type AmbientePainel = {
  visivel(): boolean;
  online(): boolean;
  ouvir(evento: "visibilitychange" | "online" | "offline", fn: () => void): () => void;
};

/**
 * Temporizadores PERIÓDICOS (rebusca de 20 s, batimento de 30 s, verificação de saúde).
 *
 * Por que um parâmetro: em aba de segundo plano o navegador estrangula `setInterval` da página
 * (em geral a 1 vez por segundo; depois de uns 5 min escondida, o Chrome junta os disparos em 1 por
 * minuto). Com o intervalo de 30 s, o batimento passaria a sair a cada ~60 s: ainda dentro dos 2 min
 * do banco, mas com folga pequena. No navegador, `agendadorEmWorker` (metronomo.ts) faz o tique num
 * Web Worker, que não é estrangulado do mesmo jeito; sem Worker, cai neste padrão.
 */
export type Agendador = {
  cada(ms: number, fn: () => void): () => void;
};

export const agendadorPadrao: Agendador = {
  cada(ms, fn) {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
};

export type EstadoConexao = "conectado" | "reconectando" | "sem_conexao" | "reconectado";

export type ConfigPainel = {
  /** Rebusca periódica, sempre. */
  intervaloRebuscaMs: number;
  /** Batimento do painel (com o turno iniciado). */
  intervaloBatimentoMs: number;
  /** Verificação local da saúde do canal (sem rede). */
  intervaloSaudeMs: number;
  /** Rajada de avisos vira uma rebusca: espera sem aviso novo... */
  debounceMs: number;
  /** ...mas nunca mais que isto desde o primeiro aviso da rajada. */
  debounceMaxMs: number;
  /** Requisição de rebusca ou de batimento sem resposta é abandonada. */
  timeoutBuscaMs: number;
  /** Depois de uma rebusca que falhou, tenta de novo em. */
  novaTentativaMs: number;
  /** Canal fora de SUBSCRIBED por este tempo vira "sem conexão". */
  limiteSemConexaoMs: number;
  /** Canal "closed" ou fora por este tempo: a verificação de saúde o refaz do zero. */
  reabrirCanalAposMs: number;
  /** Quanto dura o "Reconectado" na tela. */
  reconectadoMs: number;
};

export const CONFIG_PADRAO: ConfigPainel = {
  intervaloRebuscaMs: 20_000,
  intervaloBatimentoMs: 30_000,
  intervaloSaudeMs: 5_000,
  debounceMs: 200,
  debounceMaxMs: 1_000,
  timeoutBuscaMs: 10_000,
  novaTentativaMs: 3_000,
  limiteSemConexaoMs: 10_000,
  reabrirCanalAposMs: 15_000,
  reconectadoMs: 5_000,
};

export type OpcoesPainel = {
  restaurantId: string;
  /** Chamado em `iniciar()` (nunca na criação): o cliente do navegador só existe no navegador. */
  obterCliente: () => ClienteRealtimeLike;
  /** Lê o retrato (já validado pelo contrato). Falha = lança. */
  buscarSnapshot: (signal: AbortSignal) => Promise<PanelSnapshotResult>;
  /** Grava o batimento. Falha = lança. */
  registrarBatimento: (signal: AbortSignal) => Promise<unknown>;
  /** Retrato da primeira renderização no servidor (a tela já nasce com dados). */
  snapshotInicial?: PanelSnapshot | null;
  ambiente?: AmbientePainel;
  /**
   * Fonte do batimento interno do Realtime (o `heartbeatCallback` do cliente). Cada status recebido
   * ("timeout", "error"...) dispara a verificação de saúde na hora. Devolve a função que cancela.
   */
  ouvirHeartbeatDoRealtime?: (ouvinte: (status: string) => void) => () => void;
  /** Relógio monotônico em ms (padrão: performance.now). */
  monotonico?: () => number;
  agendador?: Agendador;
  config?: Partial<ConfigPainel>;
};

export type MotivoRebusca =
  | "inicio"
  | "inscrito"
  | "aviso"
  | "visivel"
  | "online"
  | "periodica"
  | "tentativa"
  | "manual"
  | "acao";

export type EstadoPainel = {
  snapshot: PanelSnapshot | null;
  conexao: EstadoConexao;
  /** O canal já chegou a SUBSCRIBED alguma vez (a tela pode dizer "Conectando..." em vez de "Reconectando..."). */
  jaConectou: boolean;
  /** O canal está SUBSCRIBED agora. */
  canalInscrito: boolean;
  /** Rebuscas seguidas que falharam. */
  falhasDeRebusca: number;
  /** A sessão acabou (outro aparelho saiu, token inválido): a tela deve ir para /entrar. */
  sessaoEncerrada: boolean;
  /** Navegador sem internet (evento offline). */
  semInternet: boolean;
  turnoIniciado: boolean;
  batimento: {
    /** Batimentos seguidos que falharam. */
    falhasSeguidas: number;
    /** Quantos deram certo desde que o turno começou (para testes e diagnóstico). */
    enviados: number;
  };
  /** Contador que sobe a cada retrato aceito (a tela pode reagir só a mudanças reais). */
  versaoDoRetrato: number;
};

export type ControladorPainel = {
  getEstado(): EstadoPainel;
  /**
   * Para `useSyncExternalStore`. A PRIMEIRA assinatura liga a conexão e a ÚLTIMA desliga: assim o
   * ciclo "assina, cancela, assina" do modo estrito do React funciona sem vazar canal nem timer.
   */
  subscribe(ouvinte: () => void): () => void;
  /** Liga/desliga à mão (os testes e a página usam subscribe; isto existe para quem não usa React). */
  iniciar(): void;
  parar(): Promise<void>;
  /** Pede uma rebusca; resolve quando ela (ou a que a substituiu) termina. */
  rebuscar(motivo?: MotivoRebusca): Promise<boolean>;
  iniciarTurno(): void;
  pararTurno(): void;
  /** "Agora" no servidor em ms, pelo último retrato + relógio monotônico; nulo antes do primeiro retrato. */
  agoraServidorMs(): number | null;
  /** Sinais para o som e as faixas (novo não visto, chamado, atrasado), no relógio do servidor. */
  sinais(): SinaisPainel | null;
  /** "timeout" e "error" do batimento do Realtime disparam a verificação de saúde na hora (sem esperar os 5 s). */
  aoHeartbeatDoRealtime(status: string): void;
};

// ---------------------------------------------------------------------------------------
// Ambiente do navegador
// ---------------------------------------------------------------------------------------
export function ambienteDoNavegador(): AmbientePainel {
  return {
    visivel: () => document.visibilityState !== "hidden",
    online: () => navigator.onLine !== false,
    ouvir(evento, fn) {
      const alvo: EventTarget = evento === "visibilitychange" ? document : window;
      alvo.addEventListener(evento, fn);
      return () => alvo.removeEventListener(evento, fn);
    },
  };
}

/** Navegador sem Document (renderização no servidor): tudo "visível" e "online", sem eventos. */
const AMBIENTE_NEUTRO: AmbientePainel = {
  visivel: () => true,
  online: () => true,
  ouvir: () => () => {},
};

// ---------------------------------------------------------------------------------------
// O controlador
// ---------------------------------------------------------------------------------------
export function criarControladorPainel(opcoes: OpcoesPainel): ControladorPainel {
  const config: ConfigPainel = { ...CONFIG_PADRAO, ...opcoes.config };
  const mono = opcoes.monotonico ?? (() => performance.now());
  const agendador = opcoes.agendador ?? agendadorPadrao;
  const ambiente =
    opcoes.ambiente ?? (typeof document === "undefined" ? AMBIENTE_NEUTRO : ambienteDoNavegador());
  const topico = balcaoTopic(opcoes.restaurantId);
  const relogio = criarRelogioServidor(mono);

  // ---- estado ---------------------------------------------------------------------------
  let estado: EstadoPainel = {
    snapshot: null,
    conexao: "reconectando",
    jaConectou: false,
    canalInscrito: false,
    falhasDeRebusca: 0,
    sessaoEncerrada: false,
    semInternet: !ambiente.online(),
    turnoIniciado: false,
    batimento: { falhasSeguidas: 0, enviados: 0 },
    versaoDoRetrato: 0,
  };
  const ouvintes = new Set<() => void>();

  function atualizar(parcial: Partial<EstadoPainel>): void {
    const proximo = { ...estado, ...parcial };
    const mudou = (Object.keys(proximo) as (keyof EstadoPainel)[]).some(
      (k) => proximo[k] !== estado[k],
    );
    if (!mudou) return;
    estado = proximo;
    for (const ouvinte of [...ouvintes]) ouvinte();
  }

  function aceitarSnapshot(candidato: PanelSnapshot, monoMeio: number): boolean {
    const novo = parseInstante(candidato.server_time);
    const atual = relogio.ultimoServerMs();
    if (Number.isNaN(novo)) return false;
    if (atual !== null && novo < atual) return false; // a resposta mais nova sempre vence
    relogio.sincronizar(candidato.server_time, monoMeio);
    atualizar({ snapshot: candidato, versaoDoRetrato: estado.versaoDoRetrato + 1 });
    return true;
  }

  if (opcoes.snapshotInicial) {
    // Âncora: o instante da hidratação. O retrato é um pouco mais velho que isso (tempo entre a
    // renderização no servidor e a página ligar), então a espera aparece levemente MENOR por uns
    // 100 ms, até a primeira rebusca do navegador refazer a âncora.
    if (relogio.sincronizar(opcoes.snapshotInicial.server_time, mono())) {
      estado = { ...estado, snapshot: opcoes.snapshotInicial, versaoDoRetrato: 1 };
    }
  }

  // ---- conexão (máquina de estados) -------------------------------------------------------
  let foraDesdeMono: number | null = null; // canal fora de SUBSCRIBED desde
  let jaFicouSemConexao = false;
  let aguardandoRebuscaAposInscricao = true;
  let seqMinimoParaConectar = 0;
  let timerSemConexao: ReturnType<typeof setTimeout> | null = null;
  let timerReconectado: ReturnType<typeof setTimeout> | null = null;

  function recalcularConexao(): void {
    let proxima: EstadoConexao;
    const foraHa = foraDesdeMono === null ? 0 : mono() - foraDesdeMono;
    if (estado.sessaoEncerrada || estado.semInternet) {
      proxima = "sem_conexao";
    } else if (
      estado.canalInscrito &&
      estado.falhasDeRebusca === 0 &&
      !aguardandoRebuscaAposInscricao
    ) {
      proxima = "conectado";
    } else if (
      (!estado.canalInscrito && foraHa >= config.limiteSemConexaoMs) ||
      estado.falhasDeRebusca >= 2
    ) {
      proxima = "sem_conexao";
    } else {
      proxima = "reconectando";
    }

    if (proxima === "sem_conexao") {
      jaFicouSemConexao = true;
      limparReconectado();
    } else if (proxima === "conectado" && jaFicouSemConexao) {
      jaFicouSemConexao = false;
      proxima = "reconectado";
      limparReconectado();
      timerReconectado = setTimeout(() => {
        timerReconectado = null;
        if (estado.conexao === "reconectado") atualizar({ conexao: "conectado" });
      }, config.reconectadoMs);
    } else if (proxima === "conectado" && estado.conexao === "reconectado") {
      proxima = "reconectado"; // mantém o aviso até o timer dele acabar
    } else if (proxima === "reconectando") {
      limparReconectado();
    }
    atualizar({ conexao: proxima });
  }

  function limparReconectado(): void {
    if (timerReconectado) clearTimeout(timerReconectado);
    timerReconectado = null;
  }

  function canalFora(): void {
    if (foraDesdeMono === null) foraDesdeMono = mono();
    atualizar({ canalInscrito: false });
    aguardandoRebuscaAposInscricao = true;
    if (!timerSemConexao) {
      timerSemConexao = setTimeout(() => {
        timerSemConexao = null;
        recalcularConexao();
      }, config.limiteSemConexaoMs);
    }
    recalcularConexao();
  }

  function canalDePe(): void {
    foraDesdeMono = null;
    if (timerSemConexao) clearTimeout(timerSemConexao);
    timerSemConexao = null;
    aguardandoRebuscaAposInscricao = true;
    // Só uma rebusca que COMECE a partir de agora vale como "atualizado depois da inscrição".
    seqMinimoParaConectar = seqRebusca + 1;
    atualizar({ canalInscrito: true, jaConectou: true });
    recalcularConexao();
    void rebuscar("inscrito");
  }

  // ---- rebusca ----------------------------------------------------------------------------
  let seqRebusca = 0;
  let emVoo: Promise<boolean> | null = null;
  let abortarEmVoo: (() => void) | null = null;
  let outraDepois = false;
  let timerDebounce: ReturnType<typeof setTimeout> | null = null;
  let inicioDebounce = 0;
  let timerNovaTentativa: ReturnType<typeof setTimeout> | null = null;
  let ligado = false;

  // `_motivo` só documenta quem pediu a rebusca (leitura do código e dos testes); não muda o comportamento.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  function rebuscar(_motivo: MotivoRebusca = "manual"): Promise<boolean> {
    if (!ligado || estado.sessaoEncerrada) return Promise.resolve(false);
    if (emVoo) {
      outraDepois = true; // nunca duas ao mesmo tempo: mais uma assim que esta terminar
      return emVoo;
    }
    const execucao = executarRebusca().finally(() => {
      emVoo = null;
      abortarEmVoo = null;
      if (outraDepois && ligado && !estado.sessaoEncerrada) {
        outraDepois = false;
        void rebuscar("manual");
      }
    });
    emVoo = execucao;
    return execucao;
  }

  async function executarRebusca(): Promise<boolean> {
    const meuSeq = ++seqRebusca;
    const controle = new AbortController();
    const inicio = mono();
    const timer = setTimeout(() => controle.abort(), config.timeoutBuscaMs);
    abortarEmVoo = () => controle.abort();

    try {
      const resposta = await Promise.race([
        opcoes.buscarSnapshot(controle.signal),
        new Promise<never>((_, rejeitar) => {
          controle.signal.addEventListener("abort", () =>
            rejeitar(new Error("rebusca abandonada")),
          );
        }),
      ]);
      const fim = mono();
      if (!ligado) return false;

      if (!resposta.ok) {
        // sem_permissao: a sessão acabou ou o perfil foi desativado
        atualizar({ sessaoEncerrada: true });
        pararTemporizadores();
        recalcularConexao();
        return false;
      }
      aceitarSnapshot(resposta, (inicio + fim) / 2);
      if (meuSeq >= seqMinimoParaConectar) aguardandoRebuscaAposInscricao = false;
      atualizar({ falhasDeRebusca: 0 });
      recalcularConexao();
      return true;
    } catch {
      if (!ligado) return false;
      atualizar({ falhasDeRebusca: estado.falhasDeRebusca + 1 });
      recalcularConexao();
      agendarNovaTentativa();
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function agendarNovaTentativa(): void {
    if (timerNovaTentativa || !ligado) return;
    timerNovaTentativa = setTimeout(() => {
      timerNovaTentativa = null;
      void rebuscar("tentativa");
    }, config.novaTentativaMs);
  }

  /** Aviso do canal: rebusca com debounce (rajada vira uma só; espera máxima de debounceMaxMs). */
  function agendarRebuscaPorAviso(): void {
    const agora = mono();
    if (timerDebounce === null) inicioDebounce = agora;
    else clearTimeout(timerDebounce);
    const espera = Math.max(
      0,
      Math.min(config.debounceMs, config.debounceMaxMs - (agora - inicioDebounce)),
    );
    timerDebounce = setTimeout(() => {
      timerDebounce = null;
      void rebuscar("aviso");
    }, espera);
  }

  // ---- canal ------------------------------------------------------------------------------
  let cliente: ClienteRealtimeLike | null = null;
  let canal: CanalLike | null = null;
  let geracaoCanal = 0;
  let abrindoCanal = false;

  async function abrirCanal(): Promise<void> {
    if (!cliente || !ligado || abrindoCanal) return;
    abrindoCanal = true;
    const minha = ++geracaoCanal;
    let tentarDeNovo = false;
    try {
      // Canal privado: o token do usuário tem que estar no Realtime ANTES de assinar.
      await comTimeout(cliente.realtime.setAuth(), config.timeoutBuscaMs);
      if (!ligado || minha !== geracaoCanal) {
        // Desligado e religado enquanto esperava (o React em desenvolvimento liga, desliga e liga de
        // novo): esta tentativa ficou velha, mas quem religou não pôde abrir o canal por causa dela.
        tentarDeNovo = ligado;
        return;
      }

      const novo = cliente.channel(topico, { config: { private: true } });
      for (const evento of BALCAO_EVENTS) {
        novo.on("broadcast", { event: evento }, () => {
          if (minha === geracaoCanal) agendarRebuscaPorAviso(); // só avisa: o conteúdo não é usado
        });
      }
      canal = novo;
      novo.subscribe((status) => {
        if (minha !== geracaoCanal || !ligado) return;
        if (status === "SUBSCRIBED") canalDePe();
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          canalFora();
        }
      });
    } catch {
      if (minha === geracaoCanal) canalFora();
    } finally {
      abrindoCanal = false;
      if (tentarDeNovo && ligado && canal === null) void abrirCanal();
    }
  }

  async function fecharCanal(): Promise<void> {
    geracaoCanal++; // os callbacks do canal antigo passam a ser ignorados
    const antigo = canal;
    canal = null;
    if (antigo && cliente) {
      try {
        await cliente.removeChannel(antigo);
      } catch {
        // canal já morto: nada a fazer
      }
    }
  }

  async function reabrirCanal(): Promise<void> {
    await fecharCanal();
    if (ligado) await abrirCanal();
  }

  /**
   * Verificação local, sem rede, a cada `intervaloSaudeMs` (e ao voltar a aba/internet): garante que
   * o soquete e o canal estão de pé. Cobre o caso em que a biblioteca não reconecta sozinha (por
   * exemplo `disconnect()` manual, ou canal "closed"). Nota sobre o heartbeatCallback do
   * supabase-js 2.119.0: o status "disconnected" NÃO chega ao callback do usuário (o realtime-js o
   * filtra), então a receita "reconectar quando disconnected" é inócua nesta versão; esta
   * verificação é o que realmente reconecta.
   */
  function verificarSaude(): void {
    if (!ligado || !cliente || estado.sessaoEncerrada) return;
    recalcularConexao();
    try {
      if (!cliente.realtime.isConnected()) cliente.realtime.connect();
    } catch {
      // connect() não deve lançar; se lançar, a próxima verificação tenta de novo
    }
    const sem = canal === null || canal.state === "closed";
    const muitoTempoFora =
      foraDesdeMono !== null && mono() - foraDesdeMono >= config.reabrirCanalAposMs;
    if (!abrindoCanal && (sem || (muitoTempoFora && canal?.state !== "joining"))) {
      void reabrirCanal();
    }
  }

  /** O heartbeat do Realtime avisou algo: só "timeout" e "error" interessam (status do canal já cobre o resto). */
  function aoHeartbeatDoRealtime(status: string): void {
    if (status === "timeout" || status === "error" || status === "disconnected") verificarSaude();
  }

  // ---- batimento --------------------------------------------------------------------------
  let cancelarBatimento: (() => void) | null = null;
  let batimentoEmVoo = false;

  async function enviarBatimento(): Promise<void> {
    if (!ligado || !estado.turnoIniciado || batimentoEmVoo || estado.sessaoEncerrada) return;
    batimentoEmVoo = true;
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), config.timeoutBuscaMs);
    try {
      await Promise.race([
        opcoes.registrarBatimento(controle.signal),
        new Promise<never>((_, rejeitar) => {
          controle.signal.addEventListener("abort", () =>
            rejeitar(new Error("batimento abandonado")),
          );
        }),
      ]);
      atualizar({
        batimento: { falhasSeguidas: 0, enviados: estado.batimento.enviados + 1 },
      });
    } catch {
      atualizar({
        batimento: { ...estado.batimento, falhasSeguidas: estado.batimento.falhasSeguidas + 1 },
      });
    } finally {
      clearTimeout(timer);
      batimentoEmVoo = false;
    }
  }

  function iniciarTurno(): void {
    if (estado.turnoIniciado) return;
    atualizar({ turnoIniciado: true, batimento: { falhasSeguidas: 0, enviados: 0 } });
    if (ligado) ligarBatimento();
  }

  function ligarBatimento(): void {
    if (cancelarBatimento) return;
    void enviarBatimento(); // o primeiro sai na hora: o cardápio passa a aceitar pedidos sem esperar 30 s
    cancelarBatimento = agendador.cada(config.intervaloBatimentoMs, () => void enviarBatimento());
  }

  function pararTurno(): void {
    cancelarBatimento?.();
    cancelarBatimento = null;
    atualizar({ turnoIniciado: false });
  }

  // ---- ciclo de vida ----------------------------------------------------------------------
  const cancelamentos: (() => void)[] = [];
  let cancelarRebuscaPeriodica: (() => void) | null = null;
  let cancelarSaude: (() => void) | null = null;

  function pararTemporizadores(): void {
    cancelarRebuscaPeriodica?.();
    cancelarRebuscaPeriodica = null;
    cancelarSaude?.();
    cancelarSaude = null;
    cancelarBatimento?.();
    cancelarBatimento = null;
    for (const t of [timerDebounce, timerNovaTentativa, timerSemConexao, timerReconectado]) {
      if (t) clearTimeout(t);
    }
    timerDebounce = timerNovaTentativa = timerSemConexao = timerReconectado = null;
  }

  function iniciar(): void {
    if (ligado) return;
    ligado = true;
    cliente = opcoes.obterCliente();

    // Navegador: aba visível, internet, e renovação de sessão
    cancelamentos.push(
      ambiente.ouvir("visibilitychange", () => {
        if (!ambiente.visivel()) return;
        void rebuscar("visivel");
        verificarSaude();
        if (estado.turnoIniciado) void enviarBatimento();
      }),
      ambiente.ouvir("online", () => {
        atualizar({ semInternet: false });
        recalcularConexao();
        void rebuscar("online");
        verificarSaude();
        if (estado.turnoIniciado) void enviarBatimento();
      }),
      ambiente.ouvir("offline", () => {
        atualizar({ semInternet: true });
        recalcularConexao();
      }),
    );
    const sessao = cliente.auth.onAuthStateChange((evento) => {
      if (evento === "TOKEN_REFRESHED" || evento === "SIGNED_IN") {
        // O supabase-js já repassa o token novo ao Realtime; pedir de novo é barato e garante que o
        // canal privado não fica com o token vencido.
        void cliente?.realtime.setAuth().catch(() => {});
      } else if (evento === "SIGNED_OUT") {
        atualizar({ sessaoEncerrada: true });
        pararTemporizadores();
        recalcularConexao();
      }
    });
    cancelamentos.push(() => sessao.data.subscription.unsubscribe());
    if (opcoes.ouvirHeartbeatDoRealtime) {
      cancelamentos.push(opcoes.ouvirHeartbeatDoRealtime(aoHeartbeatDoRealtime));
    }

    cancelarRebuscaPeriodica = agendador.cada(
      config.intervaloRebuscaMs,
      () => void rebuscar("periodica"),
    );
    cancelarSaude = agendador.cada(config.intervaloSaudeMs, verificarSaude);

    atualizar({ semInternet: !ambiente.online() });
    recalcularConexao();
    void abrirCanal();
    void rebuscar("inicio");
    if (estado.turnoIniciado) ligarBatimento();
  }

  async function parar(): Promise<void> {
    if (!ligado) return;
    ligado = false;
    pararTemporizadores();
    abortarEmVoo?.();
    for (const cancelar of cancelamentos.splice(0)) cancelar();
    outraDepois = false;
    foraDesdeMono = null;
    aguardandoRebuscaAposInscricao = true;
    jaFicouSemConexao = false;
    estado = { ...estado, canalInscrito: false, conexao: "reconectando", falhasDeRebusca: 0 };
    await fecharCanal();
    // Se religou durante a espera (React em desenvolvimento), o cliente já é do novo ciclo.
    if (!ligado) cliente = null;
  }

  // ---- ligação com React ------------------------------------------------------------------
  function subscribe(ouvinte: () => void): () => void {
    ouvintes.add(ouvinte);
    if (ouvintes.size === 1) iniciar();
    return () => {
      ouvintes.delete(ouvinte);
      if (ouvintes.size === 0) void parar();
    };
  }

  return {
    getEstado: () => estado,
    subscribe,
    iniciar,
    parar,
    rebuscar,
    iniciarTurno,
    pararTurno,
    agoraServidorMs: () => relogio.agoraMs(),
    sinais() {
      const agora = relogio.agoraMs();
      if (!estado.snapshot || agora === null) return null;
      return analisarFila(estado.snapshot, agora);
    },
    aoHeartbeatDoRealtime,
  };
}

/** Rejeita se a promessa não resolver em `ms` (a promessa original segue por conta própria). */
function comTimeout<T>(promessa: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolver, rejeitar) => {
    const timer = setTimeout(() => rejeitar(new Error("tempo esgotado")), ms);
    promessa.then(
      (valor) => {
        clearTimeout(timer);
        resolver(valor);
      },
      (erro) => {
        clearTimeout(timer);
        rejeitar(erro);
      },
    );
  });
}
