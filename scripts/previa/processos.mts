import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RAIZ } from "./config.mts";

/**
 * Controle dos processos da prévia, para nunca deixar um `next dev` pendurado.
 *
 * Um arquivo (`.local/previa.pid`, um por pasta do projeto, porque o Next só deixa um `next dev` por
 * pasta) guarda os números do processo da prévia e do app. Ao subir, e em `npm run previa:parar`,
 * confere se eles ainda existem (e se são mesmo da prévia, para nunca matar um número reaproveitado
 * por outro programa) e derruba a árvore inteira deles.
 */

export const ARQUIVO_PID = path.join(RAIZ, ".local", "previa.pid");

export type Registro = { orquestrador: number; app: number | null; iniciadoEm: string };

export function lerRegistro(): Registro | null {
  try {
    const r = JSON.parse(readFileSync(ARQUIVO_PID, "utf8")) as Registro;
    return typeof r.orquestrador === "number" ? r : null;
  } catch {
    return null;
  }
}

export function gravarRegistro(registro: Registro) {
  mkdirSync(path.dirname(ARQUIVO_PID), { recursive: true });
  writeFileSync(ARQUIVO_PID, JSON.stringify(registro));
}

export function apagarRegistro(somenteSe?: number) {
  if (somenteSe !== undefined && lerRegistro()?.orquestrador !== somenteSe) return;
  rmSync(ARQUIVO_PID, { force: true });
}

export function estaVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    return (erro as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Linha de comando de um processo ("" se não der para saber). */
export function linhaDeComando(pid: number): string {
  try {
    if (process.platform === "win32") {
      const r = spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}').CommandLine`,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 15_000 },
      );
      return (r.stdout ?? "").trim();
    }
    const r = spawnSync("ps", ["-p", String(Math.trunc(pid)), "-o", "command="], {
      encoding: "utf8",
    });
    return (r.stdout ?? "").trim();
  } catch {
    return "";
  }
}

/** Derruba o processo e tudo o que ele abriu. */
export function matarArvore(pid: number | undefined | null) {
  if (!pid || !Number.isInteger(pid)) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  for (const alvo of [-pid, pid]) {
    try {
      process.kill(alvo, "SIGTERM");
    } catch {
      // já não existe
    }
  }
}

const PARECE_DA_PREVIA = /previa|next/i;

/**
 * Derruba a prévia antiga desta pasta, se ficou aberta (janela fechada, terminal morto...).
 * Devolve o que fez, para a mensagem.
 */
export function encerrarPreviaAnterior(ignorar: number[] = []): {
  achou: boolean;
  pids: number[];
  duvida: number[];
} {
  const registro = lerRegistro();
  const resultado = { achou: false, pids: [] as number[], duvida: [] as number[] };
  if (!registro) return resultado;
  for (const pid of [registro.orquestrador, registro.app]) {
    if (!pid || ignorar.includes(pid) || !estaVivo(pid)) continue;
    const comando = linhaDeComando(pid);
    if (!comando) {
      resultado.duvida.push(pid);
      continue;
    }
    if (!PARECE_DA_PREVIA.test(comando)) continue; // o número foi reaproveitado por outro programa
    matarArvore(pid);
    resultado.achou = true;
    resultado.pids.push(pid);
  }
  if (resultado.duvida.length === 0) apagarRegistro();
  return resultado;
}

/** Abre o endereço no navegador padrão (sem esperar). */
export function abrirNavegador(url: string) {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } else {
      spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], {
        detached: true,
        stdio: "ignore",
      }).unref();
    }
  } catch {
    // sem navegador padrão: o endereço está no quadro
  }
}

export const existeArquivoPid = () => existsSync(ARQUIVO_PID);
