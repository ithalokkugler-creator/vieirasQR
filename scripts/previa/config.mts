import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Configuração da prévia local (sem Docker). Tudo aqui é FICTÍCIO e só vale na máquina da pessoa:
 * as chaves abaixo não abrem nada fora do servidor simulado de scripts/previa/.
 */

export const RAIZ = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
export const SUPABASE_DIR = path.join(RAIZ, "supabase");
export const SHIM_PATH = path.join(SUPABASE_DIR, "tests", "shim.sql");
export const MIGRATIONS_DIR = path.join(SUPABASE_DIR, "migrations");
export const SEED_PATH = path.join(SUPABASE_DIR, "seed.sql");

/** Onde ficam o banco e os arquivos da prévia. `PREVIA_DADOS` troca a pasta (os testes usam outra). */
export function pastaDeDados(): string {
  const custom = process.env.PREVIA_DADOS?.trim();
  return custom ? path.resolve(RAIZ, custom) : path.join(RAIZ, ".local", "previa");
}

/**
 * Chaves de mentira, só para a prévia local. A "secreta" não usa o prefixo das chaves reais do
 * Supabase para o GitHub não a confundir com um segredo de verdade.
 */
export const CHAVE_PUBLICAVEL = "sb_publishable_previa_local_nao_e_segredo_0001";
export const CHAVE_SECRETA = "chave_falsa_da_previa_local_nao_e_segredo_0002";

export const PORTA_SUPABASE_PADRAO = 54329;
export const PORTA_APP_PADRAO = 3000;
export const HOST = "127.0.0.1";

/** Prefixo do que só a prévia serve (página de controle). */
export const ROTA_CONTROLE = "/__previa";
