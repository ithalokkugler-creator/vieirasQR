import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_ID_COOKIE_NAME,
  CLIENT_ID_STORAGE_KEY,
  createClientIdStore,
  formatClientIdCookie,
  generateUuid,
  isUuid,
  newIdempotencyKey,
} from "./client-id";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void data.set(k, v)),
    data,
  };
}

function memoryCookie(initial = "") {
  let raw = initial;
  const get = vi.fn(() => raw);
  const set = vi.fn((cookieStr: string) => {
    const pair = cookieStr.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq <= 0) return;
    const name = pair.slice(0, eq).trim();
    const val = pair.slice(eq + 1).trim();
    const others = raw
      .split(";")
      .map((p) => p.trim())
      .filter((p) => p && !p.startsWith(`${name}=`));
    others.push(`${name}=${val}`);
    raw = others.join("; ");
  });
  return { get, set, current: () => raw };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generateUuid", () => {
  it("usa crypto.randomUUID quando existe", () => {
    expect(generateUuid({ randomUUID: () => "11111111-1111-4111-8111-111111111111" })).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("sem randomUUID (http na rede local), monta um v4 válido com getRandomValues", () => {
    const fake = {
      getRandomValues: <T extends ArrayBufferView>(array: T) => {
        const bytes = array as unknown as Uint8Array;
        bytes.fill(0xff);
        return array;
      },
    };
    const id = generateUuid(fake);
    expect(isUuid(id)).toBe(true);
    expect(id[14]).toBe("4"); // versão
    expect("89ab").toContain(id[19]); // variante
  });

  it("sem crypto nenhum, ainda gera um v4 válido, e diferente a cada vez", () => {
    const a = generateUuid(undefined);
    const b = generateUuid(undefined);
    expect(isUuid(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("randomUUID que lança cai para getRandomValues", () => {
    const id = generateUuid({
      randomUUID: () => {
        throw new Error("contexto inseguro");
      },
    });
    expect(isUuid(id)).toBe(true);
  });

  it("newIdempotencyKey gera uuids distintos", () => {
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
    expect(isUuid(newIdempotencyKey())).toBe(true);
  });
});

describe("client_id do aparelho", () => {
  it("gera e grava na primeira vez; depois devolve o mesmo", () => {
    const storage = memoryStorage();
    const store = createClientIdStore(() => storage);
    const first = store.get();
    expect(isUuid(first)).toBe(true);
    expect(storage.data.get(CLIENT_ID_STORAGE_KEY)).toBe(first);
    expect(store.get()).toBe(first);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it("reaproveita o que já estava guardado (outra visita)", () => {
    const stored = "22222222-2222-4222-8222-222222222222";
    const storage = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: stored });
    expect(createClientIdStore(() => storage).get()).toBe(stored);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("valor guardado inválido é substituído", () => {
    const storage = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: "lixo" });
    const id = createClientIdStore(() => storage).get();
    expect(isUuid(id)).toBe(true);
    expect(storage.data.get(CLIENT_ID_STORAGE_KEY)).toBe(id);
  });

  it("storage que lança em leitura e gravação: usa a memória e continua estável", () => {
    const store = createClientIdStore(() => ({
      getItem: () => {
        throw new DOMException("bloqueado", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("cota", "QuotaExceededError");
      },
    }));
    const id = store.get();
    expect(isUuid(id)).toBe(true);
    expect(store.get()).toBe(id);
  });

  it("acessar o storage lança (modo privado): usa a memória", () => {
    const store = createClientIdStore(() => {
      throw new DOMException("bloqueado", "SecurityError");
    });
    const id = store.get();
    expect(isUuid(id)).toBe(true);
    expect(store.get()).toBe(id);
  });

  it("sem storage (servidor ou navegador antigo): usa a memória", () => {
    const store = createClientIdStore(() => undefined);
    expect(store.get()).toBe(store.get());
  });

  it("ao gerar novo UUID, grava em localStorage, cookie vieirasqr_cid e sessionStorage", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    const cookie = memoryCookie();
    const store = createClientIdStore(() => local, undefined, {
      getSessionStorage: () => session,
      getCookie: cookie.get,
      setCookie: cookie.set,
    });

    const id = store.get();
    expect(isUuid(id)).toBe(true);
    expect(local.data.get(CLIENT_ID_STORAGE_KEY)).toBe(id);
    expect(session.data.get(CLIENT_ID_STORAGE_KEY)).toBe(id);
    expect(cookie.set).toHaveBeenCalledWith(
      `${CLIENT_ID_COOKIE_NAME}=${id}; Path=/m; Max-Age=2592000; SameSite=Lax`,
    );
    expect(formatClientIdCookie(id)).toBe(
      `${CLIENT_ID_COOKIE_NAME}=${id}; Path=/m; Max-Age=2592000; SameSite=Lax`,
    );
  });

  it("localStorage tem prioridade e sincroniza cookie e sessionStorage se estiverem desatualizados", () => {
    const idA = "22222222-2222-4222-8222-222222222222";
    const idB = "33333333-3333-4333-8333-333333333333";
    const local = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: idA });
    const session = memoryStorage();
    const cookie = memoryCookie(`outro=1; ${CLIENT_ID_COOKIE_NAME}=${idB}`);

    const store = createClientIdStore(() => local, undefined, {
      getSessionStorage: () => session,
      getCookie: cookie.get,
      setCookie: cookie.set,
    });

    expect(store.get()).toBe(idA);
    expect(local.setItem).not.toHaveBeenCalled();
    expect(session.data.get(CLIENT_ID_STORAGE_KEY)).toBe(idA);
    expect(cookie.set).toHaveBeenCalledWith(formatClientIdCookie(idA));
  });

  it("quando cookie e sessionStorage já batem com localStorage, não regrava nada", () => {
    const idA = "22222222-2222-4222-8222-222222222222";
    const local = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: idA });
    const session = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: idA });
    const cookie = memoryCookie(`${CLIENT_ID_COOKIE_NAME}=${idA}`);

    const store = createClientIdStore(() => local, undefined, {
      getSessionStorage: () => session,
      getCookie: cookie.get,
      setCookie: cookie.set,
    });

    expect(store.get()).toBe(idA);
    expect(local.setItem).not.toHaveBeenCalled();
    expect(session.setItem).not.toHaveBeenCalled();
    expect(cookie.set).not.toHaveBeenCalled();
  });

  it("recupera do cookie vieirasqr_cid quando localStorage está vazio ou bloqueado e sincroniza", () => {
    const idB = "33333333-3333-4333-8333-333333333333";
    const local = memoryStorage();
    const session = memoryStorage();
    const cookie = memoryCookie(
      `other_${CLIENT_ID_COOKIE_NAME}=44444444-4444-4444-8444-444444444444; ${CLIENT_ID_COOKIE_NAME}=${idB}; foo=bar`,
    );

    const store = createClientIdStore(() => local, undefined, {
      getSessionStorage: () => session,
      getCookie: cookie.get,
      setCookie: cookie.set,
    });

    expect(store.get()).toBe(idB);
    expect(local.data.get(CLIENT_ID_STORAGE_KEY)).toBe(idB);
    expect(session.data.get(CLIENT_ID_STORAGE_KEY)).toBe(idB);
    expect(cookie.set).not.toHaveBeenCalled();
  });

  it("recupera do sessionStorage quando localStorage e cookie falham/estão vazios e sincroniza", () => {
    const idC = "44444444-4444-4444-8444-444444444444";
    const local = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: "lixo" });
    const session = memoryStorage({ [CLIENT_ID_STORAGE_KEY]: idC });
    const cookie = memoryCookie(`${CLIENT_ID_COOKIE_NAME}=invalido`);

    const store = createClientIdStore(() => local, undefined, {
      getSessionStorage: () => session,
      getCookie: cookie.get,
      setCookie: cookie.set,
    });

    expect(store.get()).toBe(idC);
    expect(local.data.get(CLIENT_ID_STORAGE_KEY)).toBe(idC);
    expect(cookie.set).toHaveBeenCalledWith(formatClientIdCookie(idC));
    expect(session.setItem).not.toHaveBeenCalled();
  });

  it("cookie e sessionStorage que lançam exceção nunca quebram", () => {
    const store = createClientIdStore(
      () => ({
        getItem: () => {
          throw new Error("localStorage bloqueado");
        },
        setItem: () => {
          throw new Error("localStorage bloqueado");
        },
      }),
      undefined,
      {
        getSessionStorage: () => {
          throw new Error("sessionStorage bloqueado");
        },
        getCookie: () => {
          throw new Error("cookie bloqueado");
        },
        setCookie: () => {
          throw new Error("cookie bloqueado");
        },
      },
    );

    const id = store.get();
    expect(isUuid(id)).toBe(true);
    expect(store.get()).toBe(id);
  });

  it("lê e sincroniza document.cookie quando document existe no navegador", () => {
    const id = "55555555-5555-4555-8555-555555555555";
    let docCookie = `${CLIENT_ID_COOKIE_NAME}=${id}`;
    const docMock = {
      get cookie() {
        return docCookie;
      },
      set cookie(val: string) {
        docCookie = val;
      },
    };
    vi.stubGlobal("document", docMock);

    const local = memoryStorage();
    const store = createClientIdStore(() => local);
    expect(store.get()).toBe(id);
    expect(local.data.get(CLIENT_ID_STORAGE_KEY)).toBe(id);
  });
});
