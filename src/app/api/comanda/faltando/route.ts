import { handlePostComandaFaltando } from "@/lib/pedidos/handlers";
import { getPedidosService } from "@/lib/pedidos/servidor";

/** POST /api/comanda/faltando: avisa o balcão sobre bebidas faltantes ou erradas (report_missing_items). */
export async function POST(request: Request) {
  return handlePostComandaFaltando(request, { getService: getPedidosService });
}
