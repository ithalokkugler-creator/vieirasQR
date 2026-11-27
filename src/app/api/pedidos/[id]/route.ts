import { handleGetPedido } from "@/lib/pedidos/handlers";
import { getPedidosService } from "@/lib/pedidos/servidor";

/** GET /api/pedidos/[id]: estado do pedido (get_order_status), pelo id público. */
export async function GET(request: Request, ctx: RouteContext<"/api/pedidos/[id]">) {
  const { id } = await ctx.params;
  return handleGetPedido(request, id, { getService: getPedidosService });
}
