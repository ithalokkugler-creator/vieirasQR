import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chamado, iso, pedido, retrato, RESTAURANTE_ID } from "../../../tests/apoio/balcao";
import {
  criarControladorPainel,
  type Agendador,
  type AmbientePainel,
  type CanalLike,
  type ClienteRealtimeLike,
  type ConfigPainel,
  type OpcoesPainel,
} from "./conexao";
import type { PanelSnapshotResult } from "./contratos";

/**
 * Conexão do painel com relógio falso e canal simulado: debounce e não sobreposição das rebuscas,
 * resposta fora de ordem, rebusca periódica e nos gatilhos, máquina de estado da conexão, batimento,
 * detecção pelo relógio do servidor, saúde do canal, sessão e ciclo de vida.
 */

const T0 = Date.parse("2026-11-18T22:00:00Z");

class CanalFalso implements CanalLike {
  state = "joining";
  handlers = new Map<string, (m: { event?: string; payload?: unknown }) => void>();
  aoStatus: ((status: string) => void) | null = null;
  constructor(readonly topico: string) {}
  on(_tipo: "broadcast", filtro: { event: string }, cb: (m: { event?: string }) => void) {
    this.handlers.set(filtro.event, cb);
    return this;
  }
  subscribe(cb?: (status: string) => void) {
    this.aoStatus = cb ?? null;
    return this;
  }
  /** O servidor respondeu à inscrição / o canal caiu... */
  status(status: string) {
    this.state = status === "SUBSCRIBED" ? "joined" : status === "CLOSED" ? "closed" : "errored";
    this.aoStatus?.(status);
  }
  aviso(evento = "order_changed") {
    this.handlers.get(evento)?.({
      event: evento,
      payload: { op: "insert", public_id: "ignorado" },
    });
  }
}

type Montagem = ReturnType<typeof montar>;

function montar(
  extras: Partial<OpcoesPainel> & { config?: Partial<ConfigPainel> } = {},
  respostas?: () => Promise<PanelSnapshotResult>,
) {
  const canais: CanalFalso[] = [];
  const chamadas: string[] = [];
  let socketConectado = true;
  let ouvinteSessao: ((evento: string, sessao: unknown) => void) | null = null;
  const desinscreveu = vi.fn();

  const cliente: ClienteRealtimeLike = {
    channel(topico) {
      chamadas.push(`channel:${topico}`);
      const canal = new CanalFalso(topico);
      canais.push(canal);
      return canal;
    },
    removeChannel: vi.fn(async (canal: CanalLike) => {
      chamadas.push("removeChannel");
      (canal as CanalFalso).state = "closed";
    }),
    realtime: {
      setAuth: vi.fn(async () => {
        chamadas.push("setAuth");
      }),
      connect: vi.fn(() => {
        chamadas.push("connect");
        socketConectado = true;
      }),
      isConnected: () => socketConectado,
    },
    auth: {
      onAuthStateChange(cb) {
        ouvinteSessao = cb;
        return { data: { subscription: { unsubscribe: desinscreveu } } };
      },
    },
  };

  const ambiente = {
    visivelAgora: true,
    onlineAgora: true,
    ouvintes: {
      visibilitychange: [] as (() => void)[],
      online: [] as (() => void)[],
      offline: [] as (() => void)[],
    },
    visivel() {
      return this.visivelAgora;
    },
    online() {
      return this.onlineAgora;
    },
    ouvir(evento: "visibilitychange" | "online" | "offline", fn: () => void) {
      this.ouvintes[evento].push(fn);
      return () => {
        this.ouvintes[evento] = this.ouvintes[evento].filter((f) => f !== fn);
      };
    },
    emitir(evento: "visibilitychange" | "online" | "offline") {
      for (const fn of [...this.ouvintes[evento]]) fn();
    },
  };

  const buscar = vi.fn<(signal: AbortSignal) => Promise<PanelSnapshotResult>>(
    respostas ?? (async () => retrato({ serverMs: Date.now() })),
  );
  const batimento = vi.fn<(signal: AbortSignal) => Promise<unknown>>(async () => ({ ok: true }));

  const c = criarControladorPainel({
    restaurantId: RESTAURANTE_ID,
    obterCliente: () => cliente,
    buscarSnapshot: buscar,
    registrarBatimento: batimento,
    ambiente: ambiente as unknown as AmbientePainel,
    monotonico: () => Date.now(),
    ...extras,
  });
  return {
    c,
    cliente,
    canais,
    chamadas,
    ambiente,
    buscar,
    batimento,
    desinscreveu,
    sessao: (evento: string) => ouvinteSessao?.(evento, null),
    derrubarSocket: () => {
      socketConectado = false;
    },
  };
}

const passar = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Liga, deixa o canal abrir e o inicial rebuscar, e inscreve o canal. */
async function ligarEInscrever(m: Montagem) {
  m.c.iniciar();
  await passar(0);
  m.canais[0].status("SUBSCRIBED");
  await passar(0);
}

/** Resposta que só resolve quando o teste mandar. */
function adiada() {
  let resolver!: (r: PanelSnapshotResult) => void;
  const promessa = new Promise<PanelSnapshotResult>((res) => (resolver = res));
  return { promessa, resolver };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("abertura do canal", () => {
  it("renova o token do Realtime ANTES de assinar e assina o canal PRIVADO do restaurante", async () => {
    const m = montar();
    m.c.iniciar();
    await passar(0);
    expect(m.chamadas.slice(0, 2)).toEqual(["setAuth", `channel:balcao:${RESTAURANTE_ID}`]);
    expect([...m.canais[0].handlers.keys()].sort()).toEqual([
      "missing_item_changed",
      "order_changed",
      "service_call_changed",
      "settings_changed",
      "table_session_changed",
    ]);
    await m.c.parar();
  });

  it("liga, desliga e liga de novo antes de o token chegar (React em desenvolvimento): o canal abre mesmo assim", async () => {
    const m = montar();
    m.c.iniciar();
    const parada = m.c.parar();
    m.c.iniciar();
    await passar(0);
    await parada;
    await passar(0);
    expect(m.canais.length).toBeGreaterThanOrEqual(1);
    const canal = m.canais[m.canais.length - 1];
    canal.status("SUBSCRIBED");
    await passar(0);
    expect(m.c.getEstado().conexao).toBe("conectado");
    // e a verificação de saúde ainda enxerga o cliente (não ficou nulo na parada atrasada)
    await passar(6_000);
    expect(m.canais.every((c) => c.state !== "closed")).toBe(true);
    await m.c.parar();
  });

  it("pede privado: channel(topic, { config: { private: true } })", async () => {
    const channel = vi.fn((topico: string, opcoes: { config: { private: boolean } }) => {
      void topico;
      void opcoes;
      return new CanalFalso("x") as CanalLike;
    });
    const m = montar({
      obterCliente: () => ({ ...montar().cliente, channel }),
    });
    m.c.iniciar();
    await passar(0);
    expect(channel).toHaveBeenCalledWith(`balcao:${RESTAURANTE_ID}`, { config: { private: true } });
    await m.c.parar();
  });

  it("não rebusca por conta própria antes de ligar; a primeira rebusca sai ao ligar", async () => {
    const m = montar();
    expect(m.buscar).not.toHaveBeenCalled();
    m.c.iniciar();
    await passar(0);
    expect(m.buscar).toHaveBeenCalledTimes(1);
    expect(m.c.getEstado().snapshot).not.toBeNull();
    await m.c.parar();
  });

  it("a primeira renderização (retrato do servidor) já enche a tela e o relógio", () => {
    const inicial = retrato({ serverMs: T0, orders: [pedido()] });
    const m = montar({ snapshotInicial: inicial });
    expect(m.c.getEstado().snapshot).toBe(inicial);
    expect(m.c.agoraServidorMs()).toBe(T0);
  });
});

describe("rebusca ao inscrever e nas reconexões", () => {
  it("fica SUBSCRIBED: rebusca DEPOIS da inscrição; a de antes não vale como 'atualizado'", async () => {
    const primeira = adiada();
    const segunda = adiada();
    const fila = [primeira, segunda];
    const m = montar({}, () => fila.shift()!.promessa);
    m.c.iniciar();
    await passar(0); // rebusca inicial em voo
    m.canais[0].status("SUBSCRIBED");
    await passar(0);
    expect(m.buscar).toHaveBeenCalledTimes(1); // nunca duas ao mesmo tempo

    primeira.resolver(retrato({ serverMs: Date.now() }));
    await passar(0);
    // a inicial começou ANTES da inscrição: ainda não vale; outra começa já
    expect(m.buscar).toHaveBeenCalledTimes(2);
    expect(m.c.getEstado().conexao).toBe("reconectando");

    segunda.resolver(retrato({ serverMs: Date.now() }));
    await passar(0);
    expect(m.c.getEstado().conexao).toBe("conectado");
    await m.c.parar();
  });

  it("reconexão (SUBSCRIBED de novo) rebusca e traz o que apareceu no intervalo", async () => {
    let n = 0;
    const m = montar({}, async () =>
      retrato({ serverMs: Date.now(), orders: n++ >= 2 ? [pedido()] : [] }),
    );
    await ligarEInscrever(m);
    expect(m.c.getEstado().snapshot?.orders).toHaveLength(0);

    m.canais[0].status("CHANNEL_ERROR");
    await passar(2_000);
    const antes = m.buscar.mock.calls.length;
    m.canais[0].status("SUBSCRIBED");
    await passar(0);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    expect(m.c.getEstado().snapshot?.orders).toHaveLength(1);
    await m.c.parar();
  });
});

describe("aviso do canal: rebusca com debounce, uma por vez, resposta mais nova vence", () => {
  it("o aviso é só um aviso: o conteúdo da mensagem nunca é usado", async () => {
    const m = montar();
    await ligarEInscrever(m);
    const antes = m.buscar.mock.calls.length;
    m.canais[0].aviso("order_changed");
    await passar(250);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    expect(m.c.getEstado().snapshot?.orders).toEqual([]); // o payload falso não entrou no retrato
    await m.c.parar();
  });

  it("rajada de avisos vira UMA rebusca no fim do debounce", async () => {
    const m = montar();
    await ligarEInscrever(m);
    const antes = m.buscar.mock.calls.length;
    for (let i = 0; i < 6; i++) {
      m.canais[0].aviso();
      await passar(50);
    }
    expect(m.buscar.mock.calls.length).toBe(antes); // ainda esperando a rajada acabar
    await passar(200);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    await m.c.parar();
  });

  it("rajada que não para: a espera máxima de 1 s garante a rebusca", async () => {
    const m = montar();
    await ligarEInscrever(m);
    const antes = m.buscar.mock.calls.length;
    for (let i = 0; i < 12; i++) {
      m.canais[0].aviso();
      await passar(150); // sempre antes dos 200 ms: o debounce puro nunca dispararia
    }
    expect(m.buscar.mock.calls.length).toBeGreaterThan(antes);
    await m.c.parar();
  });

  it("nunca duas rebuscas sobrepostas: avisos durante uma em voo viram UMA depois dela", async () => {
    let emVoo = 0;
    let maximo = 0;
    const adiadas: ReturnType<typeof adiada>[] = [];
    const m = montar({}, () => {
      emVoo++;
      maximo = Math.max(maximo, emVoo);
      const a = adiada();
      adiadas.push(a);
      return a.promessa.finally(() => emVoo--);
    });
    m.c.iniciar();
    await passar(0);
    expect(adiadas).toHaveLength(1);

    for (let i = 0; i < 5; i++) {
      m.canais[0].aviso();
      void m.c.rebuscar("manual");
      await passar(300);
    }
    expect(adiadas).toHaveLength(1); // continua uma só

    adiadas[0].resolver(retrato({ serverMs: Date.now() }));
    await passar(0);
    expect(adiadas).toHaveLength(2); // a "mais uma depois"
    adiadas[1].resolver(retrato({ serverMs: Date.now() }));
    await passar(0);
    expect(adiadas).toHaveLength(2);
    expect(maximo).toBe(1);
    await m.c.parar();
  });

  it("resposta fora de ordem: uma atrasada (já abandonada) mais VELHA não substitui a nova", async () => {
    const lenta = adiada();
    let n = 0;
    const m = montar({}, () => {
      n++;
      if (n === 1) return lenta.promessa; // a primeira nunca responde a tempo
      return Promise.resolve(
        retrato({ serverMs: Date.now(), orders: [pedido({ table_number: 77 })] }),
      );
    });
    m.c.iniciar();
    await passar(0);
    await passar(10_000); // timeout de 10 s: a primeira é abandonada (conta como falha)
    await passar(3_000); // nova tentativa
    const novo = m.c.getEstado().snapshot!;
    expect(novo.orders[0].table_number).toBe(77);
    expect(m.c.getEstado().falhasDeRebusca).toBe(0);

    // a requisição abandonada responde agora, com um retrato MAIS VELHO e um pedido diferente
    lenta.resolver(retrato({ serverMs: T0, orders: [pedido({ table_number: 1 })] }));
    await passar(0);
    expect(m.c.getEstado().snapshot).toBe(novo);
    await m.c.parar();
  });

  it("o retrato do servidor (primeira renderização) não sobrescreve um retrato mais novo", async () => {
    const m = montar({
      snapshotInicial: retrato({ serverMs: T0 - 5_000, orders: [pedido({ table_number: 5 })] }),
    });
    m.c.iniciar();
    await passar(0);
    const rebuscado = m.c.getEstado().snapshot!;
    expect(rebuscado.server_time).toBe(iso(T0));
    expect(m.c.getEstado().versaoDoRetrato).toBe(2);
    await m.c.parar();
  });

  it("retrato com o mesmo server_time ou mais novo é aceito; mais velho é ignorado", async () => {
    const respostas = [T0 + 1000, T0 + 1000, T0 + 500, T0 + 2000];
    const m = montar({}, async () => retrato({ serverMs: respostas.shift()! }));
    m.c.iniciar();
    await passar(0);
    expect(m.c.getEstado().versaoDoRetrato).toBe(1);
    await m.c.rebuscar();
    expect(m.c.getEstado().versaoDoRetrato).toBe(2); // igual: aceito
    await m.c.rebuscar();
    expect(m.c.getEstado().versaoDoRetrato).toBe(2); // mais velho: ignorado
    await m.c.rebuscar();
    expect(m.c.getEstado().versaoDoRetrato).toBe(3);
    await m.c.parar();
  });
});

describe("rebusca periódica e gatilhos", () => {
  it("a cada 20 s, sempre, haja aviso ou não", async () => {
    const m = montar();
    await ligarEInscrever(m);
    await passar(1_000);
    const antes = m.buscar.mock.calls.length;
    await passar(20_000 * 3);
    expect(m.buscar.mock.calls.length).toBe(antes + 3);
    await m.c.parar();
  });

  it("usa o agendador recebido (no navegador, o do Web Worker) para os temporizadores periódicos", async () => {
    const periodos: number[] = [];
    const agendador: Agendador = {
      cada(ms) {
        periodos.push(ms);
        return () => {};
      },
    };
    const m = montar({ agendador });
    m.c.iniciar();
    m.c.iniciarTurno();
    await passar(0);
    expect(periodos.sort((a, b) => a - b)).toEqual([5_000, 20_000, 30_000]);
    await m.c.parar();
  });

  it("aba que volta a ficar visível rebusca; esconder não", async () => {
    const m = montar();
    await ligarEInscrever(m);
    const antes = m.buscar.mock.calls.length;
    m.ambiente.visivelAgora = false;
    m.ambiente.emitir("visibilitychange");
    await passar(10);
    expect(m.buscar.mock.calls.length).toBe(antes);
    m.ambiente.visivelAgora = true;
    m.ambiente.emitir("visibilitychange");
    await passar(10);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    await m.c.parar();
  });

  it("a internet que volta rebusca", async () => {
    const m = montar();
    await ligarEInscrever(m);
    const antes = m.buscar.mock.calls.length;
    m.ambiente.onlineAgora = false;
    m.ambiente.emitir("offline");
    m.ambiente.onlineAgora = true;
    m.ambiente.emitir("online");
    await passar(10);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    await m.c.parar();
  });
});

describe("estado de conexão para a tela", () => {
  it("começa 'reconectando', vira 'conectado' com canal inscrito e rebusca feita depois dele", async () => {
    const m = montar();
    expect(m.c.getEstado().conexao).toBe("reconectando");
    expect(m.c.getEstado().jaConectou).toBe(false);
    await ligarEInscrever(m);
    expect(m.c.getEstado()).toMatchObject({
      conexao: "conectado",
      jaConectou: true,
      canalInscrito: true,
    });
    await m.c.parar();
  });

  it("queda curta (menos de 10 s) volta a 'conectado' direto, sem o aviso de 'reconectado'", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.canais[0].status("CLOSED");
    expect(m.c.getEstado().conexao).toBe("reconectando");
    await passar(9_000);
    expect(m.c.getEstado().conexao).toBe("reconectando");
    // "closed" não se refaz sozinho: a verificação de saúde abriu outro canal nesse meio-tempo
    m.canais.at(-1)!.status("SUBSCRIBED");
    await passar(0);
    expect(m.c.getEstado().conexao).toBe("conectado");
    await passar(6_000);
    expect(m.c.getEstado().conexao).toBe("conectado");
    await m.c.parar();
  });

  it("canal fora por 10 s ou mais: 'sem_conexao'; ao voltar mostra 'reconectado' por 5 s e depois 'conectado'", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.canais[0].status("TIMED_OUT");
    await passar(9_999);
    expect(m.c.getEstado().conexao).toBe("reconectando");
    await passar(1);
    expect(m.c.getEstado().conexao).toBe("sem_conexao");

    m.canais[0].status("SUBSCRIBED");
    // inscrito, mas só vira "conectado" depois da rebusca ("Pedidos atualizados")
    await passar(0);
    expect(m.c.getEstado().conexao).toBe("reconectado");
    await passar(4_900);
    expect(m.c.getEstado().conexao).toBe("reconectado");
    await passar(200);
    expect(m.c.getEstado().conexao).toBe("conectado");
    await m.c.parar();
  });

  it("'reconectado' só aparece depois de a rebusca da reconexão terminar", async () => {
    let n = 0;
    const lenta = adiada();
    const m = montar({}, () =>
      ++n === 3 ? lenta.promessa : Promise.resolve(retrato({ serverMs: Date.now() })),
    );
    await ligarEInscrever(m);
    m.canais[0].status("CHANNEL_ERROR");
    await passar(11_000);
    expect(m.c.getEstado().conexao).toBe("sem_conexao");
    m.canais[0].status("SUBSCRIBED");
    await passar(0);
    // canal de volta, mas os pedidos ainda não foram relidos: nem "sem conexão" nem "reconectado"
    expect(m.c.getEstado().conexao).toBe("reconectando");
    lenta.resolver(retrato({ serverMs: Date.now() }));
    await passar(0);
    expect(m.c.getEstado().conexao).toBe("reconectado");
    await m.c.parar();
  });

  it("rebusca falhando: uma falha 'reconectando', duas seguidas 'sem_conexao', sucesso 'reconectado'", async () => {
    let falhar = false;
    const m = montar({}, async () => {
      if (falhar) throw new Error("rede");
      return retrato({ serverMs: Date.now() });
    });
    await ligarEInscrever(m);
    falhar = true;
    await m.c.rebuscar();
    expect(m.c.getEstado()).toMatchObject({ conexao: "reconectando", falhasDeRebusca: 1 });
    await passar(3_000); // nova tentativa automática
    expect(m.c.getEstado()).toMatchObject({ conexao: "sem_conexao", falhasDeRebusca: 2 });
    falhar = false;
    await passar(3_000);
    expect(m.c.getEstado()).toMatchObject({ conexao: "reconectado", falhasDeRebusca: 0 });
    await m.c.parar();
  });

  it("navegador sem internet: 'sem_conexao' na hora; internet volta: 'reconectado' depois da rebusca", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.ambiente.onlineAgora = false;
    m.ambiente.emitir("offline");
    expect(m.c.getEstado()).toMatchObject({ conexao: "sem_conexao", semInternet: true });
    m.ambiente.onlineAgora = true;
    m.ambiente.emitir("online");
    await passar(0);
    expect(m.c.getEstado()).toMatchObject({ conexao: "reconectado", semInternet: false });
    await m.c.parar();
  });

  it("começar sem internet já mostra 'sem_conexao'", async () => {
    const m = montar();
    m.ambiente.onlineAgora = false;
    m.c.iniciar();
    expect(m.c.getEstado().conexao).toBe("sem_conexao");
    await m.c.parar();
  });
});

describe("sessão", () => {
  it("renovar o token (TOKEN_REFRESHED) pede o token novo ao Realtime; SIGNED_IN também", async () => {
    const m = montar();
    await ligarEInscrever(m);
    const antes = vi.mocked(m.cliente.realtime.setAuth).mock.calls.length;
    m.sessao("TOKEN_REFRESHED");
    m.sessao("INITIAL_SESSION"); // não precisa
    m.sessao("SIGNED_IN");
    expect(vi.mocked(m.cliente.realtime.setAuth).mock.calls.length).toBe(antes + 2);
    await m.c.parar();
  });

  it("sem_permissao na rebusca: sessão encerrada, 'sem_conexao' e nenhum temporizador sobra", async () => {
    let negar = false;
    const m = montar({}, async () =>
      negar ? ({ ok: false, code: "sem_permissao" } as const) : retrato({ serverMs: Date.now() }),
    );
    await ligarEInscrever(m);
    negar = true;
    await m.c.rebuscar();
    expect(m.c.getEstado()).toMatchObject({ sessaoEncerrada: true, conexao: "sem_conexao" });
    const chamadas = m.buscar.mock.calls.length;
    await passar(60_000);
    expect(m.buscar.mock.calls.length).toBe(chamadas); // parou de rebuscar
    await m.c.parar();
  });

  it("SIGNED_OUT encerra a sessão", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.sessao("SIGNED_OUT");
    expect(m.c.getEstado()).toMatchObject({ sessaoEncerrada: true, conexao: "sem_conexao" });
    await m.c.parar();
  });
});

describe("saúde do canal e do soquete (reconexão)", () => {
  it("soquete caído: a verificação de saúde (a cada 5 s) reconecta", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.derrubarSocket();
    await passar(5_000);
    expect(m.cliente.realtime.connect).toHaveBeenCalled();
    await m.c.parar();
  });

  it("'timeout' do batimento do Realtime verifica na hora, sem esperar os 5 s", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.derrubarSocket();
    m.c.aoHeartbeatDoRealtime("ok");
    expect(m.cliente.realtime.connect).not.toHaveBeenCalled();
    m.c.aoHeartbeatDoRealtime("timeout");
    expect(m.cliente.realtime.connect).toHaveBeenCalledTimes(1);
    await m.c.parar();
  });

  it("canal 'closed' (a biblioteca não o refaz sozinha): remove e abre outro, e rebusca ao inscrever", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.canais[0].status("CLOSED");
    await passar(5_000);
    expect(m.cliente.removeChannel).toHaveBeenCalledTimes(1);
    expect(m.canais).toHaveLength(2);
    const antes = m.buscar.mock.calls.length;
    m.canais[1].status("SUBSCRIBED");
    await passar(0);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    expect(m.c.getEstado().canalInscrito).toBe(true);
    await m.c.parar();
  });

  it("canal removido por fora (removeAllChannels): a verificação o refaz", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.canais[0].state = "closed"; // o que removeChannel deixa
    m.canais[0].status("CLOSED");
    await passar(5_000);
    expect(m.canais).toHaveLength(2);
    await m.c.parar();
  });

  it("avisos do canal antigo, já substituído, são ignorados", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.canais[0].status("CLOSED");
    await passar(5_000);
    const antes = m.buscar.mock.calls.length;
    m.canais[0].aviso();
    await passar(500);
    expect(m.buscar.mock.calls.length).toBe(antes);
    m.canais[1].aviso();
    await passar(500);
    expect(m.buscar.mock.calls.length).toBe(antes + 1);
    await m.c.parar();
  });
});

describe("batimento do painel (turno iniciado)", () => {
  it("sem turno não bate; iniciarTurno bate na hora e a cada 30 s; pararTurno para", async () => {
    const m = montar();
    await ligarEInscrever(m);
    await passar(65_000);
    expect(m.batimento).not.toHaveBeenCalled();

    m.c.iniciarTurno();
    await passar(0);
    expect(m.batimento).toHaveBeenCalledTimes(1);
    expect(m.c.getEstado()).toMatchObject({ turnoIniciado: true });
    await passar(30_000);
    expect(m.batimento).toHaveBeenCalledTimes(2);
    await passar(60_000);
    expect(m.batimento).toHaveBeenCalledTimes(4);
    expect(m.c.getEstado().batimento).toEqual({ falhasSeguidas: 0, enviados: 4 });

    m.c.pararTurno();
    await passar(120_000);
    expect(m.batimento).toHaveBeenCalledTimes(4);
    expect(m.c.getEstado().turnoIniciado).toBe(false);
    await m.c.parar();
  });

  it("turno iniciado antes de ligar a conexão: o batimento começa ao ligar", async () => {
    const m = montar();
    m.c.iniciarTurno();
    expect(m.batimento).not.toHaveBeenCalled();
    m.c.iniciar();
    await passar(0);
    expect(m.batimento).toHaveBeenCalledTimes(1);
    await m.c.parar();
  });

  it("falha do batimento é contada, não derruba nada e zera no próximo sucesso", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.batimento.mockRejectedValueOnce(new Error("rede")).mockRejectedValueOnce(new Error("rede"));
    m.c.iniciarTurno();
    await passar(0);
    expect(m.c.getEstado().batimento.falhasSeguidas).toBe(1);
    await passar(30_000);
    expect(m.c.getEstado().batimento.falhasSeguidas).toBe(2);
    await passar(30_000);
    expect(m.c.getEstado().batimento).toEqual({ falhasSeguidas: 0, enviados: 1 });
    expect(m.c.getEstado().conexao).toBe("conectado"); // o canal segue de pé
    await m.c.parar();
  });

  it("nunca dois batimentos ao mesmo tempo; requisição presa é abandonada", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.batimento.mockImplementationOnce(() => new Promise(() => {})); // nunca responde
    m.c.iniciarTurno();
    await passar(0);
    await passar(30_000); // próximo tique: o primeiro ainda em voo (10 s de limite já passou)
    expect(m.batimento.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(m.c.getEstado().batimento.falhasSeguidas).toBeLessThanOrEqual(1);
    await m.c.parar();
  });

  it("aba que volta e internet que volta batem na hora, mas só com o turno iniciado", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.ambiente.emitir("visibilitychange");
    m.ambiente.emitir("online");
    await passar(10);
    expect(m.batimento).not.toHaveBeenCalled();

    m.c.iniciarTurno();
    await passar(0);
    expect(m.batimento).toHaveBeenCalledTimes(1);
    await passar(10_000);
    m.ambiente.emitir("visibilitychange");
    await passar(0);
    expect(m.batimento).toHaveBeenCalledTimes(2);
    m.ambiente.emitir("online");
    await passar(0);
    expect(m.batimento).toHaveBeenCalledTimes(3);
    await m.c.parar();
  });

  it("aba de fundo com temporizador estrangulado: o batimento atrasa mas não duplica nem acumula", async () => {
    // Simula o estrangulamento: o agendador só dispara a cada 60 s (Chrome, aba escondida há 5 min).
    const periodicos: { ms: number; fn: () => void }[] = [];
    const agendador: Agendador = {
      cada(ms, fn) {
        periodicos.push({ ms, fn });
        return () => {};
      },
    };
    const m = montar({ agendador });
    m.c.iniciar();
    m.c.iniciarTurno();
    await passar(0);
    expect(m.batimento).toHaveBeenCalledTimes(1);
    const tique = periodicos.find((p) => p.ms === 30_000)!;
    for (let i = 0; i < 3; i++) {
      await passar(60_000); // 60 s entre disparos: abaixo dos 2 min do banco
      tique.fn();
      await passar(0);
    }
    expect(m.batimento).toHaveBeenCalledTimes(4); // um por disparo, sem rajada atrasada
    await m.c.parar();
  });
});

describe("relógio do servidor: pedido novo, chamado e atrasado", () => {
  it("sinais() mede o tempo com server_time + relógio monotônico, nunca com o do computador", () => {
    let mono = 10_000;
    const inicial = retrato({
      serverMs: T0,
      orders: [
        pedido({ criadoEmMs: T0 - 100_000 }), // novo não visto, 100 s de espera
        pedido({ criadoEmMs: T0 - 100_000, seen_at: iso(T0), status: "preparing" }),
      ],
      service_calls: [chamado()],
    });
    const m = montar({ snapshotInicial: inicial, monotonico: () => mono });
    let sinais = m.c.sinais()!;
    expect(sinais.haPedidoNovoNaoVisto).toBe(true);
    expect(sinais.haChamadoAberto).toBe(true);
    expect(sinais.haPedidoAtrasado).toBe(false);
    expect(sinais.pedidosEmAtencao).toHaveLength(0); // 100 s < 180 s

    // o relógio do COMPUTADOR salta para o ano 2000: nada muda
    vi.setSystemTime(new Date("2000-01-01T00:00:00Z"));
    expect(m.c.sinais()!.haPedidoAtrasado).toBe(false);

    mono += 90_000; // 90 s no relógio monotônico: 190 s de espera
    sinais = m.c.sinais()!;
    expect(sinais.pedidosEmAtencao).toHaveLength(2);
    expect(sinais.haPedidoAtrasado).toBe(false);

    mono += 180_000; // 370 s
    sinais = m.c.sinais()!;
    expect(sinais.pedidosAtrasados).toHaveLength(2);
    expect(sinais.haPedidoAtrasado).toBe(true);
    expect(m.c.agoraServidorMs()).toBe(T0 + 270_000);
  });

  it("os limites vêm do restaurante (warn_after_s, late_after_s)", () => {
    const mono = 0;
    const inicial = retrato({
      serverMs: T0,
      restaurant: { warn_after_s: 30, late_after_s: 60 },
      orders: [pedido({ criadoEmMs: T0 - 45_000, seen_at: iso(T0) })],
    });
    const m = montar({ snapshotInicial: inicial, monotonico: () => mono });
    expect(m.c.sinais()!.pedidosEmAtencao).toHaveLength(1);
    expect(m.c.sinais()!.haPedidoAtrasado).toBe(false);
  });

  it("sem retrato ainda, não há sinais", () => {
    expect(montar().c.sinais()).toBeNull();
    expect(montar().c.agoraServidorMs()).toBeNull();
  });

  it("uma rebusca refaz a âncora do relógio (o meio da requisição)", async () => {
    let mono = 0;
    const m = montar({ monotonico: () => mono }, async () => {
      mono += 400; // a requisição demorou 400 ms
      return retrato({ serverMs: T0 });
    });
    m.c.iniciar();
    await passar(0);
    mono += 100;
    // âncora no meio da requisição (mono 200): agora = T0 + (500 - 200)
    expect(m.c.agoraServidorMs()).toBe(T0 + 300);
    await m.c.parar();
  });
});

describe("ciclo de vida", () => {
  it("modo estrito do React: assina, cancela, assina de novo; fica UM canal vivo e nenhum vazamento", async () => {
    const m = montar();
    const ouvinte = vi.fn();
    const cancelar1 = m.c.subscribe(ouvinte);
    await passar(0);
    cancelar1();
    await passar(0);
    expect(m.cliente.removeChannel).toHaveBeenCalledTimes(1);

    const cancelar2 = m.c.subscribe(ouvinte);
    await passar(0);
    expect(m.canais).toHaveLength(2);
    m.canais[1].status("SUBSCRIBED");
    await passar(0);
    expect(m.c.getEstado().conexao).toBe("conectado");
    cancelar2();
    await passar(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("parar() cancela temporizadores, ouvintes, canal e a rebusca em andamento", async () => {
    const m = montar();
    await ligarEInscrever(m);
    m.c.iniciarTurno();
    m.ambiente.emitir("visibilitychange");
    await m.c.parar();
    expect(m.desinscreveu).toHaveBeenCalled();
    expect(m.ambiente.ouvintes.visibilitychange).toHaveLength(0);
    expect(m.ambiente.ouvintes.online).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    const chamadas = m.buscar.mock.calls.length;
    await passar(120_000);
    expect(m.buscar.mock.calls.length).toBe(chamadas);
    expect(m.batimento.mock.calls.length).toBeLessThan(5);
  });

  it("os ouvintes da tela são avisados a cada mudança de estado", async () => {
    const m = montar();
    const ouvinte = vi.fn();
    m.c.subscribe(ouvinte);
    await passar(0);
    m.canais[0].status("SUBSCRIBED");
    await passar(0);
    expect(ouvinte).toHaveBeenCalled();
    expect(m.c.getEstado()).toBe(m.c.getEstado()); // identidade estável entre mudanças
    await m.c.parar();
  });
});
