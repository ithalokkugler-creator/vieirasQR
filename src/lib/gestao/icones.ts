import type { ICONES_CATEGORIA } from "./contratos";

/** Os nomes dos ícones de categoria (os que o banco aceita), em português simples, para a lista da tela. */
export const ROTULOS_DE_ICONE: Record<(typeof ICONES_CATEGORIA)[number], string> = {
  beer: "Cerveja (garrafa)",
  tap: "Chope (caneca)",
  cocktail: "Drink (taça)",
  shot: "Dose",
  wine: "Vinho",
  soda: "Refrigerante (lata)",
  juice: "Suco (copo)",
  water: "Água (gota)",
  coffee: "Café (xícara)",
  energy: "Energético (lata)",
  other: "Outro (copo)",
};
