import type { ReactNode } from "react";
import { Suspense } from "react";
import { PanelHeader, PanelHeaderSkeleton } from "@/components/painel/panel-header";

// A barra do topo lê a sessão (cookies), então fica atrás de um Suspense: o resto da página
// não espera por ela, e nada com sessão entra no cache compartilhado.
export default function DonoLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <Suspense fallback={<PanelHeaderSkeleton />}>
        <PanelHeader />
      </Suspense>
      <div className="flex-1">{children}</div>
    </div>
  );
}
