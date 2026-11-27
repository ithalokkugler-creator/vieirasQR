import type { Metadata } from "next";
import { TelaHistorico } from "@/components/balcao/tela-historico";

export const metadata: Metadata = { title: "Histórico" };

// Tela autenticada e em tempo real: sem casca estática possível (veja o layout de /balcao).
export const instant = false;

/** S3, Histórico do dia de operação. */
export default function HistoricoPage() {
  return <TelaHistorico />;
}
