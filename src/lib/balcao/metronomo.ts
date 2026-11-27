import type { Agendador } from "./conexao";
import { agendadorPadrao } from "./conexao";

/**
 * Temporizadores periódicos num Web Worker (rebusca de 20 s, batimento de 30 s, verificação de
 * saúde do canal).
 *
 * Por quê: em aba de segundo plano o navegador estrangula `setInterval` da página. No Chrome, os
 * temporizadores de uma aba escondida passam a disparar no máximo 1 vez por segundo e, depois de uns
 * 5 minutos escondida, em lotes de 1 vez por minuto ("intensive wake up throttling"); em outros
 * navegadores e em modos de economia de energia pode ser pior. O tique vindo de um Worker dedicado
 * chega como mensagem (`postMessage`), que não passa por esse estrangulamento.
 *
 * Limite honesto: se o navegador CONGELAR a aba inteira (economia de memória/energia), nem o Worker
 * roda. Contra isso valem o Wake Lock (a tela acesa mantém a aba ativa), o painel ficar numa janela
 * própria e, para o cliente, a regra de 2 minutos sem batimento (o cardápio avisa "Chame um
 * atendente" em vez de aceitar pedido que ninguém vê).
 *
 * Sem Worker (ou se o navegador recusar o Blob por política de segurança), cai em `setInterval`.
 */
const SCRIPT = `
const timers = new Map();
onmessage = (e) => {
  const { tipo, id, ms } = e.data;
  if (tipo === "start") timers.set(id, setInterval(() => postMessage(id), ms));
  else if (tipo === "stop") { clearInterval(timers.get(id)); timers.delete(id); }
};`;

export function agendadorEmWorker(): Agendador {
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return agendadorPadrao;
  }
  type Registro = { ms: number; fn: () => void; cancelarReserva: (() => void) | null };
  let worker: Worker | null = null;
  let falhou = false;
  const registros = new Map<number, Registro>();
  let proximoId = 1;

  function obter(): Worker | null {
    if (worker) return worker;
    if (falhou) return null;
    try {
      // Sem revokeObjectURL: o Safari pode ainda estar lendo o script; é um Blob minúsculo, uma vez só.
      const url = URL.createObjectURL(new Blob([SCRIPT], { type: "application/javascript" }));
      const novo = new Worker(url);
      novo.onmessage = (e: MessageEvent<number>) => registros.get(e.data)?.fn();
      novo.onerror = () => {
        // O Worker morreu: quem estava registrado passa para setInterval comum, sem perder o tique.
        falhou = true;
        worker = null;
        for (const registro of registros.values()) {
          registro.cancelarReserva = agendadorPadrao.cada(registro.ms, registro.fn);
        }
      };
      worker = novo;
    } catch {
      falhou = true;
      worker = null;
    }
    return worker;
  }

  return {
    cada(ms, fn) {
      const w = obter();
      if (!w) return agendadorPadrao.cada(ms, fn);
      const id = proximoId++;
      registros.set(id, { ms, fn, cancelarReserva: null });
      w.postMessage({ tipo: "start", id, ms });
      return () => {
        registros.get(id)?.cancelarReserva?.();
        registros.delete(id);
        worker?.postMessage({ tipo: "stop", id });
      };
    },
  };
}
