import { afterEach, describe, expect, it, vi } from "vitest";
import { agendadorEmWorker } from "./metronomo";

afterEach(() => vi.unstubAllGlobals());

class WorkerFalso {
  static ultimo: WorkerFalso | null = null;
  static mensagens: unknown[] = [];
  onmessage: ((e: { data: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    WorkerFalso.ultimo = this;
  }
  postMessage(mensagem: unknown) {
    WorkerFalso.mensagens.push(mensagem);
  }
}

function instalarWorkerFalso() {
  WorkerFalso.ultimo = null;
  WorkerFalso.mensagens = [];
  vi.stubGlobal("Worker", WorkerFalso);
  vi.stubGlobal("Blob", class {});
  vi.stubGlobal("URL", { createObjectURL: () => "blob:falso" });
}

describe("agendadorEmWorker", () => {
  it("sem Worker no ambiente, cai em setInterval comum e funciona", () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("Worker", undefined);
      const agendador = agendadorEmWorker();
      const fn = vi.fn();
      const cancelar = agendador.cada(1_000, fn);
      vi.advanceTimersByTime(3_500);
      expect(fn).toHaveBeenCalledTimes(3);
      cancelar();
      vi.advanceTimersByTime(5_000);
      expect(fn).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("com Worker: manda start/stop e repassa o tique recebido por mensagem", () => {
    instalarWorkerFalso();
    const agendador = agendadorEmWorker();
    const fn = vi.fn();
    const cancelar = agendador.cada(30_000, fn);
    expect(WorkerFalso.mensagens).toEqual([{ tipo: "start", id: 1, ms: 30_000 }]);
    WorkerFalso.ultimo!.onmessage!({ data: 1 });
    WorkerFalso.ultimo!.onmessage!({ data: 99 }); // id desconhecido: ignorado
    expect(fn).toHaveBeenCalledTimes(1);
    cancelar();
    expect(WorkerFalso.mensagens.at(-1)).toEqual({ tipo: "stop", id: 1 });
    WorkerFalso.ultimo!.onmessage!({ data: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("Worker que morre: os temporizadores registrados passam para setInterval e continuam", () => {
    vi.useFakeTimers();
    try {
      instalarWorkerFalso();
      const agendador = agendadorEmWorker();
      const fn = vi.fn();
      const cancelar = agendador.cada(1_000, fn);
      WorkerFalso.ultimo!.onerror!();
      vi.advanceTimersByTime(2_500);
      expect(fn).toHaveBeenCalledTimes(2);
      cancelar();
      vi.advanceTimersByTime(5_000);
      expect(fn).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
