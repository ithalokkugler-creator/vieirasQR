import "server-only";

import { buildCatalog, type Catalog } from "./catalogo";
import { getMenu, getTableByToken } from "./cardapio";
import type { MenuOk, TableLookupOk } from "./contratos";
import { orderingMessage } from "./mensagens";

/**
 * O que as páginas do cliente (cardápio e conferência) precisam do servidor, já resolvido:
 * a mesa (ao vivo), o cardápio (em cache) e a mensagem de "pedidos fechados", se for o caso.
 *
 * Deve ser chamado dentro de <Suspense> (lê a mesa ao vivo, com `await connection()`).
 */
export type ClientPageData =
  | {
      kind: "ok";
      token: string;
      table: TableLookupOk;
      menu: MenuOk;
      catalog: Catalog;
      /** Texto de "pedidos fechados" (C6), ou nulo se o restaurante aceita pedidos agora. */
      closedMessage: string | null;
    }
  /** Token que não existe, mesa desativada: "Não reconhecemos este código." */
  | { kind: "not_found" }
  /** O restaurante existe, mas o cardápio está vazio ou indisponível: "O cardápio está sendo atualizado." */
  | { kind: "empty"; table: TableLookupOk; closedMessage: string | null }
  /** Falha ao ler do banco (já registrada no log do servidor): mensagem amigável com "Tentar de novo". */
  | { kind: "error" };

export async function loadClientPage(token: string): Promise<ClientPageData> {
  let table;
  try {
    table = await getTableByToken(token);
  } catch {
    return { kind: "error" }; // o detalhe já foi para o log do servidor
  }
  if (!table.ok) return { kind: "not_found" };

  const closedMessage = table.ordering.accepting
    ? null
    : orderingMessage(table.ordering, new Date());

  let menu;
  try {
    menu = await getMenu(table.restaurant_id);
  } catch {
    return { kind: "error" };
  }
  if (!menu.ok || menu.categories.every((category) => category.products.length === 0)) {
    return { kind: "empty", table, closedMessage };
  }

  return {
    kind: "ok",
    token,
    table,
    menu,
    catalog: buildCatalog(menu, process.env.NEXT_PUBLIC_SUPABASE_URL),
    closedMessage,
  };
}
