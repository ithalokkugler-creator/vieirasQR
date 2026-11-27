"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { buttonClasses, Button } from "@/components/ui/button";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { cn } from "@/lib/cn";
import { formatBRL, formatPercent } from "@/lib/format";
import type { Catalog, CatalogProduct } from "@/lib/pedidos/catalogo";
import { getClientId } from "@/lib/pedidos/client-id";
import { refusalMeansMenuChanged, sendOrder } from "@/lib/pedidos/envio";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import {
  addUnits,
  buildOrderBody,
  EMPTY_DRAFT,
  hasAlcohol,
  hasNoteChip,
  MAX_QUANTITY,
  NOTE_CHIPS,
  NOTE_MAX_LENGTH,
  removeLine,
  removeUnit,
  restoreLine,
  toggleNoteChip,
  totalCents,
  withNote,
  type Draft,
  type RemovedLine,
} from "@/lib/pedidos/montagem";
import { addPlacedOrder } from "@/lib/pedidos/pedidos-feitos";
import { AtualizarAoVoltar } from "./atualizar-ao-voltar";
import { AvisoReconciliacao } from "./aviso-reconciliacao";
import { AvisoSemInternet } from "./aviso-sem-internet";
import { ChamarAtendente } from "./chamar-atendente";
import { DrinkPhoto } from "./drink-photo";
import { CLIENT_ROOT_ID } from "./ids";
import { useDraft, useHydrated } from "./use-draft";

type ConferirPedidoProps = {
  token: string;
  tableNumber: number;
  catalog: Catalog;
  serviceFeePercent: number;
  /** Pedidos fechados agora (C6): o envio fica travado e a mensagem aparece. */
  closedMessage: string | null;
};

type SendState =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "error"; message: string; soldOutIds: string[] };

type UndoState =
  { kind: "line"; removed: RemovedLine; name: string } | { kind: "clear"; previous: Draft } | null;

const UNDO_MS = 5000;

function chipTestId(chip: string): string {
  const slug = chip
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `chip-obs-${slug}`;
}

/**
 * C3: conferir e enviar o pedido. Tudo aqui é do navegador porque o pedido mora no aparelho.
 *
 * Envio: trava e mostra "Enviando...". Uma chave de envio por pedido em montagem (rascunho.ts), a
 * mesma em todo "Tentar de novo" e só renovada quando o conteúdo muda. A mensagem de erro vem pronta
 * da rota; esgotado destaca as bebidas citadas. Sem internet: mensagem própria, e o pedido fica.
 */
export function ConferirPedido({
  token,
  tableNumber,
  catalog,
  serviceFeePercent,
  closedMessage,
}: ConferirPedidoProps) {
  const router = useRouter();
  const { snapshot, store } = useDraft(token);
  const hydrated = useHydrated();
  const draft = snapshot.draft;

  const [send, setSend] = useState<SendState>({ phase: "idle" });
  const [undo, setUndo] = useState<UndoState>(null);
  const sendingLock = useRef(false); // trava síncrona: dois toques seguidos não passam
  const leaving = useRef(false); // pedido enviado, a tela já está indo embora
  const arrivalChecked = useRef(false); // "pedido vazio ao chegar" já foi decidido nesta visita

  /**
   * Chegou com o pedido vazio (ou perdeu o pedido): volta ao cardápio. A decisão é tomada UMA vez por
   * visita, na chegada. Antes ela se repetia a cada mudança de `catalog` ou `router`; aí qualquer
   * atualização da página (router.refresh, o cardápio que muda) com o pedido vazio, por exemplo logo
   * depois de tirar a última bebida, jogava o cliente para fora da conferência.
   * A reconciliação com o cardápio, essa sim, roda a cada cardápio novo.
   */
  useEffect(() => {
    if (!hydrated) return;
    store.reconcile(catalog);
    if (arrivalChecked.current) return;
    arrivalChecked.current = true;
    if (store.getSnapshot().draft.lines.length === 0 && !leaving.current) {
      router.replace(`/m/${token}`);
    }
  }, [hydrated, store, catalog, router, token]);

  /**
   * O Next não desmonta a tela quando se sai dela: guarda-a escondida (Activity) e a reaproveita na
   * próxima visita ao mesmo endereço, com o estado de antes. Sem isto, depois de enviar um pedido a
   * conferência voltava travada em "Enviando..." (sem poder fazer o segundo pedido). Ao esconder,
   * limpa o que era só da visita que acabou: a trava de envio e a decisão de chegada.
   */
  useLayoutEffect(() => {
    const lock = sendingLock;
    const gone = leaving;
    const arrival = arrivalChecked;
    return () => {
      arrival.current = false;
      if (gone.current) {
        gone.current = false;
        lock.current = false;
        setSend({ phase: "idle" });
        setUndo(null);
      }
    };
  }, []);

  // "Bebida removida. Desfazer" fica 5 segundos.
  useEffect(() => {
    if (undo === null) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  // Bebidas a destacar: esgotadas no cardápio de agora ou citadas pelo servidor na última recusa.
  const present = new Set(draft.lines.map((l) => l.productId));
  const flagged = new Set<string>();
  for (const line of draft.lines) if (catalog[line.productId]?.soldOut) flagged.add(line.productId);
  const serverSoldOut =
    send.phase === "error" ? send.soldOutIds.filter((id) => present.has(id)) : [];
  for (const id of serverSoldOut) flagged.add(id);

  // Recusa por esgotado cujas bebidas já saíram do pedido: a mensagem deixa de valer.
  const staleSoldOutError =
    send.phase === "error" && send.soldOutIds.length > 0 && serverSoldOut.length === 0;
  const error = send.phase === "error" && !staleSoldOutError ? send : null;

  const sending = send.phase === "sending";
  const empty = draft.lines.length === 0;
  const total = totalCents(draft, catalog);
  const withFee = serviceFeePercent > 0;
  const blocked = empty || closedMessage !== null || flagged.size > 0;

  const remove = (productId: string, name: string) => {
    const { removed } = removeLine(draft, productId);
    if (!removed) return;
    store.update((current) => removeLine(current, productId).draft);
    setUndo({ kind: "line", removed, name });
  };

  const clearOrder = () => {
    if (empty || sending) return;
    setUndo({ kind: "clear", previous: draft });
    store.update(() => EMPTY_DRAFT);
  };

  const submit = async () => {
    if (sendingLock.current || blocked) return;
    sendingLock.current = true;
    setSend({ phase: "sending" });

    const current = store.getSnapshot().draft;
    const result = await sendOrder(
      buildOrderBody({
        token,
        clientId: getClientId(),
        idempotencyKey: store.getIdempotencyKey(),
        draft: current,
      }),
    );

    if (result.kind === "ok") {
      // Fica "Enviando..." e travado até a próxima tela abrir.
      leaving.current = true;
      addPlacedOrder({
        public_id: result.publicId,
        token,
        created_at: new Date().toISOString(),
        expected_cents: total,
        tab_number: result.tabNumber,
      });
      store.clear();
      router.replace(`/m/${token}/acompanhar/${result.publicId}`);
      return;
    }

    sendingLock.current = false;
    // O cardápio mudou desde que a página abriu (esgotou, saiu): busca de novo, para a tela mostrar o que mudou.
    if (refusalMeansMenuChanged(result)) router.refresh();
    setSend({
      phase: "error",
      message: result.message,
      soldOutIds: result.kind === "refused" ? result.soldOutIds : [],
    });
  };

  return (
    <main
      id={CLIENT_ROOT_ID}
      data-tela="conferir"
      data-hidratado={hydrated}
      className="mx-auto flex min-h-dvh w-full max-w-client flex-col px-4"
    >
      <AtualizarAoVoltar />
      <div className="flex-1 space-y-4 pt-2 pb-6">
        <Link
          href={`/m/${token}`}
          className="inline-flex min-h-btn items-center gap-1 text-body font-bold text-fg"
        >
          <ChevronLeftIcon width="1.25rem" height="1.25rem" />
          Voltar ao cardápio
        </Link>

        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h1 className="text-category text-fg">Confira seu pedido</h1>
            {hydrated && !empty && !sending && (
              <button
                type="button"
                data-testid="limpar-pedido"
                onClick={clearOrder}
                className="min-h-btn min-w-btn rounded-control px-2 text-body font-bold text-muted underline hover:text-fg"
              >
                Limpar pedido
              </button>
            )}
          </div>
          <p className="text-body text-fg">
            Vamos levar para a <strong>MESA {tableNumber}</strong>
          </p>
        </div>

        <AvisoReconciliacao token={token} />

        {!hydrated ? (
          <p className="text-body text-muted" role="status" aria-busy="true">
            Carregando seu pedido...
          </p>
        ) : empty ? (
          <div className="space-y-4" data-testid="pedido-vazio">
            <p className="text-body text-fg">{MESSAGES.pedidoVazio}</p>
            <Link href={`/m/${token}`} className={buttonClasses({ size: "lg", fullWidth: true })}>
              Ver o cardápio
            </Link>
          </div>
        ) : (
          <>
            <ul className="space-y-3" aria-label="Bebidas do seu pedido">
              {draft.lines.map((line) => {
                const product = catalog[line.productId];
                if (!product) return null;
                return (
                  <LinhaPedido
                    key={line.productId}
                    product={product}
                    quantity={line.quantity}
                    flagged={flagged.has(line.productId)}
                    onDecrement={() => store.update((d) => removeUnit(d, line.productId))}
                    onIncrement={() => store.update((d) => addUnits(d, line.productId))}
                    onRemove={() => remove(line.productId, product.name)}
                  />
                );
              })}
            </ul>

            <div className="space-y-2">
              <label htmlFor="observacao" className="block text-body font-bold text-fg">
                Quer avisar alguma coisa? (opcional)
              </label>
              <div
                role="group"
                aria-label="Sugestões de observação"
                className="flex flex-wrap gap-2"
              >
                {NOTE_CHIPS.map((chip) => {
                  const active = hasNoteChip(draft.note, chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      disabled={sending}
                      aria-pressed={active}
                      data-testid={chipTestId(chip)}
                      onClick={() => store.update((d) => withNote(d, toggleNoteChip(d.note, chip)))}
                      className={cn(
                        "inline-flex min-h-btn min-w-btn items-center justify-center rounded-control border-2 px-3.5 text-body font-bold select-none",
                        "transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
                        active
                          ? "border-fg bg-fg text-page"
                          : "border-line-strong bg-surface text-fg hover:bg-surface-2",
                      )}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
              <textarea
                id="observacao"
                rows={2}
                maxLength={NOTE_MAX_LENGTH}
                value={draft.note}
                placeholder="Ex.: sem gelo, com limão..."
                enterKeyHint="done"
                autoComplete="off"
                onChange={(event) => store.update((d) => withNote(d, event.target.value))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
                aria-describedby="observacao-contador"
                className="block w-full resize-none rounded-control border-2 border-line-strong bg-surface px-4 py-3 text-body text-fg placeholder:text-muted"
              />
              <p id="observacao-contador" className="text-right text-desc text-muted tabular-nums">
                {Array.from(draft.note).length}/{NOTE_MAX_LENGTH}
              </p>
            </div>

            <div className="space-y-1.5 border-t border-line pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-item text-fg">{withFee ? "Total das bebidas" : "Total"}</p>
                <p
                  aria-live="polite"
                  className="text-category text-fg tabular-nums"
                  data-testid="total"
                >
                  {formatBRL(total)}
                </p>
              </div>
              {withFee && (
                <p className="text-desc text-muted">
                  Taxa de serviço de {formatPercent(serviceFeePercent)}% (opcional) não incluída
                </p>
              )}
              <p className="text-body text-fg">Você paga no final, com o atendente.</p>
              {hasAlcohol(draft, catalog) && (
                <p className="text-desc text-fg">
                  Bebidas alcoólicas só para maiores de 18 anos. O atendente pode pedir um
                  documento.
                </p>
              )}
            </div>
          </>
        )}
      </div>

      <div className="sticky bottom-0 z-30 -mx-4 space-y-2 border-t border-line bg-page px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {undo && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-control bg-fg py-1 pr-1 pl-4 text-page"
          >
            <p className="text-body">
              {undo.kind === "clear" ? "Pedido limpo." : "Bebida removida."}
            </p>
            <button
              type="button"
              className="min-h-btn min-w-btn rounded-control px-4 text-body font-bold underline"
              onClick={() => {
                if (undo.kind === "clear") {
                  store.update(() => undo.previous);
                } else {
                  store.update((d) => restoreLine(d, undo.removed));
                }
                setUndo(null);
              }}
            >
              Desfazer
              {undo.kind === "line" && <span className="sr-only"> remoção de {undo.name}</span>}
            </button>
          </div>
        )}

        {/* a recusa por falta de internet já diz a mesma frase: não repete */}
        {error?.message !== MESSAGES.semInternet && <AvisoSemInternet />}
        {closedMessage && <Notice>{closedMessage}</Notice>}
        {error && <Notice tone="danger">{error.message}</Notice>}
        {!error && flagged.size > 0 && !closedMessage && <Notice>{MESSAGES.tirarEsgotadas}</Notice>}

        <Button
          size="lg"
          fullWidth
          disabled={sending || blocked}
          aria-busy={sending}
          onClick={submit}
        >
          {sending ? "Enviando..." : error ? "Tentar de novo" : "ENVIAR PEDIDO"}
        </Button>
        <Link
          href={`/m/${token}`}
          className="flex min-h-btn items-center justify-center text-body font-bold text-fg"
        >
          + Adicionar mais bebidas
        </Link>
        {(error || closedMessage) && <ChamarAtendente token={token} variant="link" />}
      </div>
    </main>
  );
}

function LinhaPedido({
  product,
  quantity,
  flagged,
  onDecrement,
  onIncrement,
  onRemove,
}: {
  product: CatalogProduct;
  quantity: number;
  flagged: boolean;
  onDecrement: () => void;
  onIncrement: () => void;
  onRemove: () => void;
}) {
  return (
    <li
      className={cn(
        "@container space-y-3 rounded-card border-2 bg-surface p-3",
        flagged ? "border-danger" : "border-line",
      )}
    >
      <div className="flex gap-3 @max-[12.5rem]:flex-col">
        <DrinkPhoto src={product.thumbUrl} icon={product.icon} variant="line" />
        <div className="min-w-0 flex-1">
          <p className="text-item text-fg">{product.name}</p>
          <p className="text-desc text-muted tabular-nums">{formatBRL(product.priceCents)} cada</p>
          {flagged && (
            <p className="text-desc font-bold text-danger">
              ESGOTADO. Tire do pedido para continuar.
            </p>
          )}
        </div>
      </div>

      {flagged ? (
        <Button variant="danger" onClick={onRemove}>
          Remover<span className="sr-only"> {product.name}</span>
        </Button>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <QuantityStepper
              value={quantity}
              label={product.name}
              onDecrement={onDecrement}
              onIncrement={onIncrement}
              decrementDisabled={quantity <= 1}
              incrementDisabled={quantity >= MAX_QUANTITY}
              className="flex-wrap"
            />
            <p className="text-item text-fg tabular-nums">
              {formatBRL(product.priceCents * quantity)}
            </p>
          </div>
          <button
            type="button"
            onClick={onRemove}
            className="min-h-btn rounded-control px-1 text-body font-bold text-fg underline"
          >
            Remover<span className="sr-only"> {product.name}</span>
          </button>
        </>
      )}
    </li>
  );
}
