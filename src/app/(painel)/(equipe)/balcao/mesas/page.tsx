import type { Metadata } from "next";
import { TelaMesas } from "@/components/balcao/tela-mesas";

export const metadata: Metadata = { title: "Mesas" };

// Tela autenticada e em tempo real: sem casca estática possível (veja o layout de /balcao).
export const instant = false;

/** S2, Mesas: o espaço da planta, a grade de mesas e a comanda. */
export default function MesasPage() {
  return <TelaMesas />;
}
