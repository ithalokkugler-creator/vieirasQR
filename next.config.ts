import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  // /gestao não tem tela própria: vai direto ao cardápio (G1). Aqui, e não num redirect() da página, porque as
  // páginas de /gestao moram na casca do balcão, que só mostra a página depois do turno iniciado (S0): um
  // redirect() dentro da página só aconteceria depois do clique em "Iniciar turno".
  async redirects() {
    return [{ source: "/gestao", destination: "/gestao/cardapio", permanent: false }];
  },
  // Só a prévia local (npm run previa) define PREVIA_CONTROLE_URL: leva /__previa à página de controle
  // do servidor simulado. Em produção a variável não existe e a lista fica vazia.
  async rewrites() {
    const controle = process.env.PREVIA_CONTROLE_URL;
    if (!controle) return [];
    return [
      { source: "/__previa", destination: `${controle}/__previa` },
      { source: "/__previa/:path*", destination: `${controle}/__previa/:path*` },
    ];
  },
  // Só a prévia com --rede define PREVIA_REDE_IP: o celular na rede de casa abre o app pelo IP do computador.
  allowedDevOrigins: process.env.PREVIA_REDE_IP ? [process.env.PREVIA_REDE_IP] : undefined,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
