import { describe, expect, it } from "vitest";
import { EnvError, parsePublicEnv, parseSecretKey } from "./env";

const valid = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
};

describe("parsePublicEnv", () => {
  it("lê as variáveis válidas", () => {
    expect(parsePublicEnv(valid)).toEqual({
      supabaseUrl: "http://127.0.0.1:54321",
      supabasePublishableKey: "sb_publishable_x",
    });
  });

  it("dá erro claro, em português, com o nome da variável que falta", () => {
    expect(() => parsePublicEnv({ ...valid, NEXT_PUBLIC_SUPABASE_URL: undefined })).toThrow(
      /Falta a variável de ambiente NEXT_PUBLIC_SUPABASE_URL/,
    );
    expect(() => parsePublicEnv({ ...valid, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "  " })).toThrow(
      /Falta a variável de ambiente NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/,
    );
    expect(() => parsePublicEnv({})).toThrow(EnvError);
    expect(() => parsePublicEnv({})).toThrow(/\.env\.example/);
  });

  it("recusa URL inválida ou de outro protocolo", () => {
    expect(() => parsePublicEnv({ ...valid, NEXT_PUBLIC_SUPABASE_URL: "127.0.0.1:54321" })).toThrow(
      /não é um endereço válido/,
    );
    expect(() => parsePublicEnv({ ...valid, NEXT_PUBLIC_SUPABASE_URL: "ftp://x.com" })).toThrow(
      EnvError,
    );
  });
});

describe("parseSecretKey", () => {
  it("lê a chave secret", () => {
    expect(parseSecretKey({ SUPABASE_SECRET_KEY: "sb_secret_x" })).toBe("sb_secret_x");
  });
  it("dá erro claro quando falta", () => {
    expect(() => parseSecretKey({})).toThrow(/Falta a variável de ambiente SUPABASE_SECRET_KEY/);
  });
});
