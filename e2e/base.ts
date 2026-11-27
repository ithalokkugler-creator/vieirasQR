import {
  expect,
  test as base,
  type BrowserContext,
  type ConsoleMessage,
  type Page,
} from "@playwright/test";

/**
 * `test` dos testes ponta a ponta, com uma vigilância automática: se QUALQUER página do teste lançar
 * um erro não tratado (`pageerror`) ou escrever `console.error` (inclui os avisos de hidratação do
 * React), o teste falha no final. As telas do cliente e do balcão não podem gerar nenhum.
 *
 * Ficam de fora dois ruídos, de propósito, porque os testes os provocam: "Failed to load resource" de
 * uma chamada nossa (`/api/...`) ou do Supabase local (porta 54321), que o Chrome escreve para toda
 * resposta 4xx ou 5xx (recusas 409), e qualquer linha com "net::ERR_INTERNET_DISCONNECTED", que é o
 * modo avião do teste (`context.setOffline`; vale também para o WebSocket do tempo real). O que importa nesses casos é a tela, conferida à parte. Falha de arquivo do
 * próprio site (`/_next/...`, imagem, fonte) continua contando.
 *
 * Um teste que espera um erro de verdade chama `vigia.permitir(/texto/)`. Uma página aberta num contexto
 * criado dentro do teste (`browser.newContext`) entra na vigilância com `vigia.observar(contexto)`.
 */
export type Vigia = {
  /** Os erros vistos até agora (texto de cada um). */
  erros: string[];
  /** Passa a vigiar todas as páginas deste contexto (as que já existem e as futuras). */
  observar(contexto: BrowserContext): void;
  /** Aceita um erro esperado neste teste. */
  permitir(padrao: RegExp): void;
};

const URL_DE_CHAMADA_NOSSA = /\/api\/|:54321\//;

function ruidoDeRede(mensagem: ConsoleMessage): boolean {
  const texto = mensagem.text();
  if (/net::ERR_INTERNET_DISCONNECTED/.test(texto)) return true; // o modo avião do teste
  return (
    /^Failed to load resource/.test(texto) && URL_DE_CHAMADA_NOSSA.test(mensagem.location().url)
  );
}

export const test = base.extend<{ vigia: Vigia }>({
  vigia: [
    async ({ context }, use) => {
      const erros: string[] = [];
      const permitidos: RegExp[] = [];
      const registrar = (texto: string) => {
        if (!permitidos.some((p) => p.test(texto))) erros.push(texto);
      };
      const olhar = (page: Page) => {
        page.on("pageerror", (e) => registrar(`pageerror: ${e.message}`));
        page.on("console", (m) => {
          if (m.type() === "error" && !ruidoDeRede(m)) {
            const url = m.location().url;
            registrar(`console: ${m.text()}${url ? ` (${url})` : ""}`);
          }
        });
      };
      const observados = new Set<BrowserContext>();
      const observar = (contexto: BrowserContext) => {
        if (observados.has(contexto)) return;
        observados.add(contexto);
        contexto.pages().forEach(olhar);
        contexto.on("page", olhar);
      };
      observar(context);

      await use({ erros, observar, permitir: (padrao) => permitidos.push(padrao) });

      expect(erros, "erros de console ou de página que não deveriam existir").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
