"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { BellIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { browserCallsStore } from "@/lib/pedidos/chamados-locais";
import { getClientId } from "@/lib/pedidos/client-id";
import type { ServiceCallKind } from "@/lib/pedidos/contratos";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { Sheet, useSheetClose } from "./sheet";

type ChamarAtendenteProps = {
  token: string;
  /** "botao": botão de largura total (cardápio). "link": texto discreto (acompanhamento, telas de erro). */
  variant?: "botao" | "link";
  /** Grade de 2 botões no topo do cardápio: preenche a célula (`h-full`) sem deslocar o botão irmão. */
  compact?: boolean;
  className?: string;
};

const OPTIONS: { kind: ServiceCallKind; title: string; hint: string }[] = [
  { kind: "waiter", title: "PRECISO DE AJUDA", hint: "Um atendente vem até a mesa" },
  { kind: "bill", title: "QUERO A CONTA", hint: "Levamos a conta até a mesa" },
];

/**
 * Quais tipos de chamado este aparelho fez há pouco (C5). Atualiza sozinho em todos os botões "Chamar
 * atendente" da página quando um é feito, e quando a validade de 10 min vence.
 */
function useOpenKinds(token: string) {
  const snapshot = useSyncExternalStore(
    browserCallsStore.subscribe,
    () => browserCallsStore.snapshot(token),
    () => "",
  );

  useEffect(() => {
    const wait = browserCallsStore.msUntilChange(token);
    if (wait === null) return;
    const timer = setTimeout(() => browserCallsStore.touch(), wait + 50);
    return () => clearTimeout(timer);
  }, [token, snapshot]);

  return { waiter: snapshot.includes("waiter"), bill: snapshot.includes("bill") };
}

/**
 * C5: "Chamar atendente". O botão abre a folha com as duas opções ("Preciso de ajuda" e "Quero a
 * conta"); depois do toque a folha fecha e a confirmação ("Pronto! Um atendente já vem até a Mesa 12.")
 * fica sob o botão. Enquanto o chamado daquele tipo estiver aberto (10 min neste aparelho, e sempre que
 * o servidor responder `already_open`), a opção mostra "Atendente a caminho".
 */
export function ChamarAtendente({
  token,
  variant = "botao",
  compact = false,
  className,
}: ChamarAtendenteProps) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  if (compact) {
    return (
      <>
        <Button
          variant="secondary"
          fullWidth
          onClick={() => setOpen(true)}
          className={cn(
            "h-full min-h-btn min-w-0 flex-wrap px-3 py-2 text-center leading-snug",
            className,
          )}
        >
          <BellIcon className="shrink-0" />
          <span>Chamar atendente</span>
        </Button>

        {confirmation && (
          <div role="status" className="col-span-1 text-center @[15rem]:col-span-2">
            <p className="text-body font-bold text-fg" data-testid="chamado-confirmacao">
              {confirmation}
            </p>
          </div>
        )}

        <Sheet open={open} onClose={() => setOpen(false)} label="Chamar atendente">
          <OpcoesDoChamado token={token} onDone={setConfirmation} />
        </Sheet>
      </>
    );
  }

  return (
    <div className={cn("space-y-2", className)}>
      {variant === "botao" ? (
        <Button variant="secondary" fullWidth onClick={() => setOpen(true)}>
          <BellIcon />
          Chamar atendente
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-btn w-full items-center justify-center gap-2 rounded-control px-3 text-body font-bold text-fg underline"
        >
          Chamar atendente
        </button>
      )}

      <div role="status" className="text-center">
        {confirmation && (
          <p className="text-body font-bold text-fg" data-testid="chamado-confirmacao">
            {confirmation}
          </p>
        )}
      </div>

      <Sheet open={open} onClose={() => setOpen(false)} label="Chamar atendente">
        <OpcoesDoChamado token={token} onDone={setConfirmation} />
      </Sheet>
    </div>
  );
}

type CallState =
  | { phase: "idle" }
  | { phase: "sending"; kind: ServiceCallKind }
  | { phase: "error"; message: string };

function OpcoesDoChamado({ token, onDone }: { token: string; onDone: (message: string) => void }) {
  const requestClose = useSheetClose();
  const openKinds = useOpenKinds(token);
  const [state, setState] = useState<CallState>({ phase: "idle" });

  const call = async (kind: ServiceCallKind) => {
    if (state.phase === "sending" || openKinds[kind]) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setState({ phase: "error", message: MESSAGES.semInternet });
      return;
    }
    setState({ phase: "sending", kind });
    try {
      const response = await fetch("/api/chamados", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, client_id: getClientId(), kind }),
        cache: "no-store",
      });
      const data: unknown = await response.json().catch(() => null);
      const message =
        typeof data === "object" &&
        data !== null &&
        typeof (data as { message?: unknown }).message === "string"
          ? (data as { message: string }).message
          : null;
      if (response.ok && message) {
        browserCallsStore.remember(token, kind);
        onDone(message);
        setState({ phase: "idle" });
        requestClose();
      } else {
        setState({ phase: "error", message: message ?? MESSAGES.falhaAoEnviar });
      }
    } catch {
      setState({ phase: "error", message: MESSAGES.semInternet });
    }
  };

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-1">
        <h2 className="text-item text-fg">Como podemos ajudar?</h2>
        <Button variant="secondary" data-sheet-initial-focus onClick={requestClose}>
          Fechar
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pt-4">
        {OPTIONS.map(({ kind, title, hint }) => {
          const alreadyOpen = openKinds[kind];
          const sending = state.phase === "sending" && state.kind === kind;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => void call(kind)}
              aria-disabled={alreadyOpen || state.phase === "sending" || undefined}
              data-chamado={kind}
              className={
                alreadyOpen
                  ? "inline-flex min-h-btn-lg w-full cursor-default flex-col items-center justify-center rounded-control border-2 border-primary bg-primary-soft px-6 py-3 font-bold text-on-primary-soft select-none"
                  : buttonClasses({
                      variant: "primary",
                      size: "lg",
                      fullWidth: true,
                      className: "h-auto flex-col gap-0 py-3",
                    })
              }
            >
              <span className="text-item">
                {alreadyOpen ? "Atendente a caminho" : sending ? "Chamando..." : title}
              </span>
              <span className="text-desc font-normal">
                {alreadyOpen ? "Já avisamos a equipe" : hint}
              </span>
            </button>
          );
        })}

        {state.phase === "error" && (
          <p role="alert" className="text-body font-bold text-danger">
            {state.message}
          </p>
        )}
      </div>

      <div className="shrink-0 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={requestClose}
          className="flex min-h-btn w-full items-center justify-center rounded-control text-body font-bold text-fg underline"
        >
          Cancelar
        </button>
      </div>
    </>
  );
}
