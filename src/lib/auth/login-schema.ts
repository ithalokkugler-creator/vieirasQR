import { z } from "zod";

export const LOGIN_MESSAGES = {
  emailInvalid: "Informe um e-mail válido.",
  passwordRequired: "Informe a senha.",
} as const;

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .max(254, LOGIN_MESSAGES.emailInvalid)
    .pipe(z.email(LOGIN_MESSAGES.emailInvalid))
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(1, LOGIN_MESSAGES.passwordRequired)
    .max(200, LOGIN_MESSAGES.passwordRequired),
  next: z.string().optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type LoginFieldErrors = Partial<Record<"email" | "password", string>>;

export type LoginParseResult =
  { success: true; data: LoginInput } | { success: false; fieldErrors: LoginFieldErrors };

/** Valida o formulário de entrada. Campo ausente ou que não seja texto conta como vazio. */
export function parseLoginForm(form: { get(name: string): unknown }): LoginParseResult {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };

  const result = loginSchema.safeParse({
    email: text("email"),
    password: text("password"),
    next: text("next") || undefined,
  });
  if (result.success) return { success: true, data: result.data };

  const fieldErrors: LoginFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if ((field === "email" || field === "password") && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }
  return { success: false, fieldErrors };
}
