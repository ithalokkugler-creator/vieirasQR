import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next } from "next/font/google";
import Script from "next/script";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Atkinson Hyperlegible Next, variável (200 a 800), servida pelo próprio site.
// A reserva (system-ui etc.) está em --font-sans, em globals.css.
const atkinson = Atkinson_Hyperlegible_Next({
  subsets: ["latin", "latin-ext"],
  variable: "--font-atkinson",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "VieirasQR",
    template: "%s · VieirasQR",
  },
  description: "Pedidos de bebidas pelo celular, direto da mesa para o balcão.",
};

// Sem maximum-scale nem user-scalable: o zoom do navegador nunca é bloqueado.
// colorScheme gera <meta name="color-scheme" content="light dark">.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAFAF7" },
    { media: "(prefers-color-scheme: dark)", color: "#121210" },
  ],
};

// suppressHydrationWarning no <html>: no painel do balcão, um script antes da primeira pintura grava
// data-theme (o tema escolhido), e o React não deve estranhar esse atributo.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={atkinson.variable} suppressHydrationWarning>
      <body className="min-h-dvh bg-page text-fg antialiased">
        {children}
        {/* Tema escolhido no painel, aplicado antes da primeira pintura (só em /balcao e /dono). */}
        <Script
          id="vqr-tema"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </body>
    </html>
  );
}
