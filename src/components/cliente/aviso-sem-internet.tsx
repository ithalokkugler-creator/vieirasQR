"use client";

import { Notice } from "@/components/ui/notice";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { useOnline } from "./use-online";

/** C6, "Celular sem internet": a faixa aparece quando o aparelho perde a conexão e some quando volta. O pedido montado fica guardado. */
export function AvisoSemInternet({ className }: { className?: string }) {
  const online = useOnline();
  if (online) return null;
  return (
    <Notice className={className} data-testid="sem-internet">
      {MESSAGES.semInternet}
    </Notice>
  );
}
