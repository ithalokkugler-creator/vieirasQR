import "server-only";

import { connection } from "next/server";
import type { OrderStatusResult } from "./contratos";
import { orderIdSchema } from "./entrada";
import { getPedidosService } from "./servidor";

/**
 * Estado de um pedido, ao vivo (nunca em cache), para a página de acompanhamento.
 * id que não é uuid: "não encontrado" sem consultar o banco. Erro de banco LANÇA (já registrado).
 */
export async function getOrderLive(publicId: string): Promise<OrderStatusResult> {
  if (!orderIdSchema.safeParse(publicId).success) return { ok: false, code: "nao_encontrado" };
  await connection();
  return getPedidosService().getOrderStatus(publicId);
}
