"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { CLIENT_ROOT_ID } from "./ids";

/**
 * Folha que sobe da base (detalhes da bebida e, no próximo checkpoint, "Chamar atendente").
 * Até 85% da altura, 220 ms, role="dialog" e aria-modal.
 *
 * Por que não o <dialog> nativo: ele resolve foco, Esc e fundo inerte sozinho, mas o comportamento
 * dele no iOS Safari (rolagem do fundo, animação na camada superior) não pôde ser conferido aqui, e
 * a folha tem que funcionar no iPhone. A versão manual faz o mesmo com poucas linhas e é previsível.
 *
 * Como fecha: "Fechar" (texto), toque no fundo, Esc e o botão voltar do navegador. Ao abrir, a folha
 * ganha UMA entrada no histórico (mesmo endereço); o voltar do navegador a desfaz e fecha a folha em
 * vez de sair da página. Fechar por qualquer outro caminho volta essa entrada com history.back(), e
 * o histórico fica como estava.
 *
 * Foco: vai para dentro ao abrir, fica preso (Tab circula), e volta ao botão que abriu. O resto da
 * página fica `inert` (nem foco, nem leitor de tela) enquanto a folha está aberta.
 *
 * A folha não depende de JavaScript para o fluxo principal: adicionar e conferir funcionam sem ela.
 */

const CLOSE_MS = 220;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

type SheetProps = {
  open: boolean;
  /** Chamado quando a folha termina de pedir para fechar (a página decide o que "fechado" significa). */
  onClose: () => void;
  /** Nome acessível da folha (leitores de tela). */
  label: string;
  /** O conteúdo. Para fechar por dentro (botão "Fechar", ações que terminam a folha) use `useSheetClose()`. */
  children: ReactNode;
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const SheetCloseContext = createContext<() => void>(() => {});

/** Pede para fechar a folha em que este componente está (volta a entrada do histórico, se houver). */
export function useSheetClose(): () => void {
  return useContext(SheetCloseContext);
}

export function Sheet({ open, onClose, label, children }: SheetProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const pushedRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  // `present`: a folha está na tela (inclui os 220 ms da saída). `closing` é derivado.
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true); // ajuste de estado na renderização (padrão do React)
  const closing = present && !open;

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Fecha de verdade (depois da animação de saída).
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setPresent(false), prefersReducedMotion() ? 0 : CLOSE_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  // Pede para fechar: se a folha criou uma entrada no histórico, volta ela (o popstate fecha).
  const requestClose = useCallback(() => {
    if (pushedRef.current) {
      history.back();
    } else {
      onCloseRef.current();
    }
  }, []);

  // Histórico: uma entrada ao abrir; o voltar do navegador fecha a folha.
  useEffect(() => {
    if (!open) return;
    try {
      history.pushState({ vqrSheet: true }, "");
      pushedRef.current = true;
    } catch {
      pushedRef.current = false;
    }
    const onPopState = () => {
      if (!pushedRef.current) return;
      pushedRef.current = false;
      onCloseRef.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      // Fechada por fora (a página trocou `open`) sem passar por requestClose: devolve a entrada.
      if (pushedRef.current) {
        pushedRef.current = false;
        try {
          history.back();
        } catch {
          // sem histórico para voltar: tudo bem
        }
      }
    };
  }, [open]);

  // Fundo inerte, rolagem travada, foco para dentro e de volta.
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const root = document.getElementById(CLIENT_ROOT_ID);
    root?.setAttribute("inert", "");
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const dialog = dialogRef.current;
    const first = dialog?.querySelector<HTMLElement>("[data-sheet-initial-focus]") ?? dialog;
    first?.focus({ preventScroll: true });

    return () => {
      root?.removeAttribute("inert");
      document.body.style.overflow = previousOverflow;
      const back = returnFocusRef.current;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [open]);

  // Teclado: Esc fecha; Tab circula dentro da folha.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, requestClose]);

  if (!present || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      {/* Fundo: toque fora fecha. Decorativo para leitores de tela (o "Fechar" é o caminho deles). */}
      <div
        aria-hidden="true"
        onClick={requestClose}
        className={cn(
          "absolute inset-0 bg-black/60",
          closing ? "animate-fade-out" : "animate-fade-in",
        )}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[85dvh] w-full max-w-client flex-col overflow-hidden rounded-t-card border-2 border-b-0 border-line bg-surface text-fg outline-none",
          closing ? "animate-sheet-down" : "animate-sheet-up",
        )}
      >
        <SheetCloseContext.Provider value={requestClose}>{children}</SheetCloseContext.Provider>
      </div>
    </div>,
    document.body,
  );
}
