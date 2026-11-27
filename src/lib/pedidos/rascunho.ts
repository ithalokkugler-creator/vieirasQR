import { generateUuid } from "./client-id";
import {
  contentSignature,
  EMPTY_DRAFT,
  parseStoredDraft,
  reconcileDraft,
  serializeDraft,
  type Draft,
  type StoredKey,
} from "./montagem";

/**
 * Onde o pedido em montagem mora: um "store" por mesa (token), no navegador.
 *
 * - Guardado no localStorage (chave por token), para sobreviver a recarregar a página. Toda leitura
 *   e escrita fica em try/catch (modo privado, armazenamento bloqueado e cota cheia lançam exceção):
 *   sem storage, o pedido vive na memória da página e a tela continua funcionando.
 * - A chave de envio (idempotency_key) é guardada junto e só é renovada quando o CONTEÚDO do pedido
 *   muda (assinatura em montagem.ts): todo "Tentar de novo" do mesmo pedido reaproveita a mesma
 *   chave, até depois de recarregar a página. É o que impede o pedido em dobro.
 * - O servidor da página só conhece o pedido vazio (getServerSnapshot): o pedido real só é lido no
 *   navegador, depois da hidratação, e por isso a página chega legível antes de qualquer JavaScript.
 */

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * `removedCount`: quantas bebidas a reconciliação com o cardápio tirou do pedido (para a tela avisar).
 * Só na memória da página; zera quando a pessoa dispensa o aviso.
 */
export type DraftSnapshot = { draft: Draft; removedCount: number };

export const SERVER_SNAPSHOT: DraftSnapshot = Object.freeze({
  draft: EMPTY_DRAFT,
  removedCount: 0,
});

export function draftStorageKey(token: string): string {
  return `vieirasqr:pedido:${token}`;
}

export type DraftStoreOptions = {
  token: string;
  /** Chamado a cada uso (e dentro de try/catch): só ler window.localStorage já pode lançar. */
  getStorage: () => DraftStorage | undefined;
  generateId?: () => string;
};

export function createDraftStore({
  token,
  getStorage,
  generateId = generateUuid,
}: DraftStoreOptions) {
  const storageKey = draftStorageKey(token);
  const listeners = new Set<() => void>();
  let snapshot: DraftSnapshot | null = null; // carregado sob demanda, só no navegador
  let key: StoredKey | null = null;

  function persist() {
    try {
      const storage = getStorage();
      if (!storage) return;
      if (snapshot === null || (snapshot.draft.lines.length === 0 && snapshot.draft.note === "")) {
        storage.removeItem(storageKey);
      } else {
        storage.setItem(storageKey, serializeDraft(snapshot.draft, key));
      }
    } catch {
      // sem gravar: o pedido continua na memória desta página
    }
  }

  function readFromStorage(): DraftSnapshot {
    let raw: string | null = null;
    try {
      raw = getStorage()?.getItem(storageKey) ?? null;
    } catch {
      raw = null;
    }
    const stored = parseStoredDraft(raw);
    key = stored.key;
    return stored.draft === EMPTY_DRAFT
      ? SERVER_SNAPSHOT
      : { draft: stored.draft, removedCount: 0 };
  }

  function emit() {
    for (const listener of [...listeners]) listener();
  }

  function setDraft(draft: Draft) {
    if (snapshot !== null && draft === snapshot.draft) return;
    snapshot = { draft, removedCount: snapshot?.removedCount ?? 0 };
    persist();
    emit();
  }

  function getSnapshot(): DraftSnapshot {
    if (snapshot === null) snapshot = readFromStorage();
    return snapshot;
  }

  const removedSoFar = () => getSnapshot().removedCount;

  // Sem `this`: os métodos podem ser passados soltos (useSyncExternalStore faz isso).
  return {
    getSnapshot,

    getServerSnapshot(): DraftSnapshot {
      return SERVER_SNAPSHOT;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Troca o pedido por `change(pedido atual)`. Mesmo objeto de volta = nada mudou, ninguém é avisado. */
    update(change: (draft: Draft) => Draft) {
      const current = getSnapshot().draft;
      setDraft(change(current));
    },

    /** Tira do pedido as bebidas que saíram do cardápio. Devolve os ids removidos. */
    reconcile(catalog: Readonly<Record<string, unknown>>): string[] {
      const current = getSnapshot().draft;
      const result = reconcileDraft(current, catalog);
      if (result.removedIds.length > 0) {
        snapshot = { draft: result.draft, removedCount: removedSoFar() + result.removedIds.length };
        persist();
        emit();
      }
      return result.removedIds;
    },

    /** A pessoa leu o aviso de bebidas tiradas do pedido. */
    dismissRemovedNotice() {
      const current = getSnapshot();
      if (current.removedCount === 0) return;
      snapshot = { draft: current.draft, removedCount: 0 };
      emit();
    },

    /**
     * A chave de envio deste pedido: a guardada, se o conteúdo é o mesmo de quando ela foi criada;
     * senão uma nova (e a guardada passa a ser esta).
     */
    getIdempotencyKey(): string {
      const draft = getSnapshot().draft;
      const sig = contentSignature(draft);
      if (key !== null && key.sig === sig) return key.id;
      key = { id: generateId(), sig };
      persist();
      return key.id;
    },

    /** Pedido enviado com sucesso: zera o pedido e a chave. */
    clear() {
      key = null;
      snapshot = SERVER_SNAPSHOT;
      persist();
      emit();
    },

    /** O storage mudou em outra aba: relê. */
    reloadFromStorage() {
      snapshot = readFromStorage();
      emit();
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;

// ---------------------------------------------------------------------------------------
// O store do navegador: um por token, criado na primeira vez que alguém o pede.
// ---------------------------------------------------------------------------------------
const browserStores = new Map<string, DraftStore>();

function browserStorage(): DraftStorage | undefined {
  return typeof window === "undefined" ? undefined : window.localStorage;
}

export function getDraftStore(token: string): DraftStore {
  let store = browserStores.get(token);
  if (!store) {
    store = createDraftStore({ token, getStorage: browserStorage });
    browserStores.set(token, store);
    if (typeof window !== "undefined") {
      const created = store;
      // Outra aba mexeu neste pedido: acompanha.
      window.addEventListener("storage", (event) => {
        if (event.key === draftStorageKey(token) || event.key === null) created.reloadFromStorage();
      });
    }
  }
  return store;
}
