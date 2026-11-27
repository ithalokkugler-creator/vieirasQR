export const LOGIN_ERROR_MESSAGES = {
  invalidCredentials: "E-mail ou senha incorretos.",
  connection: "Não foi possível conectar. Confira a internet e tente de novo.",
  disabled: "Sua conta está desativada. Fale com o dono do restaurante.",
  tooManyAttempts: "Muitas tentativas. Espere um pouco e tente de novo.",
  generic: "Não foi possível entrar agora. Tente de novo.",
} as const;

type AuthErrorLike = {
  name?: string;
  message?: string;
  status?: number;
  code?: string;
} | null;

/** Traduz o erro do Supabase Auth para uma mensagem em português simples. */
export function messageForAuthError(error: AuthErrorLike): string {
  if (!error) return LOGIN_ERROR_MESSAGES.generic;

  // Rede fora do ar, servidor recusando conexão, timeout: o supabase-js marca como "retryable".
  if (
    error.name === "AuthRetryableFetchError" ||
    error.status === 0 ||
    error.status === 502 ||
    error.status === 503 ||
    error.status === 504 ||
    /fetch failed|failed to fetch|network|econnrefused/i.test(error.message ?? "")
  ) {
    return LOGIN_ERROR_MESSAGES.connection;
  }
  if (error.code === "invalid_credentials" || error.status === 400 || error.status === 401) {
    return LOGIN_ERROR_MESSAGES.invalidCredentials;
  }
  if (error.status === 429 || error.code === "over_request_rate_limit") {
    return LOGIN_ERROR_MESSAGES.tooManyAttempts;
  }
  return LOGIN_ERROR_MESSAGES.generic;
}
