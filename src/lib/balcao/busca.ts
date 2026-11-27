/**
 * Busca de bebidas pelo nome (Esgotados e "Lançar pedido"): sem acento, sem diferença de maiúscula,
 * e todas as palavras digitadas precisam aparecer ("coca lat" acha "Coca-Cola lata 350 ml").
 */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function casaComBusca(nome: string, busca: string): boolean {
  const termos = normalizarBusca(busca).split(" ").filter(Boolean);
  if (termos.length === 0) return true;
  const alvo = normalizarBusca(nome);
  return termos.every((t) => alvo.includes(t));
}

/**
 * O que o Esc faz num campo de busca dentro de uma folha: com texto, só limpa o texto (a folha
 * fica aberta); com o campo vazio, fecha a folha. É a regra de tecla do campo de busca, igual em
 * todos os navegadores (o `type="search"` do Chrome já limpa sozinho, mas o Firefox não, e o
 * Chrome ainda impede o Esc de fechar a folha nesse primeiro toque).
 */
export function acaoDoEscNaBusca(texto: string): "limpar" | "fechar" {
  return texto === "" ? "fechar" : "limpar";
}
