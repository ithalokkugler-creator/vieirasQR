/**
 * Tabela dos tokens de cor (preparação, seção 9.1), usada pela vitrine /dev/design
 * e conferida contra src/styles/tokens.css por design-tokens.test.ts.
 * A fonte de verdade das cores em produção é o CSS; esta lista existe para mostrar e para testar.
 */
export type ColorToken = {
  /** Variável CSS, ex.: "--primary" */
  cssVar: string;
  /** Sufixo dos utilitários Tailwind, ex.: "primary" -> bg-primary / text-primary */
  utility: string;
  usage: string;
  light: string;
  dark: string;
  /** Variável CSS do texto que vai por cima deste fundo (para a vitrine e o teste de contraste) */
  textOn?: string;
  /** Este token é só um apelido de outro (ex.: entregue = primary) */
  aliasOf?: string;
};

export type TokenGroup = { title: string; tokens: ColorToken[] };

export const TOKEN_GROUPS: TokenGroup[] = [
  {
    title: "Superfícies e texto",
    tokens: [
      {
        cssVar: "--bg",
        utility: "page",
        usage: "Fundo da página",
        light: "#FAFAF7",
        dark: "#121210",
        textOn: "--text",
      },
      {
        cssVar: "--surface",
        utility: "surface",
        usage: "Cartões",
        light: "#FFFFFF",
        dark: "#1D1D1A",
        textOn: "--text",
      },
      {
        cssVar: "--surface-2",
        utility: "surface-2",
        usage: "Fundo de foto, campos, áreas secundárias",
        light: "#F1F0EA",
        dark: "#292925",
        textOn: "--text",
      },
      {
        cssVar: "--text",
        utility: "fg",
        usage: "Texto principal",
        light: "#1B1B18",
        dark: "#F4F3EE",
      },
      {
        cssVar: "--text-muted",
        utility: "muted",
        usage: "Descrições",
        light: "#55554E",
        dark: "#B8B7AE",
      },
      {
        cssVar: "--border",
        utility: "line",
        usage: "Divisórias decorativas",
        light: "#D6D5CC",
        dark: "#3B3B36",
      },
      {
        cssVar: "--border-strong",
        utility: "line-strong",
        usage: "Contorno de botões e campos",
        light: "#8C8B82",
        dark: "#7D7C74",
      },
    ],
  },
  {
    title: "Ação, erro e aviso",
    tokens: [
      {
        cssVar: "--primary",
        utility: "primary",
        usage: "Botão principal, selecionado",
        light: "#0B6B50",
        dark: "#3DD9A0",
        textOn: "--on-primary",
      },
      {
        cssVar: "--on-primary",
        utility: "on-primary",
        usage: "Texto sobre --primary",
        light: "#FFFFFF",
        dark: "#04261B",
      },
      {
        cssVar: "--primary-soft",
        utility: "primary-soft",
        usage: "Fundo do cartão já adicionado",
        light: "#DDF3EA",
        dark: "#12382C",
        textOn: "--on-primary-soft",
      },
      {
        cssVar: "--on-primary-soft",
        utility: "on-primary-soft",
        usage: "Texto sobre --primary-soft",
        light: "#0B6B50",
        dark: "#7CE8BF",
      },
      {
        cssVar: "--danger",
        utility: "danger",
        usage: "Erros, cancelar",
        light: "#B3261E",
        dark: "#FF8A80",
        textOn: "--on-danger",
      },
      {
        cssVar: "--on-danger",
        utility: "on-danger",
        usage: "Texto sobre --danger",
        light: "#FFFFFF",
        dark: "#3B0A06",
      },
      {
        cssVar: "--warning-bg",
        utility: "warning",
        usage: "Avisos, observação do cliente",
        light: "#FFF1CC",
        dark: "#3A2E0A",
        textOn: "--warning-text",
      },
      {
        cssVar: "--warning-text",
        utility: "on-warning",
        usage: "Texto sobre --warning-bg",
        light: "#6B4400",
        dark: "#FFD877",
      },
    ],
  },
  {
    title: "Estados no painel do balcão",
    tokens: [
      {
        cssVar: "--state-new",
        utility: "state-new",
        usage: "Novo",
        light: "#C2410C",
        dark: "#FB923C",
        textOn: "--on-state-new",
      },
      {
        cssVar: "--on-state-new",
        utility: "on-state-new",
        usage: "Texto sobre Novo",
        light: "#FFFFFF",
        dark: "#1D1D1A",
      },
      {
        cssVar: "--state-prep",
        utility: "state-prep",
        usage: "Em preparo",
        light: "#1D4ED8",
        dark: "#7AA2FF",
        textOn: "--on-state-prep",
      },
      {
        cssVar: "--on-state-prep",
        utility: "on-state-prep",
        usage: "Texto sobre Em preparo",
        light: "#FFFFFF",
        dark: "#1D1D1A",
      },
      {
        cssVar: "--state-attention",
        utility: "state-attention",
        usage: "Atenção (espera de 3 a 6 min). Valor escolhido na implementação",
        light: "#FACC15",
        dark: "#FFD877",
        textOn: "--on-state-attention",
      },
      {
        cssVar: "--on-state-attention",
        utility: "on-state-attention",
        usage: "Texto sobre Atenção",
        light: "#1B1B18",
        dark: "#1D1D1A",
      },
      {
        cssVar: "--state-delivered",
        utility: "state-delivered",
        usage: "Entregue (igual a --primary)",
        light: "#0B6B50",
        dark: "#3DD9A0",
        textOn: "--on-state-delivered",
        aliasOf: "--primary",
      },
      {
        cssVar: "--on-state-delivered",
        utility: "on-state-delivered",
        usage: "Texto sobre Entregue",
        light: "#FFFFFF",
        dark: "#04261B",
        aliasOf: "--on-primary",
      },
      {
        cssVar: "--state-late",
        utility: "state-late",
        usage: "Atrasado (igual a --danger)",
        light: "#B3261E",
        dark: "#FF8A80",
        textOn: "--on-state-late",
        aliasOf: "--danger",
      },
      {
        cssVar: "--on-state-late",
        utility: "on-state-late",
        usage: "Texto sobre Atrasado",
        light: "#FFFFFF",
        dark: "#3B0A06",
        aliasOf: "--on-danger",
      },
      {
        cssVar: "--state-call",
        utility: "state-call",
        usage: "Chamando atendente",
        light: "#6D28D9",
        dark: "#B79CFF",
        textOn: "--on-state-call",
      },
      {
        cssVar: "--on-state-call",
        utility: "on-state-call",
        usage: "Texto sobre Chamando atendente",
        light: "#FFFFFF",
        dark: "#1D1D1A",
      },
    ],
  },
];

export const ALL_TOKENS: ColorToken[] = TOKEN_GROUPS.flatMap((g) => g.tokens);

/** Pares texto/fundo que precisam passar na WCAG (mínimo 4,5:1 para texto comum, 3:1 para contorno). */
export const CONTRAST_PAIRS: Array<{ fg: string; bg: string; min: number; note: string }> = [
  { fg: "--text", bg: "--surface", min: 4.5, note: "Texto principal em cartão" },
  { fg: "--text", bg: "--bg", min: 4.5, note: "Texto principal na página" },
  { fg: "--text", bg: "--surface-2", min: 4.5, note: "Texto em área secundária" },
  { fg: "--text-muted", bg: "--surface", min: 4.5, note: "Descrição em cartão" },
  { fg: "--text-muted", bg: "--bg", min: 4.5, note: "Descrição na página" },
  { fg: "--text-muted", bg: "--surface-2", min: 4.5, note: "Descrição em área secundária" },
  { fg: "--border-strong", bg: "--surface", min: 3, note: "Contorno de botão e campo (não texto)" },
  { fg: "--on-primary", bg: "--primary", min: 4.5, note: "Botão principal" },
  { fg: "--on-primary-soft", bg: "--primary-soft", min: 4.5, note: "Cartão já adicionado" },
  { fg: "--text", bg: "--primary-soft", min: 4.5, note: "Nome da bebida no cartão adicionado" },
  { fg: "--on-danger", bg: "--danger", min: 4.5, note: "Botão de erro/cancelar" },
  { fg: "--danger", bg: "--surface", min: 4.5, note: "Mensagem de erro em cartão" },
  { fg: "--warning-text", bg: "--warning-bg", min: 4.5, note: "Faixa de aviso" },
  { fg: "--on-state-new", bg: "--state-new", min: 4.5, note: "Estado Novo" },
  { fg: "--on-state-prep", bg: "--state-prep", min: 4.5, note: "Estado Em preparo" },
  { fg: "--on-state-attention", bg: "--state-attention", min: 4.5, note: "Estado Atenção" },
  { fg: "--on-state-delivered", bg: "--state-delivered", min: 4.5, note: "Estado Entregue" },
  { fg: "--on-state-late", bg: "--state-late", min: 4.5, note: "Estado Atrasado" },
  { fg: "--on-state-call", bg: "--state-call", min: 4.5, note: "Estado Chamando atendente" },
];
