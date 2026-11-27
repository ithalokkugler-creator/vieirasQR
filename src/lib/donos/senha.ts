import { randomInt } from "node:crypto";

/**
 * Senha provisória das contas da equipe (etapa 5, D2). Gerada no SERVIDOR com o sorteio criptográfico do
 * Node (`crypto.randomInt`, sem viés), mostrada UMA vez ao dono e gravada só como hash pelo Auth.
 *
 * Formato: 16 caracteres em 4 grupos de 4, separados por hífen (`Xk7m-Pq4t-Nc9w-Rb2v`): fácil de ler em
 * voz alta e de digitar no celular. O alfabeto (56 símbolos, o mesmo do token do QR) deixa de fora o que se confunde: O/0, I/l/1.
 * 56^16 dá cerca de 93 bits de entropia, muito além do mínimo de 8 caracteres do Auth (config.toml).
 */

export const ALFABETO_DA_SENHA = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
export const GRUPOS_DA_SENHA = 4;
export const TAMANHO_DO_GRUPO = 4;

type Sorteio = (maximoExclusivo: number) => number;

export function gerarSenhaProvisoria(sortear: Sorteio = (n) => randomInt(n)): string {
  const grupos: string[] = [];
  for (let g = 0; g < GRUPOS_DA_SENHA; g++) {
    let grupo = "";
    for (let i = 0; i < TAMANHO_DO_GRUPO; i++) {
      grupo += ALFABETO_DA_SENHA[sortear(ALFABETO_DA_SENHA.length)];
    }
    grupos.push(grupo);
  }
  return grupos.join("-");
}

/** A senha tem o formato que gerarSenhaProvisoria produz? (usado nos testes e nas conferências.) */
export function temFormatoDeSenhaProvisoria(senha: string): boolean {
  const grupo = `[${ALFABETO_DA_SENHA}]{${TAMANHO_DO_GRUPO}}`;
  return new RegExp(`^${Array(GRUPOS_DA_SENHA).fill(grupo).join("-")}$`).test(senha);
}
