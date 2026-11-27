import { handlePostChamado } from "@/lib/pedidos/handlers";
import { getPedidosService } from "@/lib/pedidos/servidor";

/** POST /api/chamados: "Chamar atendente" ou "Quero a conta" (create_service_call). */
export async function POST(request: Request) {
  return handlePostChamado(request, { getService: getPedidosService });
}
