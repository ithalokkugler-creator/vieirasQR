/**
 * Página "Acesso negado" que o proxy devolve com status 403 quando um funcionário abre uma área de dono.
 *
 * Por que HTML direto e não uma rota do app: com Cache Components, uma página começa a responder com
 * status 200 (o shell estático sai antes de qualquer checagem em tempo de requisição), e o proxy do
 * Next ignora o `status` em NextResponse.rewrite. Responder daqui é o único jeito de entregar um
 * 403 de verdade, e sem passar pelo cache de páginas estáticas. A página dentro do app (componente
 * AccessDenied) continua existindo como segunda checagem.
 *
 * Fica autocontida (sem CSS do app): fonte do sistema e as cores do tema claro/escuro da preparação (9.1).
 */
export const FORBIDDEN_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex, nofollow">
<title>Acesso negado · VieirasQR</title>
<style>
  :root { color-scheme: light dark; --bg: #FAFAF7; --text: #1B1B18; --muted: #55554E; --border: #8C8B82; --surface: #FFFFFF; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #121210; --text: #F4F3EE; --muted: #B8B7AE; --border: #7D7C74; --surface: #1D1D1A; }
  }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 16px; box-sizing: border-box;
    background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; line-height: 1.45; }
  main { max-width: 30rem; text-align: center; }
  h1 { font-size: 1.5rem; line-height: 1.2; font-weight: 800; margin: 0 0 16px; }
  p { font-size: 1.125rem; color: var(--muted); margin: 0 0 24px; }
  a { display: inline-flex; align-items: center; justify-content: center; min-height: 3.5rem; padding: 0 24px; box-sizing: border-box;
    border: 2px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--text);
    font-size: 1.125rem; font-weight: 700; text-decoration: none; }
  a:focus-visible { outline: 3px solid var(--text); outline-offset: 2px; }
</style>
</head>
<body>
<main>
<h1>Acesso negado</h1>
<p>Esta área é só do dono do restaurante. Se você precisa dela, fale com o dono.</p>
<a href="/balcao">Voltar ao painel</a>
</main>
</body>
</html>
`;
