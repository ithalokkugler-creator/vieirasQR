import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import type { MenuResult, TableLookupResult } from "./contratos";
import { getPedidosService } from "./servidor";
import { menuTag } from "./tags";
import { isValidTokenFormat } from "./token";

/**
 * Leitura do cardápio para o cliente. Duas consultas com prazos de validade diferentes
 * (veja a migração 20261117130300):
 *
 *   getTableByToken  AO VIVO: de que mesa é o token e se o restaurante aceita pedidos AGORA.
 *   getMenu          EM CACHE: nome, aviso, taxa, categorias e bebidas.
 */

const NOT_RECOGNIZED: TableLookupResult = {
  ok: false,
  code: "mesa_invalida",
  reason: "nao_encontrada",
};

/**
 * Mesa e estado de aceitação, sempre ao vivo, uma consulta por visita.
 *
 * - Token fora do formato (12 caracteres do alfabeto do qr_token): responde "não reconhecido" SEM
 *   consultar o banco.
 * - `await connection()` antes de qualquer consulta: com Cache Components, tudo que lê o relógio ou
 *   dado de requisição precisa esperar a requisição de verdade, senão o Next tenta fazer isso
 *   durante o prerender (veja src/lib/auth/session.ts). Aqui o estado depende da hora (horário de
 *   funcionamento, fim da pausa, batimento do painel), então tem que ser de requisição mesmo.
 * - Erro de banco ou resposta fora do contrato LANÇA (PedidosInternalError, já registrado no log):
 *   quem chama decide o que mostrar.
 */
export async function getTableByToken(token: string): Promise<TableLookupResult> {
  if (!isValidTokenFormat(token)) return NOT_RECOGNIZED;
  await connection();
  return getPedidosService().getTableByToken(token);
}

/**
 * Cardápio de um restaurante, com cache compartilhado ('use cache').
 *
 * COMO O CACHE FUNCIONA
 *   - A chave do cache é o restaurantId (o argumento). Cada restaurante tem a sua entrada.
 *   - cacheTag(menuTag(id)): a etiqueta "menu:<id>". A ETAPA 4 (edição do cardápio pela equipe)
 *     chama `updateTag(menuTag(id))` nas Server Actions que salvam bebida, categoria, aviso ou
 *     taxa. Assim o próximo cliente já vê a mudança, sem esperar o prazo abaixo.
 *   - cacheLife: rede de segurança. Até a etapa 4 não há quem edite, e depois dela, uma ação que
 *     esquecesse o updateTag (ou uma edição direta no banco) apareceria sozinha em até 1 minuto
 *     (revalidate: serve a cópia e refaz em segundo plano) e, no pior caso, em 10 minutos
 *     (expire: a próxima visita espera a cópia nova). "stale" é só o tempo que o roteador do
 *     navegador pode reaproveitar sem perguntar ao servidor.
 *   - O que NÃO entra aqui: nada que dependa da hora ou da requisição. O estado "aceita pedidos
 *     agora" vem de getTableByToken, ao vivo. Esgotado (is_available) VAI no cache e por isso
 *     depende do updateTag: é o caso mais sensível, e o place_order confere de novo no envio de
 *     qualquer jeito (recusa com "acabou de esgotar").
 *
 * RESTRIÇÕES DO 'use cache' (docs do Next 16, "use cache > Constraints"): a função cacheada não pode
 * ler cookies(), headers() nem searchParams (nem chamar helper que leia). Esta não lê: recebe só o
 * id e usa o cliente admin, que não toca em cookie nem cabeçalho (criado sem sessão, só com a
 * chave secret do ambiente). Argumento e retorno são objetos simples (serializáveis).
 * O cliente admin dentro do cache é aceitável: a chave nunca sai do servidor, o retorno é só o
 * cardápio público (a função get_menu devolve apenas o que o cliente pode ver), e a chave de
 * cache é o restaurantId.
 *
 * Erro (banco fora do ar, resposta fora do contrato) LANÇA: o Next não guarda resultado de função
 * que lançou, então uma falha momentânea não fica presa no cache.
 */
async function fetchPreviaEpoch(controleUrl: string): Promise<string> {
  try {
    const res = await fetch(`${controleUrl.replace(/\/$/, "")}/health`, { cache: "no-store" });
    if (!res.ok) return "0";
    const json = (await res.json()) as { epoch?: unknown };
    return typeof json.epoch === "number" ? String(json.epoch) : "0";
  } catch {
    return "0";
  }
}

async function getMenuCached(restaurantId: string, previaEpoch: string): Promise<MenuResult> {
  "use cache";
  void previaEpoch;
  cacheTag(menuTag(restaurantId));
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });

  return getPedidosService().getMenu(restaurantId);
}

export async function getMenu(restaurantId: string): Promise<MenuResult> {
  const controleUrl = process.env.PREVIA_CONTROLE_URL?.trim();
  const epoch = controleUrl ? await fetchPreviaEpoch(controleUrl) : "prod";
  return getMenuCached(restaurantId, epoch);
}
