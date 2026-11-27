import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  criarMotorDeSom,
  PARTITURAS,
  REPETICAO_MS,
  type ContextoDeAudioLike,
  type EntradaDoSom,
} from "./som";

/** AudioContext simulado: guarda as notas tocadas e deixa o teste decidir se o navegador libera o áudio. */
function contextoFalso(estadoInicial = "suspended") {
  const ouvintes = new Set<() => void>();
  const notas: { frequencia: number; inicio: number; tipo: string }[] = [];
  const ctx = {
    state: estadoInicial,
    currentTime: 100,
    destination: {},
    liberar: true, // resume() funciona (houve gesto)?
    resume: vi.fn(async () => {
      if (ctx.liberar) ctx.mudar("running");
    }),
    close: vi.fn(async () => {}),
    createOscillator: vi.fn(() => {
      const nota = { frequencia: 0, inicio: 0, tipo: "" };
      return {
        set type(v: string) {
          nota.tipo = v;
        },
        frequency: {
          setValueAtTime: (f: number, t: number) => {
            nota.frequencia = f;
            nota.inicio = t;
          },
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
        start: () => {
          notas.push(nota);
        },
        stop: () => {},
      };
    }),
    createGain: vi.fn(() => ({
      gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      connect: () => {},
    })),
    addEventListener: (_: string, fn: () => void) => ouvintes.add(fn),
    removeEventListener: (_: string, fn: () => void) => ouvintes.delete(fn),
    mudar(novo: string) {
      ctx.state = novo;
      for (const fn of [...ouvintes]) fn();
    },
  };
  return { ctx: ctx as unknown as ContextoDeAudioLike & typeof ctx, notas };
}

const entrada = (pedidos: string[] = [], chamados: string[] = []): EntradaDoSom => ({
  alertaPedido: new Set(pedidos),
  chamados: new Set(chamados),
});

async function motorLigado(estadoInicial = "suspended") {
  const { ctx, notas } = contextoFalso(estadoInicial);
  const motor = criarMotorDeSom({ criarContexto: () => ctx, monotonico: () => Date.now() });
  await motor.desbloquear();
  notas.length = 0; // ignora o que o desbloqueio tocou
  return { ctx, notas, motor };
}
const passar = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Quantos sons (grupos de notas) tocaram: pedido = 2 notas, chamado = 1. */
const sons = (notas: { frequencia: number }[]) => ({
  pedidos: notas.filter((n) => n.frequencia === PARTITURAS.pedido[0].frequencia).length,
  chamados: notas.filter((n) => n.frequencia === PARTITURAS.chamado[0].frequencia).length,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-11-18T22:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("sons sintetizados (Web Audio, sem arquivo)", () => {
  it("pedido novo: dois tons em uns 0,5 s; chamado: um tom só, diferente", () => {
    const pedido = PARTITURAS.pedido;
    const chamado = PARTITURAS.chamado;
    expect(pedido).toHaveLength(2);
    const fim = Math.max(...pedido.map((n) => n.inicio + n.duracao));
    expect(fim).toBeGreaterThan(0.45);
    expect(fim).toBeLessThan(0.6);
    expect(pedido[0].frequencia).not.toBe(pedido[1].frequencia);
    expect(chamado).toHaveLength(1);
    expect(pedido.map((n) => n.frequencia)).not.toContain(chamado[0].frequencia);
    expect(chamado[0].onda).not.toBe(pedido[0].onda);
  });

  it("toca as notas no contexto de áudio (frequência e instante)", async () => {
    const { motor, notas } = await motorLigado();
    await motor.tocarConferencia();
    expect(notas.map((n) => n.frequencia)).toEqual(PARTITURAS.pedido.map((n) => n.frequencia));
    expect(notas[1].inicio - notas[0].inicio).toBeCloseTo(0.26, 5);
  });
});

describe("desbloqueio (gesto do usuário) e bloqueio do navegador", () => {
  it("antes do clique: 'nao_iniciado' e nada toca", async () => {
    const { ctx, notas } = contextoFalso();
    const motor = criarMotorDeSom({ criarContexto: () => ctx });
    expect(motor.getEstado().situacao).toBe("nao_iniciado");
    motor.atualizar(entrada(["a"], ["c"]));
    await passar(0);
    expect(notas).toHaveLength(0);
    expect(ctx.resume).not.toHaveBeenCalled();
  });

  it("desbloquear() no clique: resume() e fica 'ligado'", async () => {
    const { ctx, notas } = contextoFalso();
    const motor = criarMotorDeSom({ criarContexto: () => ctx });
    expect(await motor.desbloquear()).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(motor.getEstado().situacao).toBe("ligado");
    void notas;
  });

  it("o navegador não libera: fica 'bloqueado' (faixa 'O som está desligado...') e clicar de novo resolve", async () => {
    const { ctx } = contextoFalso();
    ctx.liberar = false;
    const motor = criarMotorDeSom({ criarContexto: () => ctx });
    expect(await motor.desbloquear()).toBe(false);
    expect(motor.getEstado().situacao).toBe("bloqueado");

    ctx.liberar = true; // a pessoa clicou na faixa
    expect(await motor.desbloquear()).toBe(true);
    expect(motor.getEstado().situacao).toBe("ligado");
  });

  it("o navegador suspende o áudio depois: vira 'bloqueado' e tenta voltar sozinho", async () => {
    const { ctx, motor } = await motorLigado();
    ctx.liberar = false;
    ctx.mudar("suspended");
    expect(motor.getEstado().situacao).toBe("bloqueado");
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    ctx.mudar("running");
    expect(motor.getEstado().situacao).toBe("ligado");
  });

  it("tocar com o áudio bloqueado marca 'bloqueado' em vez de lançar erro", async () => {
    const { ctx, notas, motor } = await motorLigado("running");
    ctx.liberar = false;
    ctx.state = "suspended";
    expect(await motor.tocarConferencia()).toBe(false);
    expect(motor.getEstado().situacao).toBe("bloqueado");
    expect(notas).toHaveLength(0);
  });

  it("navegador sem Web Audio: 'indisponivel'", async () => {
    const motor = criarMotorDeSom({ criarContexto: () => null });
    expect(await motor.desbloquear()).toBe(false);
    expect(motor.getEstado().situacao).toBe("indisponivel");
  });

  it("os ouvintes da tela são avisados quando a situação muda", async () => {
    const { ctx } = contextoFalso();
    const motor = criarMotorDeSom({ criarContexto: () => ctx });
    const ouvinte = vi.fn();
    motor.subscribe(ouvinte);
    await motor.desbloquear();
    expect(ouvinte).toHaveBeenCalledTimes(1);
  });
});

describe("agenda de repetição", () => {
  it("pedido novo toca na hora e REPETE a cada 20 s enquanto não for visto", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada(["p1"]));
    await passar(0);
    expect(sons(notas).pedidos).toBe(1);
    await passar(REPETICAO_MS - 1);
    expect(sons(notas).pedidos).toBe(1);
    await passar(1);
    expect(sons(notas).pedidos).toBe(2);
    await passar(REPETICAO_MS * 2);
    expect(sons(notas).pedidos).toBe(4);
    // chamar atualizar() a cada segundo (como o hook faz) não toca a mais
    for (let i = 0; i < 20; i++) {
      motor.atualizar(entrada(["p1"]));
      await passar(1_000);
    }
    expect(sons(notas).pedidos).toBe(5);
  });

  it("quando o pedido é visto (sai do conjunto), a repetição para", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada(["p1"]));
    await passar(5_000);
    motor.atualizar(entrada([]));
    await passar(120_000);
    expect(sons(notas).pedidos).toBe(1);
  });

  it("pedido que chega com outro já tocando: toca na hora e a contagem dos 20 s recomeça", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada(["p1"]));
    await passar(15_000);
    motor.atualizar(entrada(["p1", "p2"]));
    await passar(0);
    expect(sons(notas).pedidos).toBe(2);
    await passar(19_999);
    expect(sons(notas).pedidos).toBe(2); // o tique antigo (20 s) foi substituído
    await passar(1);
    expect(sons(notas).pedidos).toBe(3);
  });

  it("pedido atrasado (entra no conjunto de alerta) toca de novo e repete", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada([])); // nada novo
    await passar(1_000);
    motor.atualizar(entrada(["atrasado"]));
    await passar(0);
    expect(sons(notas).pedidos).toBe(1);
    await passar(REPETICAO_MS);
    expect(sons(notas).pedidos).toBe(2);
  });

  it("chamado toca UMA vez (tom próprio), sem repetir, e toca de novo se for outro chamado", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada([], ["c1"]));
    await passar(0);
    expect(sons(notas)).toEqual({ pedidos: 0, chamados: 1 });
    await passar(120_000);
    motor.atualizar(entrada([], ["c1"]));
    expect(sons(notas).chamados).toBe(1);
    motor.atualizar(entrada([], ["c1", "c2"]));
    await passar(0);
    expect(sons(notas).chamados).toBe(2);
  });

  it("pedido que sai e volta a entrar conta como novo", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada(["p1"]));
    motor.atualizar(entrada([]));
    motor.atualizar(entrada(["p1"]));
    await passar(0);
    expect(sons(notas).pedidos).toBe(2);
  });

  it("parar() cancela a repetição", async () => {
    const { motor, notas } = await motorLigado();
    motor.atualizar(entrada(["p1"]));
    await passar(0);
    motor.parar();
    await passar(120_000);
    expect(sons(notas).pedidos).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("silenciar por 5 ou 15 minutos, com volta automática", () => {
  it("silencia: nada toca, nem a repetição; ao fim dos 5 min volta sozinho e toca o que ficou", async () => {
    const { motor, notas } = await motorLigado();
    motor.silenciar(5);
    expect(motor.getEstado().silenciado).toBe(true);
    motor.atualizar(entrada(["p1"], ["c1"]));
    await passar(4 * 60_000);
    expect(sons(notas)).toEqual({ pedidos: 0, chamados: 0 });

    await passar(60_000);
    expect(motor.getEstado().silenciado).toBe(false);
    expect(sons(notas)).toEqual({ pedidos: 1, chamados: 1 }); // o que chegou calado toca ao voltar
    await passar(REPETICAO_MS);
    expect(sons(notas).pedidos).toBe(2); // e a repetição segue
  });

  it("15 minutos", async () => {
    const { motor, notas } = await motorLigado();
    motor.silenciar(15);
    motor.atualizar(entrada(["p1"]));
    await passar(14 * 60_000 + 59_000);
    expect(motor.getEstado().silenciado).toBe(true);
    expect(sons(notas).pedidos).toBe(0);
    await passar(1_000);
    expect(motor.getEstado().silenciado).toBe(false);
    expect(sons(notas).pedidos).toBe(1);
  });

  it("o estado informa até quando; voltarAoSom antes do fim reativa na hora", async () => {
    const { motor, notas } = await motorLigado();
    const agora = Date.now();
    motor.silenciar(5);
    expect(motor.getEstado().silenciadoAteMs).toBe(agora + 5 * 60_000);
    motor.atualizar(entrada(["p1"]));
    await passar(10_000);
    motor.voltarAoSom();
    expect(motor.getEstado()).toMatchObject({ silenciado: false, silenciadoAteMs: null });
    expect(sons(notas).pedidos).toBe(1);
  });

  it("a conferência do som (Ouviu o som?) toca mesmo em silêncio", async () => {
    const { motor, notas } = await motorLigado();
    motor.silenciar(5);
    await motor.tocarConferencia();
    expect(sons(notas).pedidos).toBe(1);
  });

  it("se o temporizador for estrangulado, o fim do silêncio vale pelo relógio monotônico", async () => {
    const { motor, notas } = await motorLigado();
    motor.silenciar(5);
    // o relógio passa 6 min de uma vez (a aba dormiu); o temporizador ainda não rodou
    vi.setSystemTime(Date.now() + 6 * 60_000);
    motor.atualizar(entrada(["p1"]));
    expect(motor.getEstado().silenciado).toBe(false);
    expect(sons(notas).pedidos).toBe(1);
  });
});
