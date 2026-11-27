import { handlePostComandaApelido } from "@/lib/pedidos/handlers";
import { getPedidosService } from "@/lib/pedidos/servidor";

/** POST /api/comanda/apelido: define ou limpa o apelido da ficha do aparelho (set_client_tab_label). */
export async function POST(request: Request) {
  return handlePostComandaApelido(request, { getService: getPedidosService });
}
