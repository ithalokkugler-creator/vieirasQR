import { MESSAGES } from "@/lib/pedidos/mensagens";

/** QR inválido ou mesa desativada (C6). Sem token confiável, o atendente é a saída. */
export default function CodigoNaoReconhecido() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-client flex-col items-center justify-center gap-4 px-4 py-8 text-center">
      <h1 className="text-category text-fg">{MESSAGES.mesaInvalida}</h1>
    </main>
  );
}
