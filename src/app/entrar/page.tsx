import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { LOGIN_ERROR_MESSAGES } from "@/lib/auth/auth-errors";
import { safeNextPath } from "@/lib/auth/redirect";
import { getSessionState } from "@/lib/auth/session";
import { Notice } from "@/components/ui/notice";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Entrar",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default function EntrarPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-client flex-col justify-center gap-8 px-4 py-8">
      <header className="space-y-1">
        <p className="text-body font-bold text-muted">VieirasQR</p>
        <h1 className="text-table text-fg">Entrar</h1>
        <p className="text-body text-muted">Acesso da equipe do restaurante.</p>
      </header>

      {/* Lê cookies e a URL: só em tempo de requisição, atrás do Suspense (Cache Components). */}
      <Suspense fallback={<FormSkeleton />}>
        <EntrarContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function EntrarContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(first(params.next), "");
  const state = await getSessionState();

  // Quem já está logado vai direto para onde queria ir (ou para /balcao).
  if (state.status === "ok") redirect(safeNextPath(next || undefined));

  const disabled =
    first(params.motivo) === "desativada" ||
    state.status === "inactive" ||
    state.status === "no-profile";
  const connection = first(params.erro) === "conexao";

  return (
    <div className="space-y-5">
      {disabled && <Notice tone="warning">{LOGIN_ERROR_MESSAGES.disabled}</Notice>}
      {connection && <Notice tone="danger">{LOGIN_ERROR_MESSAGES.connection}</Notice>}
      <LoginForm next={next || undefined} />
      <p className="text-desc text-muted">
        Não há cadastro aqui: as contas são criadas pelo dono do restaurante.
      </p>
    </div>
  );
}

function FormSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-5">
      <div className="h-24 animate-pulse rounded-control bg-surface-2" />
      <div className="h-24 animate-pulse rounded-control bg-surface-2" />
      <div className="h-btn-lg rounded-control bg-surface-2" />
    </div>
  );
}
