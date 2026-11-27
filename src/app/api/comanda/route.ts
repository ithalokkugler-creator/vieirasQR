import { handleGetComanda } from "@/lib/pedidos/handlers";
import { getPedidosService } from "@/lib/pedidos/servidor";

/** GET /api/comanda: comanda aberta da mesa, fichas e pedidos sanitizados (get_table_client_history). */
export async function GET(request: Request) {
  return handleGetComanda(request, { getService: getPedidosService });
}
