import { isUuid } from "./client-id";

/**
 * O pedido em montagem (antes de enviar): lógica pura, sem navegador e sem React.
 *
 * Os limites (1 a 20 unidades por bebida, até 15 bebidas diferentes, observação de 140 caracteres)
 * são os mesmos do banco (place_order). Aqui eles servem para a tela não deixar o cliente chegar a
 * um pedido que o servidor recusaria; a palavra final continua sendo a do banco.
 *
 * O pedido guarda só ids e quantidades. Preço e nome vêm sempre do cardápio ATUAL (catálogo), e o
 * preço nunca é enviado ao servidor.
 */

export const MAX_QUANTITY = 20;
export const MAX_DISTINCT_DRINKS = 15;
export const NOTE_MAX_LENGTH = 140;
export const NOTE_CHIPS = ["Sem gelo", "Com limão", "Copo extra", "Bem gelado"] as const;

export type DraftLine = { productId: string; quantity: number };
export type Draft = { lines: readonly DraftLine[]; note: string };

export const EMPTY_DRAFT: Draft = Object.freeze({ lines: Object.freeze([]), note: "" });

/** O que o cardápio atual sabe de cada bebida (só o necessário para o pedido). */
export type PricedProduct = { priceCents: number; soldOut: boolean; alcoholic: boolean };

export type AddRefusal = "max_quantity" | "max_distinct";

const has = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

const clampQuantity = (value: number) => Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(value)));

/** Corta a observação em 140 caracteres (contando como o banco: por caractere, não por byte) e tira quebras de linha. */
export function clampNote(note: string): string {
  const flat = note.replace(/[\r\n]+/g, " ");
  const chars = Array.from(flat);
  return chars.length > NOTE_MAX_LENGTH ? chars.slice(0, NOTE_MAX_LENGTH).join("") : flat;
}

export function quantityOf(draft: Draft, productId: string): number {
  return draft.lines.find((line) => line.productId === productId)?.quantity ?? 0;
}

export function isEmpty(draft: Draft): boolean {
  return draft.lines.length === 0;
}

/** Pode somar `units` unidades desta bebida? Devolve a recusa (ou nulo se pode). */
export function checkAdd(draft: Draft, productId: string, units = 1): AddRefusal | null {
  const current = quantityOf(draft, productId);
  if (current === 0 && draft.lines.length >= MAX_DISTINCT_DRINKS) return "max_distinct";
  if (current + units > MAX_QUANTITY) return "max_quantity";
  return null;
}

/** Soma unidades de uma bebida (nova na lista ou já existente). Recusado: devolve o mesmo pedido. */
export function addUnits(draft: Draft, productId: string, units = 1): Draft {
  if (!Number.isInteger(units) || units < 1) return draft;
  if (checkAdd(draft, productId, units) !== null) return draft;

  const current = quantityOf(draft, productId);
  if (current === 0) {
    return { ...draft, lines: [...draft.lines, { productId, quantity: units }] };
  }
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.productId === productId ? { ...line, quantity: current + units } : line,
    ),
  };
}

/** Tira uma unidade; quando chega a zero, a bebida sai da lista (o cartão volta a "+ Adicionar"). */
export function removeUnit(draft: Draft, productId: string): Draft {
  const current = quantityOf(draft, productId);
  if (current === 0) return draft;
  if (current === 1)
    return { ...draft, lines: draft.lines.filter((l) => l.productId !== productId) };
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.productId === productId ? { ...line, quantity: current - 1 } : line,
    ),
  };
}

export type RemovedLine = { line: DraftLine; index: number };

/** "Remover": tira a bebida e devolve o que saiu e de onde, para o "Desfazer". */
export function removeLine(
  draft: Draft,
  productId: string,
): { draft: Draft; removed: RemovedLine | null } {
  const index = draft.lines.findIndex((l) => l.productId === productId);
  if (index === -1) return { draft, removed: null };
  return {
    draft: { ...draft, lines: draft.lines.filter((_, i) => i !== index) },
    removed: { line: draft.lines[index], index },
  };
}

/**
 * "Desfazer": põe a bebida de volta na mesma posição. Se ela já voltou por outro caminho, ou se o
 * limite de bebidas diferentes já foi preenchido, não faz nada.
 */
export function restoreLine(draft: Draft, removed: RemovedLine): Draft {
  if (quantityOf(draft, removed.line.productId) > 0) return draft;
  if (draft.lines.length >= MAX_DISTINCT_DRINKS) return draft;
  const lines = [...draft.lines];
  lines.splice(Math.min(removed.index, lines.length), 0, {
    productId: removed.line.productId,
    quantity: clampQuantity(removed.line.quantity),
  });
  return { ...draft, lines };
}

export function withNote(draft: Draft, note: string): Draft {
  const next = clampNote(note);
  return next === draft.note ? draft : { ...draft, note: next };
}

function parseNoteParts(note: string): string[] {
  return note
    .replace(/[\r\n]+/g, " ")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** O chip já está na observação (itens separados por vírgula, comparação case-insensitive e trimada). */
export function hasNoteChip(note: string, chip: string): boolean {
  const target = chip.trim().toLowerCase();
  if (target === "") return false;
  return parseNoteParts(note).some((part) => part.toLowerCase() === target);
}

/** Alterna o chip na observação separada por `, `, normalizando espaços/vírgulas extras e respeitando 140 chars. */
export function toggleNoteChip(note: string, chip: string): string {
  const cleanChip = chip.trim();
  if (cleanChip === "") return clampNote(note);
  const target = cleanChip.toLowerCase();
  const parts = parseNoteParts(note);
  const exists = parts.some((part) => part.toLowerCase() === target);
  const next = exists
    ? parts.filter((part) => part.toLowerCase() !== target)
    : [...parts, cleanChip];
  return clampNote(next.join(", "));
}

/**
 * Compara o pedido com o cardápio atual: tira as bebidas que saíram do cardápio.
 * Esgotadas ficam (a tela as marca e pede para tirar); o preço é sempre o do cardápio atual.
 */
export function reconcileDraft(
  draft: Draft,
  catalog: Readonly<Record<string, unknown>>,
): { draft: Draft; removedIds: string[] } {
  const kept = draft.lines.filter((line) => has(catalog, line.productId));
  if (kept.length === draft.lines.length) return { draft, removedIds: [] };
  const removedIds = draft.lines
    .filter((line) => !has(catalog, line.productId))
    .map((line) => line.productId);
  return { draft: { ...draft, lines: kept }, removedIds };
}

/** Quantas bebidas (unidades) há no pedido. Esgotadas não contam. */
export function countDrinks(
  draft: Draft,
  catalog: Readonly<Record<string, PricedProduct>>,
): number {
  let total = 0;
  for (const line of draft.lines) {
    const product = catalog[line.productId];
    if (product && !product.soldOut) total += line.quantity;
  }
  return total;
}

/** Total em centavos, com o preço atual do cardápio. Esgotadas não entram. */
export function totalCents(draft: Draft, catalog: Readonly<Record<string, PricedProduct>>): number {
  let total = 0;
  for (const line of draft.lines) {
    const product = catalog[line.productId];
    if (product && !product.soldOut) total += product.priceCents * line.quantity;
  }
  return total;
}

export function soldOutLineIds(
  draft: Draft,
  catalog: Readonly<Record<string, PricedProduct>>,
): string[] {
  return draft.lines.filter((l) => catalog[l.productId]?.soldOut).map((l) => l.productId);
}

export function hasAlcohol(
  draft: Draft,
  catalog: Readonly<Record<string, PricedProduct>>,
): boolean {
  return draft.lines.some((l) => catalog[l.productId]?.alcoholic);
}

/**
 * Assinatura do CONTEÚDO do pedido (bebidas, quantidades e observação), independente da ordem das
 * linhas. A chave de envio só é renovada quando esta assinatura muda (veja rascunho.ts).
 */
export function contentSignature(draft: Draft): string {
  const lines = [...draft.lines]
    .map((l) => [l.productId, l.quantity] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify([lines, draft.note.trim()]);
}

// ---------------------------------------------------------------------------------------
// Leitura do que está guardado no aparelho (nunca confiar: pode estar velho, quebrado ou editado)
// ---------------------------------------------------------------------------------------
export type StoredKey = { id: string; sig: string };
export type StoredDraft = { draft: Draft; key: StoredKey | null };

export const STORED_VERSION = 1;

export function serializeDraft(draft: Draft, key: StoredKey | null): string {
  return JSON.stringify({
    v: STORED_VERSION,
    lines: draft.lines.map((l) => ({ p: l.productId, q: l.quantity })),
    note: draft.note,
    key,
  });
}

/** Lê o texto guardado. Qualquer coisa fora do formato vira pedido vazio; linhas ruins são descartadas. */
export function parseStoredDraft(raw: string | null | undefined): StoredDraft {
  const empty: StoredDraft = { draft: EMPTY_DRAFT, key: null };
  if (!raw) return empty;

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (typeof data !== "object" || data === null) return empty;
  const record = data as Record<string, unknown>;
  if (record.v !== STORED_VERSION || !Array.isArray(record.lines)) return empty;

  const seen = new Set<string>();
  const lines: DraftLine[] = [];
  for (const item of record.lines) {
    if (typeof item !== "object" || item === null) continue;
    const { p, q } = item as Record<string, unknown>;
    if (!isUuid(p) || typeof q !== "number" || !Number.isFinite(q) || q < 1) continue;
    if (seen.has(p)) continue;
    if (lines.length >= MAX_DISTINCT_DRINKS) break;
    seen.add(p);
    lines.push({ productId: p, quantity: clampQuantity(q) });
  }

  const note = typeof record.note === "string" ? clampNote(record.note) : "";

  let key: StoredKey | null = null;
  if (typeof record.key === "object" && record.key !== null) {
    const { id, sig } = record.key as Record<string, unknown>;
    if (isUuid(id) && typeof sig === "string") key = { id, sig };
  }

  return { draft: { lines, note }, key };
}

// ---------------------------------------------------------------------------------------
// Corpo do POST /api/pedidos
// ---------------------------------------------------------------------------------------
export type OrderRequestBody = {
  token: string;
  client_id: string;
  idempotency_key: string;
  items: { product_id: string; quantity: number }[];
  note: string | null;
};

/**
 * Monta o corpo do envio. Só ids e quantidades: NUNCA preço, nome ou total (o servidor lê do banco).
 * Observação vazia vai como nulo.
 */
export function buildOrderBody(input: {
  token: string;
  clientId: string;
  idempotencyKey: string;
  draft: Draft;
}): OrderRequestBody {
  const note = input.draft.note.trim();
  return {
    token: input.token,
    client_id: input.clientId,
    idempotency_key: input.idempotencyKey,
    items: input.draft.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity })),
    note: note === "" ? null : note,
  };
}
