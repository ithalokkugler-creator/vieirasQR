import { handlePostPedido } from "@/lib/pedidos/handlers";
import { getPedidosService } from "@/lib/pedidos/servidor";

/** POST /api/pedidos: cria o pedido (place_order). Veja src/lib/pedidos/handlers.ts e o README. */
export async function POST(request: Request) {
  return handlePostPedido(request, { getService: getPedidosService });
}
