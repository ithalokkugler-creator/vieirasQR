import { buttonClasses } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { MESSAGES } from "@/lib/pedidos/mensagens";
import { ChamarAtendente } from "./chamar-atendente";
import { CLIENT_ROOT_ID } from "./ids";

/**
 * Falha ao ler do banco: mensagem amigável e um "Tentar de novo" (recarrega o mesmo endereço). Com o
 * token da mesa, oferece também "Chamar atendente" (a saída humana está em toda tela de erro).
 */
export function ErroCarregar({ href, token }: { href: string; token?: string }) {
  return (
    <main id={CLIENT_ROOT_ID} className="mx-auto w-full max-w-client space-y-4 px-4 py-8">
      <Notice tone="danger">{MESSAGES.falhaAoCarregar}</Notice>
      {/* <a> comum de propósito: recarrega a página inteira, que é o que "tentar de novo" precisa */}
      <a href={href} className={buttonClasses({ size: "lg", fullWidth: true })}>
        Tentar de novo
      </a>
      {token && <ChamarAtendente token={token} variant="link" />}
    </main>
  );
}
