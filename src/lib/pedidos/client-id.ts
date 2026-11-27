/**
 * Identificador do aparelho (client_id) e chave de envio (idempotency_key). SÓ NO NAVEGADOR.
 *
 * Persistência tripla (cliente apenas):
 *   - `localStorage` (`vieirasqr:client-id`), espelhado em cookie client-side `vieirasqr_cid`
 *     (`Path=/m; Max-Age=2592000; SameSite=Lax`) via `document.cookie` e em `sessionStorage`.
 *   - Serve para separar fichas na mesa, limitar abuso por aparelho e vincular avisos/chamados.
 *     Não identifica a pessoa (LGPD: estritamente necessário, sem banner; veja seção 15.1).
 *   - **Zero leitura no servidor**: o servidor nunca lê este cookie (o cardápio `/m/[token]`
 *     permanece HTML cacheável). Apenas o JS no navegador lê `memory` -> `localStorage` ->
 *     cookie `vieirasqr_cid` -> `sessionStorage` -> gera novo UUID, sincronizando camadas quando
 *     necessário.
 *
 * Robustez: toda leitura e escrita em storage/cookie fica em `try/catch` (modo privado,
 * armazenamento/cookies bloqueados ou cota cheia lançam exceção). Sem storage/cookie, o id vive na
 * memória da página. `crypto.randomUUID` só existe em contexto seguro (https ou localhost): testando
 * o site pelo IP da rede local em http, usa-se `getRandomValues`, e por último `Math.random`.
 */

export const CLIENT_ID_STORAGE_KEY = "vieirasqr:client-id";
export const CLIENT_ID_COOKIE_NAME = "vieirasqr_cid";
export const CLIENT_ID_COOKIE_MAX_AGE = 2_592_000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StorageLike = Pick<Storage, "getItem" | "setItem">;
type CryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: <T extends ArrayBufferView>(array: T) => T;
};

export type ClientIdStoreOptions = {
  getSessionStorage?: () => StorageLike | undefined;
  getCookie?: () => string | undefined;
  setCookie?: (cookieString: string) => void;
};

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** UUID v4. Aceita um crypto alternativo para os testes. */
export function generateUuid(cryptoImpl: CryptoLike | undefined = globalThis.crypto): string {
  if (cryptoImpl?.randomUUID) {
    try {
      return cryptoImpl.randomUUID();
    } catch {
      // cai para a próxima opção
    }
  }

  const bytes = new Uint8Array(16);
  if (cryptoImpl?.getRandomValues) {
    cryptoImpl.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // versão 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variante RFC 4122
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const defaultGetSessionStorage = (): StorageLike | undefined =>
  typeof window === "undefined" ? undefined : window.sessionStorage;

const defaultGetCookie = (): string | undefined =>
  typeof document === "undefined" ? undefined : document.cookie;

const defaultSetCookie = (cookieString: string): void => {
  if (typeof document === "undefined") return;
  document.cookie = cookieString;
};

function readStorageId(getStorage: () => StorageLike | undefined): string | null {
  try {
    const stored = getStorage()?.getItem(CLIENT_ID_STORAGE_KEY);
    return isUuid(stored) ? stored : null;
  } catch {
    return null;
  }
}

function writeStorageId(getStorage: () => StorageLike | undefined, id: string): void {
  try {
    getStorage()?.setItem(CLIENT_ID_STORAGE_KEY, id);
  } catch {
    // storage indisponível ou cota cheia: o id continua nas demais camadas/memória
  }
}

function readCookieId(getCookie: () => string | undefined): string | null {
  let raw: string | undefined;
  try {
    raw = getCookie();
  } catch {
    return null;
  }
  if (!raw) return null;

  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (name !== CLIENT_ID_COOKIE_NAME) continue;
    const value = trimmed.slice(eq + 1).trim();
    try {
      const decoded = decodeURIComponent(value);
      if (isUuid(decoded)) return decoded;
    } catch {
      if (isUuid(value)) return value;
    }
  }
  return null;
}

/** Formata o cookie client-side `vieirasqr_cid` restrito a `/m`. */
export function formatClientIdCookie(id: string): string {
  return `${CLIENT_ID_COOKIE_NAME}=${id}; Path=/m; Max-Age=${CLIENT_ID_COOKIE_MAX_AGE}; SameSite=Lax`;
}

function writeCookieId(setCookie: (cookieString: string) => void, id: string): void {
  try {
    setCookie(formatClientIdCookie(id));
  } catch {
    // cookies bloqueados: segue sem quebrar
  }
}

/**
 * Guarda o client_id. `getStorage` e `getSessionStorage` são chamados a cada uso (e dentro de
 * try/catch) porque só ler `window.localStorage`/`window.sessionStorage` ou `document.cookie` já
 * pode lançar exceção em modos privados ou WebViews restritas.
 */
export function createClientIdStore(
  getStorage: () => StorageLike | undefined,
  cryptoImpl?: CryptoLike,
  options?: ClientIdStoreOptions,
) {
  let memory: string | null = null;
  const getSessionStorage = options?.getSessionStorage ?? defaultGetSessionStorage;
  const getCookie = options?.getCookie ?? defaultGetCookie;
  const setCookie = options?.setCookie ?? defaultSetCookie;

  return {
    /** O client_id deste aparelho: o guardado, ou um novo que passa a ser guardado. */
    get(): string {
      if (memory) return memory;

      const fromLocal = readStorageId(getStorage);
      if (fromLocal) {
        memory = fromLocal;
        if (readCookieId(getCookie) !== fromLocal) writeCookieId(setCookie, fromLocal);
        if (readStorageId(getSessionStorage) !== fromLocal) {
          writeStorageId(getSessionStorage, fromLocal);
        }
        return fromLocal;
      }

      const fromCookie = readCookieId(getCookie);
      if (fromCookie) {
        memory = fromCookie;
        writeStorageId(getStorage, fromCookie);
        if (readStorageId(getSessionStorage) !== fromCookie) {
          writeStorageId(getSessionStorage, fromCookie);
        }
        return fromCookie;
      }

      const fromSession = readStorageId(getSessionStorage);
      if (fromSession) {
        memory = fromSession;
        writeStorageId(getStorage, fromSession);
        writeCookieId(setCookie, fromSession);
        return fromSession;
      }

      const created = generateUuid(cryptoImpl);
      memory = created;
      writeStorageId(getStorage, created);
      writeCookieId(setCookie, created);
      writeStorageId(getSessionStorage, created);
      return created;
    },
  };
}

const browserStore = createClientIdStore(() =>
  typeof window === "undefined" ? undefined : window.localStorage,
);

/** O client_id deste aparelho (navegador). */
export function getClientId(): string {
  return browserStore.get();
}

/**
 * Uma chave de envio nova. A tela de conferência cria UMA por tentativa de envio e a repete em todo
 * "Tentar de novo" daquele mesmo pedido (é o que impede o pedido em dobro); só pede outra depois que
 * o pedido muda ou é enviado com sucesso.
 */
export function newIdempotencyKey(): string {
  return generateUuid();
}
