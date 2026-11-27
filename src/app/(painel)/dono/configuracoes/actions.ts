"use server";

import { updateTag } from "next/cache";
import { AccessDeniedError } from "@/lib/auth/access";
import { requireOwner } from "@/lib/auth/session";
import {
  entradaConfiguracoes,
  falhaDeEntrada,
  salvarConfiguracoes,
  type AcaoFalha,
} from "@/lib/donos/acoes";
import { MENSAGENS_DONOS } from "@/lib/donos/mensagens";
import { createDonosService, rpcDoDono } from "@/lib/donos/servico";
import { menuTag } from "@/lib/pedidos/tags";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Server Action das Configurações (D3, só dono). O papel é conferido aqui (`requireOwner`) e dentro da
 * função do banco (`update_restaurant_settings`). Quem salva usa o cliente do DONO (nunca a chave
 * secret). O banco avisa os balcões abertos sozinho (gatilho `settings_changed`); aqui só se expira o
 * cardápio em cache, porque o nome do bar aparece no cardápio do cliente.
 */
export async function salvarConfiguracoesAction(entrada: unknown) {
  let restauranteId: string;
  try {
    restauranteId = (await requireOwner("/dono/configuracoes")).restaurant.id;
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      return {
        ok: false,
        codigo: "somente_dono",
        mensagem: MENSAGENS_DONOS.somenteDono,
        rebuscar: false,
      } satisfies AcaoFalha;
    }
    throw error;
  }
  const analise = entradaConfiguracoes.safeParse(entrada);
  if (!analise.success) return falhaDeEntrada();

  const supabase = await createSupabaseServerClient();
  const resultado = await salvarConfiguracoes(
    createDonosService(rpcDoDono(supabase)),
    analise.data,
  );
  if (resultado.ok && resultado.mudou) updateTag(menuTag(restauranteId));
  return resultado;
}
