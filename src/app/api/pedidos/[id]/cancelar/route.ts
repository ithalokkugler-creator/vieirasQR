import { handleCancelarPedido } from "@/lib/pedidos/handlers";

/** POST /api/pedidos/[id]/cancelar: desativado para o cliente (retorna 410 Gone). */
export async function POST(request: Request) {
  return handleCancelarPedido(request);
}
