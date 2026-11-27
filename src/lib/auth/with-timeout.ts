/**
 * Tempo máximo que o proxy e a camada de sessão esperam pelo Supabase.
 *
 * Por que existe: com o Supabase fora do ar e um cookie de sessão vencido, o supabase-js tenta renovar
 * o token repetindo a chamada com espera crescente por até ~30 s. Sem limite, a página ficaria
 * pendurada esse tempo todo. Estourado o limite, tratamos como "não consegui confirmar a sessão".
 */
export const AUTH_TIMEOUT_MS = 3000;

export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Tempo esgotado (${ms} ms)`);
    this.name = "TimeoutError";
  }
}

export function withTimeout<T>(promise: PromiseLike<T>, ms: number = AUTH_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
