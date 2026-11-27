"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { cn } from "@/lib/cn";
import { formatBRL, formatPercent } from "@/lib/format";
import { formatClock } from "@/lib/pedidos/acompanhamento";
import type { Catalog } from "@/lib/pedidos/catalogo";
import { getClientId } from "@/lib/pedidos/client-id";
import {
  applyReorderToDraft,
  canReportOrderMissing,
  counterOrdersSummary,
  eligibleMissingItems,
  isOrderWithinTwoMinutes,
  parseComandaData,
  shouldShowViewToggle,
  type ComandaData,
  type ComandaOrder,
  type ComandaOrderItem,
} from "@/lib/pedidos/comanda";
import type { MissingItemReason } from "@/lib/pedidos/contratos";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { useSheetClose } from "./sheet";
import { useDraft } from "./use-draft";

type FolhaComandaProps = {
  token: string;
  catalog: Catalog;
  onMyTabTotalChange: (cents: number | null) => void;
};

const LABEL_MAX_LENGTH = 24;

function readErrorMessage(body: unknown, fallback: string): string {
  if (
    typeof body === "object" &&
    body !== null &&
    typeof (body as { message?: unknown }).message === "string" &&
    (body as { message: string }).message !== ""
  ) {
    return (body as { message: string }).message;
  }
  return fallback;
}

type FetchComandaResult = { ok: true; data: ComandaData } | { ok: false; message: string };

async function fetchComandaSnapshot(
  token: string,
  signal?: AbortSignal,
): Promise<FetchComandaResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, message: MESSAGES.semInternet };
  }
  try {
    const clientId = getClientId();
    const response = await fetch(
      `/api/comanda?token=${encodeURIComponent(token)}&client_id=${encodeURIComponent(clientId)}`,
      { cache: "no-store", signal },
    );
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, message: readErrorMessage(json, MESSAGES.falhaAoConsultar) };
    }
    const parsed = parseComandaData(json);
    if (!parsed) return { ok: false, message: MESSAGES.falhaAoConsultar };
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, message: MESSAGES.semInternet };
  }
}

/**
 * Corpo interativo da folha "Minha comanda" (carregado sob demanda via dynamic import).
 * Sem polling: consulta GET /api/comanda ao abrir, ao clicar "Atualizar" e após salvar apelido
 * ou enviar aviso de bebida faltando/errada.
 */
export default function FolhaComanda({ token, catalog, onMyTabTotalChange }: FolhaComandaProps) {
  const router = useRouter();
  const requestClose = useSheetClose();
  const { store } = useDraft(token);

  const [data, setData] = useState<ComandaData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<"mine" | "table">("mine");

  const [editingLabel, setEditingLabel] = useState(false);
  const [labelInput, setLabelInput] = useState("");
  const [savingLabel, setSavingLabel] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);

  const [reportingOrderId, setReportingOrderId] = useState<string | null>(null);
  const [selectedMissing, setSelectedMissing] = useState<Record<string, number>>({});
  const [missingReason, setMissingReason] = useState<MissingItemReason>("missing");
  const [submittingMissing, setSubmittingMissing] = useState(false);
  const [missingError, setMissingError] = useState<string | null>(null);
  const [missingFeedback, setMissingFeedback] = useState<string | null>(null);

  const [reorderFeedback, setReorderFeedback] = useState<{
    orderId: string;
    message: string;
  } | null>(null);

  const userToggledViewRef = useRef(false);
  const fetchGenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const applyComandaResult = useCallback(
    (result: FetchComandaResult) => {
      setLoading(false);
      if (!result.ok) {
        setLoadError(result.message);
        return;
      }
      const parsed = result.data;
      setData(parsed);
      setLoadError(null);
      onMyTabTotalChange(parsed.my_tab?.total_cents ?? null);
      if (parsed.my_tab === null) {
        setView("table");
      } else if (!userToggledViewRef.current) {
        setView("mine");
      }
    },
    [onMyTabTotalChange],
  );

  const loadComanda = useCallback(async () => {
    const gen = ++fetchGenRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    const result = await fetchComandaSnapshot(token, controller.signal);
    if (controller.signal.aborted || gen !== fetchGenRef.current) return;
    applyComandaResult(result);
  }, [token, applyComandaResult]);

  useEffect(() => {
    const gen = ++fetchGenRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    fetchComandaSnapshot(token, controller.signal).then((result) => {
      if (controller.signal.aborted || gen !== fetchGenRef.current) return;
      applyComandaResult(result);
    });
    return () => controller.abort();
  }, [token, applyComandaResult]);

  const saveLabel = async () => {
    if (savingLabel) return;
    const trimmed = labelInput.trim();
    if (Array.from(trimmed).length > LABEL_MAX_LENGTH) {
      setLabelError(MESSAGES.apelidoLongo);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setLabelError(MESSAGES.semInternet);
      return;
    }

    setSavingLabel(true);
    setLabelError(null);
    try {
      const response = await fetch("/api/comanda/apelido", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          client_id: getClientId(),
          label: trimmed === "" ? null : trimmed,
        }),
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setLabelError(readErrorMessage(json, MESSAGES.falhaAoEnviar));
        return;
      }
      setEditingLabel(false);
      await loadComanda();
    } catch {
      setLabelError(MESSAGES.semInternet);
    } finally {
      setSavingLabel(false);
    }
  };

  const openMissingPanel = (order: ComandaOrder) => {
    if (reportingOrderId === order.public_id) {
      setReportingOrderId(null);
      setMissingError(null);
      return;
    }
    setReportingOrderId(order.public_id);
    setSelectedMissing({});
    setMissingReason("missing");
    setMissingError(null);
    setMissingFeedback(null);
  };

  const toggleMissingItem = (item: ComandaOrderItem) => {
    setMissingError(null);
    setSelectedMissing((prev) => {
      if (item.id in prev) {
        const next = { ...prev };
        delete next[item.id];
        return next;
      }
      return { ...prev, [item.id]: 1 };
    });
  };

  const setMissingItemQty = (itemId: string, qty: number) => {
    setMissingError(null);
    setSelectedMissing((prev) => ({ ...prev, [itemId]: qty }));
  };

  const markWholeOrder = (eligible: ComandaOrderItem[]) => {
    setMissingError(null);
    const next: Record<string, number> = {};
    for (const item of eligible) {
      next[item.id] = Math.min(item.quantity, 20);
    }
    setSelectedMissing(next);
  };

  const submitMissingReport = async (order: ComandaOrder) => {
    if (submittingMissing) return;
    const eligible = eligibleMissingItems(order);
    const items = eligible
      .filter((item) => (selectedMissing[item.id] ?? 0) > 0)
      .map((item) => ({
        order_item_id: item.id,
        missing_quantity: selectedMissing[item.id],
      }));
    if (items.length === 0) return;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setMissingError(MESSAGES.semInternet);
      return;
    }

    setSubmittingMissing(true);
    setMissingError(null);
    try {
      const response = await fetch("/api/comanda/faltando", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          client_id: getClientId(),
          order_public_id: order.public_id,
          items,
          reason: missingReason,
        }),
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setMissingError(readErrorMessage(json, MESSAGES.falhaAoEnviar));
        return;
      }
      setMissingFeedback(readErrorMessage(json, MESSAGES.faltaEnviada));
      setReportingOrderId(null);
      setSelectedMissing({});
      await loadComanda();
    } catch {
      setMissingError(MESSAGES.semInternet);
    } finally {
      setSubmittingMissing(false);
    }
  };

  const handleReorder = (order: ComandaOrder) => {
    const plan = applyReorderToDraft(store.getSnapshot().draft, order.items, catalog);
    if (plan.availableMatches === 0) {
      setReorderFeedback({
        orderId: order.public_id,
        message: plan.skippedMaxDistinct
          ? MESSAGES.muitasBebidas
          : "Nenhuma bebida deste pedido está disponível no cardápio agora.",
      });
      return;
    }

    setReorderFeedback(null);
    store.update(() => plan.draft);

    const target = `/m/${token}/pedido`;
    const hasSheetHistory =
      typeof window !== "undefined" &&
      typeof window.history.state === "object" &&
      window.history.state !== null &&
      "vqrSheet" in window.history.state;

    if (!hasSheetHistory) {
      requestClose();
      router.push(target);
      return;
    }

    let navigated = false;
    const go = () => {
      if (navigated) return;
      navigated = true;
      window.removeEventListener("popstate", onPopState);
      clearTimeout(fallbackTimer);
      setTimeout(() => router.push(target), 0);
    };
    const onPopState = () => go();
    const fallbackTimer = setTimeout(go, 150);
    window.addEventListener("popstate", onPopState, { once: true });
    requestClose();
  };

  const activeView: "mine" | "table" = data?.my_tab ? view : "table";
  const showToggle = data ? shouldShowViewToggle(data) : false;
  const myClosedTab =
    data && data.my_tab === null ? data.tabs.find((t) => t.is_mine && t.closed_at !== null) : null;
  const visibleOrders = data
    ? activeView === "mine" && data.my_tab
      ? data.orders.filter((o) => o.tab_id === data.my_tab!.id)
      : data.orders
    : [];
  const counterSummary = data
    ? counterOrdersSummary(data.orders)
    : { hasCounterOrders: false, totalCents: 0 };
  const activeTotalCents = data?.session
    ? activeView === "mine" && data.my_tab
      ? data.my_tab.total_cents
      : data.session.total_cents
    : null;

  return (
    <>
      {/* Cabeçalho */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-item text-fg">
              {data ? `MESA ${data.table_number}` : "Minha comanda"}
            </h2>
            {data?.my_tab && (
              <Badge tone="neutral" data-testid="selo-minha-ficha">
                Ficha {data.my_tab.tab_number}
                {data.my_tab.label ? ` · ${data.my_tab.label}` : ""}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => void loadComanda()}
            disabled={loading}
            aria-busy={loading}
            className="px-3"
          >
            {loading && data ? "Atualizando..." : "Atualizar"}
          </Button>
          <Button
            variant="secondary"
            data-sheet-initial-focus
            onClick={requestClose}
            className="px-3"
          >
            Fechar
          </Button>
        </div>
      </div>

      {/* Corpo rolável */}
      <div className="@container min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
        {loading && !data && (
          <p role="status" className="text-body text-muted">
            Carregando comanda...
          </p>
        )}

        {loadError && (
          <Notice tone="danger" className="space-y-2">
            <p>{loadError}</p>
            <Button variant="secondary" onClick={() => void loadComanda()}>
              Tentar de novo
            </Button>
          </Notice>
        )}

        {missingFeedback && <Notice data-testid="falta-feedback">{missingFeedback}</Notice>}

        {data && !data.session && (
          <div className="space-y-3 rounded-card border-2 border-line bg-page p-4 text-center">
            <p className="text-body text-fg">
              Nenhum pedido nesta visita ainda. Escolha suas bebidas no cardápio!
            </p>
          </div>
        )}

        {data && data.session && (
          <>
            {/* Apelido opcional na própria ficha */}
            {data.my_tab && (
              <div>
                {!editingLabel ? (
                  <button
                    type="button"
                    onClick={() => {
                      setLabelInput(data.my_tab?.label ?? "");
                      setLabelError(null);
                      setEditingLabel(true);
                    }}
                    className="inline-flex min-h-btn items-center rounded-control px-1 text-desc font-bold text-fg underline"
                  >
                    {data.my_tab.label ? "Alterar nome" : "Colocar nome na ficha"}
                  </button>
                ) : (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveLabel();
                    }}
                    className="space-y-2 rounded-card border-2 border-line bg-page p-3"
                  >
                    <label htmlFor="ficha-apelido" className="block text-desc font-bold text-fg">
                      Nome na ficha (opcional, até 24 letras)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        id="ficha-apelido"
                        type="text"
                        maxLength={LABEL_MAX_LENGTH}
                        value={labelInput}
                        onChange={(event) => setLabelInput(event.target.value)}
                        placeholder="Ex.: João"
                        autoComplete="off"
                        className="min-h-btn min-w-0 flex-1 rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg placeholder:text-muted"
                      />
                      <Button type="submit" disabled={savingLabel} aria-busy={savingLabel}>
                        {savingLabel ? "Salvando..." : "Salvar"}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={savingLabel}
                        onClick={() => {
                          setEditingLabel(false);
                          setLabelError(null);
                        }}
                      >
                        Cancelar
                      </Button>
                    </div>
                    {labelError && (
                      <p role="alert" className="text-desc font-bold text-danger">
                        {labelError}
                      </p>
                    )}
                  </form>
                )}
              </div>
            )}

            {myClosedTab && (
              <Notice>
                Sua Ficha {myClosedTab.tab_number}
                {myClosedTab.label ? ` (${myClosedTab.label})` : ""} já foi fechada pelo
                atendimento. Mostrando toda a mesa.
              </Notice>
            )}

            {/* Alternador Sua ficha / Toda a mesa */}
            {showToggle && data.my_tab && (
              <div
                role="group"
                aria-label="Visão da comanda"
                className="grid grid-cols-1 gap-2 @[15rem]:grid-cols-2"
              >
                <button
                  type="button"
                  aria-pressed={activeView === "mine"}
                  onClick={() => {
                    userToggledViewRef.current = true;
                    setView("mine");
                  }}
                  className={cn(
                    "min-h-btn rounded-control border-2 px-3 py-2 text-center text-desc font-bold",
                    activeView === "mine"
                      ? "border-primary bg-primary-soft text-on-primary-soft"
                      : "border-line-strong bg-surface text-fg",
                  )}
                >
                  Sua ficha · {formatBRL(data.my_tab.total_cents)}
                </button>
                <button
                  type="button"
                  aria-pressed={activeView === "table"}
                  onClick={() => {
                    userToggledViewRef.current = true;
                    setView("table");
                  }}
                  className={cn(
                    "min-h-btn rounded-control border-2 px-3 py-2 text-center text-desc font-bold",
                    activeView === "table"
                      ? "border-primary bg-primary-soft text-on-primary-soft"
                      : "border-line-strong bg-surface text-fg",
                  )}
                >
                  Toda a mesa · {formatBRL(data.session.total_cents)}
                </button>
              </div>
            )}

            {showToggle && !data.my_tab && (
              <p className="text-item text-fg">
                Toda a mesa · {formatBRL(data.session.total_cents)}
              </p>
            )}

            {/* Resumo por ficha na visão Toda a mesa */}
            {activeView === "table" &&
              (data.tabs.length > 0 || counterSummary.hasCounterOrders) && (
                <section
                  aria-label="Resumo por ficha da mesa"
                  className="space-y-1.5 rounded-card border-2 border-line bg-page p-3"
                >
                  <p className="text-desc font-bold text-muted">Resumo da mesa</p>
                  <ul className="space-y-1">
                    {data.tabs.map((tab) => (
                      <li
                        key={tab.id}
                        className="flex flex-wrap items-baseline justify-between gap-2 text-desc text-fg"
                      >
                        <span>
                          Ficha {tab.tab_number}
                          {tab.label ? ` · ${tab.label}` : ""}
                          {tab.is_mine ? " (você)" : ""}
                          {tab.closed_at ? " (fechada)" : ""}
                        </span>
                        <span className="font-bold tabular-nums">{formatBRL(tab.total_cents)}</span>
                      </li>
                    ))}
                    {counterSummary.hasCounterOrders && (
                      <li className="flex flex-wrap items-baseline justify-between gap-2 text-desc text-fg">
                        <span>Balcão</span>
                        <span className="font-bold tabular-nums">
                          {formatBRL(counterSummary.totalCents)}
                        </span>
                      </li>
                    )}
                  </ul>
                </section>
              )}

            {/* Cartões de pedidos */}
            {visibleOrders.length === 0 ? (
              <p className="text-body text-muted">Nenhum pedido encontrado nesta visão.</p>
            ) : (
              <ul className="space-y-3" aria-label="Pedidos da comanda">
                {visibleOrders.map((order) => {
                  const clock = formatClock(order.created_at);
                  const eligible = eligibleMissingItems(order);
                  const canReport = canReportOrderMissing(order, data.tabs);
                  const isReporting = reportingOrderId === order.public_id;
                  const recentOrder = isOrderWithinTwoMinutes(order.created_at, data.server_time);
                  const totalSelected = Object.values(selectedMissing).reduce(
                    (sum, qty) => sum + qty,
                    0,
                  );

                  return (
                    <li
                      key={order.public_id}
                      className="space-y-3 rounded-card border-2 border-line bg-page p-3"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-item text-fg">
                            Pedido nº {order.daily_number}
                            {clock ? ` · ${clock}` : ""}
                          </p>
                          {(activeView === "table" || order.tab_number === null) && (
                            <Badge tone="neutral">
                              {order.tab_number !== null
                                ? `Ficha ${order.tab_number}${order.tab_label ? ` · ${order.tab_label}` : ""}${order.is_mine ? " (você)" : ""}`
                                : "Balcão"}
                            </Badge>
                          )}
                        </div>
                        <p className="text-item text-fg tabular-nums">
                          {formatBRL(order.total_cents)}
                        </p>
                      </div>

                      {order.is_cancelled && (
                        <div className="space-y-1">
                          <Badge tone="late">Cancelado (não entra na conta)</Badge>
                          {order.cancel_reason && (
                            <p className="text-desc text-muted">Motivo: {order.cancel_reason}</p>
                          )}
                        </div>
                      )}

                      <ul className="space-y-2 border-t border-line pt-2">
                        {order.items.map((item) => (
                          <li key={item.id} className="space-y-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-body text-fg">
                              <span>
                                {item.quantity}× {item.name}
                              </span>
                              <span className="text-desc font-bold tabular-nums">
                                {formatBRL(item.unit_price_cents * item.quantity)}
                              </span>
                            </div>
                            {item.missing_report?.status === "open" && (
                              <Badge tone="new">
                                Balcão avisado · {item.missing_report.missing_quantity}×{" "}
                                {item.missing_report.reason === "wrong_item"
                                  ? "veio errado"
                                  : "faltando"}
                              </Badge>
                            )}
                            {item.missing_report?.status === "resolved" && (
                              <Badge tone="neutral">Falta verificada pelo balcão</Badge>
                            )}
                          </li>
                        ))}
                      </ul>

                      {!order.is_cancelled && (
                        <div className="flex flex-wrap gap-2 border-t border-line pt-2">
                          {canReport && (
                            <Button
                              variant="secondary"
                              data-testid={`abrir-falta-${order.public_id}`}
                              onClick={() => openMissingPanel(order)}
                              className="min-w-0 flex-1 px-3"
                            >
                              Faltou alguma bebida?
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            data-testid={`pedir-de-novo-${order.public_id}`}
                            onClick={() => handleReorder(order)}
                            className="min-w-0 flex-1 px-3"
                          >
                            Pedir de novo
                          </Button>
                        </div>
                      )}

                      {reorderFeedback?.orderId === order.public_id && (
                        <Notice>{reorderFeedback.message}</Notice>
                      )}

                      {isReporting && !order.is_cancelled && (
                        <div className="space-y-3 rounded-card border-2 border-line-strong bg-surface p-3">
                          {recentOrder && (
                            <Notice>
                              Este pedido foi enviado há menos de 2 min — as bebidas podem já estar
                              a caminho.
                            </Notice>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-desc font-bold text-fg">
                              Quais bebidas faltaram ou vieram erradas?
                            </p>
                            <Button
                              variant="secondary"
                              onClick={() => markWholeOrder(eligible)}
                              className="px-3"
                            >
                              Marcar pedido inteiro
                            </Button>
                          </div>

                          <ul className="space-y-2">
                            {eligible.map((item) => {
                              const checked = item.id in selectedMissing;
                              const selectedQty = selectedMissing[item.id] ?? 1;
                              return (
                                <li
                                  key={item.id}
                                  className="space-y-2 rounded-control border border-line bg-page p-2"
                                >
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={checked}
                                    onClick={() => toggleMissingItem(item)}
                                    className="flex min-h-btn w-full items-center gap-3 rounded-control px-2 py-1 text-left text-body text-fg"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className={cn(
                                        "grid size-6 shrink-0 place-items-center rounded border-2",
                                        checked
                                          ? "border-primary bg-primary text-on-primary"
                                          : "border-line-strong bg-surface",
                                      )}
                                    >
                                      {checked && <CheckIcon width="1rem" height="1rem" />}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                      {item.quantity}× {item.name}
                                    </span>
                                  </button>

                                  {checked && item.quantity > 1 && (
                                    <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-1">
                                      <QuantityStepper
                                        value={selectedQty}
                                        label={`faltando de ${item.name}`}
                                        onDecrement={() =>
                                          setMissingItemQty(item.id, Math.max(1, selectedQty - 1))
                                        }
                                        onIncrement={() =>
                                          setMissingItemQty(
                                            item.id,
                                            Math.min(item.quantity, selectedQty + 1),
                                          )
                                        }
                                        decrementDisabled={selectedQty <= 1}
                                        incrementDisabled={selectedQty >= item.quantity}
                                      />
                                      <span className="text-desc text-muted">
                                        (de {item.quantity})
                                      </span>
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>

                          <div
                            role="radiogroup"
                            aria-label="O que aconteceu?"
                            className="grid grid-cols-1 gap-2 @[15rem]:grid-cols-2"
                          >
                            <button
                              type="button"
                              role="radio"
                              aria-checked={missingReason === "missing"}
                              onClick={() => setMissingReason("missing")}
                              className={cn(
                                "min-h-btn rounded-control border-2 px-3 py-2 text-desc font-bold",
                                missingReason === "missing"
                                  ? "border-primary bg-primary-soft text-on-primary-soft"
                                  : "border-line-strong bg-surface text-fg",
                              )}
                            >
                              Ainda não chegou
                            </button>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={missingReason === "wrong_item"}
                              onClick={() => setMissingReason("wrong_item")}
                              className={cn(
                                "min-h-btn rounded-control border-2 px-3 py-2 text-desc font-bold",
                                missingReason === "wrong_item"
                                  ? "border-primary bg-primary-soft text-on-primary-soft"
                                  : "border-line-strong bg-surface text-fg",
                              )}
                            >
                              Veio errado
                            </button>
                          </div>

                          {missingError && (
                            <p role="alert" className="text-desc font-bold text-danger">
                              {missingError}
                            </p>
                          )}

                          <div className="space-y-1">
                            <Button
                              size="lg"
                              fullWidth
                              data-testid="enviar-falta"
                              disabled={totalSelected === 0 || submittingMissing}
                              aria-busy={submittingMissing}
                              onClick={() => void submitMissingReport(order)}
                            >
                              {submittingMissing
                                ? "Avisando..."
                                : `Avisar o balcão (${totalSelected})`}
                            </Button>
                            <button
                              type="button"
                              disabled={submittingMissing}
                              onClick={() => setReportingOrderId(null)}
                              className="flex min-h-btn w-full items-center justify-center rounded-control px-3 text-desc font-bold text-fg underline"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>

      {/* Rodapé fixo */}
      <div className="shrink-0 space-y-1.5 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {activeTotalCents !== null && data?.session && (
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-item text-fg">
                {activeView === "mine" && data.my_tab
                  ? "Total estimado da sua ficha"
                  : "Total estimado da mesa"}
              </p>
              <p className="text-item text-fg tabular-nums" data-testid="comanda-total">
                {formatBRL(activeTotalCents)}
              </p>
            </div>
            {data.service_fee_percent > 0 && (
              <p className="text-desc text-muted">
                Taxa de serviço de {formatPercent(data.service_fee_percent)}% (opcional) não
                incluída
              </p>
            )}
          </div>
        )}
        <p className="text-desc text-muted">
          Pagamento no caixa ou com o atendente · Para cancelar ou alterar um pedido já enviado,
          fale com o atendente.
        </p>
      </div>
    </>
  );
}
