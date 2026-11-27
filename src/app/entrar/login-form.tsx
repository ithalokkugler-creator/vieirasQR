"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { TextField } from "@/components/ui/text-field";
import { signInAction, type LoginState } from "./actions";

const INITIAL_STATE: LoginState = {};

/** Formulário de entrada (S0). O botão fica travado e mostra "Entrando..." durante o envio. */
export function LoginForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(signInAction, INITIAL_STATE);

  return (
    <form action={formAction} noValidate className="space-y-5">
      {state.error && <Notice tone="danger">{state.error}</Notice>}

      {next && <input type="hidden" name="next" value={next} />}

      <TextField
        label="E-mail"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        defaultValue={state.email}
        error={state.fieldErrors?.email}
        disabled={pending}
      />
      <TextField
        label="Senha"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
        disabled={pending}
      />

      <Button type="submit" size="lg" fullWidth disabled={pending} aria-busy={pending}>
        {pending ? "Entrando..." : "Entrar"}
      </Button>
    </form>
  );
}
