import type { Metadata } from "next";
import { TelaPedidos } from "@/components/balcao/tela-pedidos";

export const metadata: Metadata = { title: "Pedidos" };

// Tela autenticada e em tempo real: sem casca estática possível (veja o layout de /balcao).
export const instant = false;

/** S1, Pedidos. Os dados, o som e a conexão vêm do provedor no layout de /balcao. */
export default function BalcaoPage() {
  return <TelaPedidos />;
}
