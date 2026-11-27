/**
 * Página "Não reconhecemos este código" que o proxy devolve com status 404 de verdade quando o
 * endereço /m/<token>... traz um token que nem tem o formato de um QR de mesa (12 caracteres do
 * alfabeto do qr_token). Mesmo motivo e mesmo jeito de forbidden-html.ts: com Cache Components a
 * página do cardápio começa a responder com 200 (o shell sai antes de qualquer checagem em tempo
 * de requisição) e o proxy ignora o `status` em NextResponse.rewrite, então um 404 de verdade só
 * sai daqui.
 *
 * Limite conhecido: um token com o formato certo que não existe (ou mesa desativada) exige consulta
 * ao banco e não cabe no proxy (que deve ser rápido). Esse caso mostra a mesma tela pela página
 * do cardápio (notFound() + not-found.tsx), mas com status 200 e <meta robots noindex>.
 *
 * Autocontida (sem CSS do app): fonte do sistema e as cores dos dois temas (preparação, 9.1).
 */
export const CODIGO_INVALIDO_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex, nofollow">
<title>Código não reconhecido · VieirasQR</title>
<style>
  :root { color-scheme: light dark; --bg: #FAFAF7; --text: #1B1B18; }
  @media (prefers-color-scheme: dark) { :root { --bg: #121210; --text: #F4F3EE; } }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 16px; box-sizing: border-box;
    background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; line-height: 1.45; }
  main { max-width: 30rem; text-align: center; }
  h1 { font-size: 1.5rem; line-height: 1.2; font-weight: 800; margin: 0; }
</style>
</head>
<body>
<main>
<h1>Não reconhecemos este código. Chame um atendente, por favor.</h1>
</main>
</body>
</html>
`;
