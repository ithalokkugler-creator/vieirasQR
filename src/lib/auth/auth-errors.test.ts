import { describe, expect, it } from "vitest";
import { LOGIN_ERROR_MESSAGES, messageForAuthError } from "./auth-errors";

describe("messageForAuthError", () => {
  it("credenciais erradas", () => {
    expect(
      messageForAuthError({
        name: "AuthApiError",
        status: 400,
        code: "invalid_credentials",
        message: "Invalid login credentials",
      }),
    ).toBe("E-mail ou senha incorretos.");
  });

  it("Supabase fora do ar vira mensagem de conexão", () => {
    const connection = "Não foi possível conectar. Confira a internet e tente de novo.";
    expect(
      messageForAuthError({ name: "AuthRetryableFetchError", status: 0, message: "fetch failed" }),
    ).toBe(connection);
    expect(messageForAuthError({ message: "TypeError: fetch failed" })).toBe(connection);
    expect(messageForAuthError({ status: 503 })).toBe(connection);
    expect(messageForAuthError({ message: "connect ECONNREFUSED 127.0.0.1:54321" })).toBe(
      connection,
    );
  });

  it("limite de tentativas e erro desconhecido", () => {
    expect(messageForAuthError({ status: 429, code: "over_request_rate_limit" })).toBe(
      LOGIN_ERROR_MESSAGES.tooManyAttempts,
    );
    expect(messageForAuthError({ status: 500, message: "boom" })).toBe(
      LOGIN_ERROR_MESSAGES.generic,
    );
    expect(messageForAuthError(null)).toBe(LOGIN_ERROR_MESSAGES.generic);
  });

  it("não vaza texto técnico do erro para a tela", () => {
    const text = messageForAuthError({ status: 500, message: "SELECT * FROM auth.users failed" });
    expect(text).not.toMatch(/SELECT|auth\.users/);
  });
});
