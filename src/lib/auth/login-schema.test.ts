import { describe, expect, it } from "vitest";
import { LOGIN_MESSAGES, parseLoginForm } from "./login-schema";

const form = (values: Record<string, string>) => new Map(Object.entries(values));

describe("parseLoginForm", () => {
  it("aceita e-mail e senha válidos, normalizando o e-mail", () => {
    const result = parseLoginForm(form({ email: "  Dono@Vieiras.TEST ", password: "segredo123" }));
    expect(result).toEqual({
      success: true,
      data: { email: "dono@vieiras.test", password: "segredo123", next: undefined },
    });
  });

  it("não mexe na senha (espaços e maiúsculas contam)", () => {
    const result = parseLoginForm(form({ email: "a@b.co", password: "  Senha Com Espaço  " }));
    expect(result.success && result.data.password).toBe("  Senha Com Espaço  ");
  });

  it("repassa o next", () => {
    const result = parseLoginForm(form({ email: "a@b.co", password: "x", next: "/dono" }));
    expect(result.success && result.data.next).toBe("/dono");
  });

  it.each(["", "   ", "semarroba", "a@", "@b.com", "a b@c.com", "a@b"])(
    "recusa e-mail inválido: %j",
    (email) => {
      const result = parseLoginForm(form({ email, password: "x" }));
      expect(result).toEqual({
        success: false,
        fieldErrors: { email: LOGIN_MESSAGES.emailInvalid },
      });
    },
  );

  it("recusa e-mail longo demais", () => {
    const email = `${"a".repeat(250)}@b.com`;
    expect(parseLoginForm(form({ email, password: "x" })).success).toBe(false);
  });

  it("recusa senha vazia e senha absurdamente longa", () => {
    expect(parseLoginForm(form({ email: "a@b.co", password: "" }))).toEqual({
      success: false,
      fieldErrors: { password: LOGIN_MESSAGES.passwordRequired },
    });
    expect(parseLoginForm(form({ email: "a@b.co", password: "x".repeat(201) })).success).toBe(
      false,
    );
  });

  it("aponta os dois campos quando os dois estão errados", () => {
    expect(parseLoginForm(form({}))).toEqual({
      success: false,
      fieldErrors: {
        email: LOGIN_MESSAGES.emailInvalid,
        password: LOGIN_MESSAGES.passwordRequired,
      },
    });
  });

  it("trata campo que não é texto (arquivo, por exemplo) como vazio", () => {
    const withFile = { get: (name: string) => (name === "email" ? new Blob(["x"]) : "senha") };
    expect(parseLoginForm(withFile)).toEqual({
      success: false,
      fieldErrors: { email: LOGIN_MESSAGES.emailInvalid },
    });
  });
});
