"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ListIcon } from "@/components/ui/icons";
import { formatBRL } from "@/lib/format";
import type { Catalog } from "@/lib/pedidos/catalogo";
import { getClientId } from "@/lib/pedidos/client-id";
import { Sheet, useSheetClose } from "./sheet";

const FolhaComanda = dynamic(() => import("./folha-comanda"), {
  ssr: false,
  loading: () => <FolhaComandaCarregando />,
});

function FolhaComandaCarregando() {
  const requestClose = useSheetClose();
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 className="text-item text-fg">Minha comanda</h2>
        <Button variant="secondary" data-sheet-initial-focus onClick={requestClose}>
          Fechar
        </Button>
      </div>
      <div className="px-4 py-6">
        <p role="status" className="text-body text-muted">
          Carregando comanda...
        </p>
      </div>
    </>
  );
}

type ComandaClienteProps = {
  token: string;
  catalog: Catalog;
};

/**
 * Botão leve "Minha comanda" no topo do cardápio. Faz uma única leitura de GET /api/comanda no
 * mount (sem polling) para exibir o subtotal da ficha quando houver itens, e carrega o corpo da
 * folha sob demanda ao abrir (ou com `?comanda=1`).
 */
export function ComandaCliente({ token, catalog }: ComandaClienteProps) {
  const [open, setOpen] = useState(false);
  const [openSession, setOpenSession] = useState(0);
  const [myTabTotalCents, setMyTabTotalCents] = useState<number | null>(null);

  const openSheet = useCallback(() => {
    setOpenSession((n) => n + 1);
    setOpen(true);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("comanda") === "1") {
      params.delete("comanda");
      const query = params.toString();
      const nextUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", nextUrl);
      queueMicrotask(openSheet);
    }

    const controller = new AbortController();
    const clientId = getClientId();
    fetch(
      `/api/comanda?token=${encodeURIComponent(token)}&client_id=${encodeURIComponent(clientId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (controller.signal.aborted || typeof json !== "object" || json === null) return;
        const myTab = (json as { my_tab?: unknown }).my_tab;
        if (
          typeof myTab === "object" &&
          myTab !== null &&
          typeof (myTab as { total_cents?: unknown }).total_cents === "number" &&
          Number.isInteger((myTab as { total_cents: number }).total_cents)
        ) {
          setMyTabTotalCents((myTab as { total_cents: number }).total_cents);
        } else {
          setMyTabTotalCents(null);
        }
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [token, openSheet]);

  return (
    <>
      <Button
        variant="secondary"
        fullWidth
        onClick={openSheet}
        data-testid="botao-minha-comanda"
        className="h-full min-h-btn min-w-0 flex-wrap px-3 py-2 text-center leading-snug"
      >
        <ListIcon className="shrink-0" />
        <span>
          Minha comanda
          {myTabTotalCents !== null && myTabTotalCents > 0
            ? ` · ${formatBRL(myTabTotalCents)}`
            : ""}
        </span>
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} label="Minha comanda">
        {openSession > 0 && (
          <FolhaComanda
            key={openSession}
            token={token}
            catalog={catalog}
            onMyTabTotalChange={setMyTabTotalCents}
          />
        )}
      </Sheet>
    </>
  );
}
