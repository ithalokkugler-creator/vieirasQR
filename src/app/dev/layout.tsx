import type { ReactNode } from "react";
import { notFound } from "next/navigation";

// Ferramentas de desenvolvimento: em produção qualquer endereço /dev/... responde 404.
export default function DevLayout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === "production") notFound();
  return children;
}
