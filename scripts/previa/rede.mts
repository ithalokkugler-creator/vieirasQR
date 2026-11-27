import os from "node:os";

/**
 * Rede local (opção `--rede` da prévia): acha o endereço do computador na rede de casa, para o
 * celular abrir o cardápio pelo Wi-Fi.
 */

const VIRTUAL = /vethernet|wsl|virtual|vmware|hyper-v|docker|vbox|loopback|bluetooth|tap|tun|vpn/i;

function privado(ip: string): boolean {
  if (ip.startsWith("192.168.") || ip.startsWith("10.")) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}

/**
 * Endereço IPv4 da rede local: o de `PREVIA_IP_REDE`, se definido; senão o de um adaptador real
 * (Wi-Fi ou cabo, evita os virtuais do Docker/WSL) em faixa privada; senão qualquer um privado.
 */
export function descobrirIpRede(): string | null {
  const forcado = process.env.PREVIA_IP_REDE?.trim();
  if (forcado) return forcado;
  const candidatos: { nome: string; ip: string }[] = [];
  for (const [nome, enderecos] of Object.entries(os.networkInterfaces())) {
    for (const e of enderecos ?? []) {
      if (e.family === "IPv4" && !e.internal && privado(e.address)) {
        candidatos.push({ nome, ip: e.address });
      }
    }
  }
  return (candidatos.find((c) => !VIRTUAL.test(c.nome)) ?? candidatos[0])?.ip ?? null;
}

/** Todos os endereços deste computador (para reconhecer "é o próprio computador"). */
export function enderecosDesteComputador(): Set<string> {
  const todos = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
  for (const enderecos of Object.values(os.networkInterfaces())) {
    for (const e of enderecos ?? []) {
      todos.add(e.address);
      if (e.family === "IPv4") todos.add(`::ffff:${e.address}`);
    }
  }
  return todos;
}
