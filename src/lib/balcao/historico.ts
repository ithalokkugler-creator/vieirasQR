import type { PanelHistoryEntry } from "./contratos";
import { parseInstante } from "./relogio";

/** Apresentação do histórico do dia (S3): ordem, busca por mesa e o texto do desfecho. */

/** Quando o pedido terminou (entrega ou cancelamento), em ms; criação se faltar. */
export function instanteDoDesfecho(entrada: PanelHistoryEntry): number {
  const texto = entrada.delivered_at ?? entrada.cancelled_at ?? entrada.created_at;
  const ms = parseInstante(texto);
  return Number.isNaN(ms) ? 0 : ms;
}

/** O mais recente primeiro (pelo instante da entrega ou do cancelamento). */
export function ordenarHistorico(historico: readonly PanelHistoryEntry[]): PanelHistoryEntry[] {
  return [...historico].sort((a, b) => instanteDoDesfecho(b) - instanteDoDesfecho(a));
}

/** Só os dígitos digitados: "Mesa 12" e " 12 " viram "12"; sem dígito, sem filtro. */
export function numeroDaBusca(texto: string): string {
  return texto.replace(/\D+/g, "");
}

export type FiltroHistorico = "todos" | "entregues" | "recusados";

/** Filtra histórico por status e prefixo do número da mesa. */
export function filtrarHistorico(
  historico: readonly PanelHistoryEntry[],
  { busca = "", status = "todos" }: { busca?: string; status?: FiltroHistorico } = {},
): PanelHistoryEntry[] {
  const numero = numeroDaBusca(busca);
  return historico.filter((h) => {
    if (status === "entregues" && h.status !== "delivered") return false;
    if (status === "recusados" && h.status !== "cancelled") return false;
    if (numero !== "" && !String(h.table_number).startsWith(numero)) return false;
    return true;
  });
}

/** Busca por mesa: "1" mostra as mesas 1, 10, 11, 12...; "12" só a 12. Vazio mostra tudo. */
export function filtrarPorMesa(
  historico: readonly PanelHistoryEntry[],
  busca: string,
): PanelHistoryEntry[] {
  return filtrarHistorico(historico, { busca, status: "todos" });
}

/** Duração em segundos da criação até a entrega; nulo quando não foi entregue ou faltam datas válidas. */
export function duracaoAteEntregaS(
  entrada: Pick<PanelHistoryEntry, "status" | "created_at" | "delivered_at">,
): number | null {
  if (entrada.status !== "delivered" || !entrada.delivered_at) return null;
  const inicio = parseInstante(entrada.created_at);
  const fim = parseInstante(entrada.delivered_at);
  if (Number.isNaN(inicio) || Number.isNaN(fim) || fim < inicio) return null;
  return Math.round((fim - inicio) / 1000);
}

export type Desfecho = { tom: "entregue" | "recusado"; palavra: string; detalhe: string | null };

/** "ENTREGUE", "RECUSADO · Bebida acabou" ou "CANCELADO PELO CLIENTE". */
export function descreverDesfecho(entrada: PanelHistoryEntry): Desfecho {
  if (entrada.status === "delivered") {
    return { tom: "entregue", palavra: "ENTREGUE", detalhe: null };
  }
  if (entrada.cancelled_by === "client") {
    return { tom: "recusado", palavra: "CANCELADO PELO CLIENTE", detalhe: entrada.cancel_reason };
  }
  return { tom: "recusado", palavra: "RECUSADO", detalhe: entrada.cancel_reason };
}
