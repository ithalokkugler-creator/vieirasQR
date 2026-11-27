import type { Metadata } from "next";
import type { ReactNode } from "react";

// Área da equipe: nunca indexar. Cada parte monta a própria casca: /balcao (src/app/(painel)/balcao/
// layout.tsx, a barra do balcão com conexão, som e turno) e /dono (barra simples com a sessão).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function PainelLayout({ children }: { children: ReactNode }) {
  return children;
}
