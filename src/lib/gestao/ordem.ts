/**
 * Reordenação de listas (bebidas dentro de uma categoria, categorias): funções puras, usadas tanto
 * pelo arrastar quanto pelos botões "Subir" e "Descer" (o jeito sem arrastar, para teclado e leitor
 * de tela). Nunca alteram a lista recebida.
 */

/** Move o item de `de` para a posição `para` (as duas posições da lista atual). */
export function moverPara<T>(lista: readonly T[], de: number, para: number): T[] {
  const copia = [...lista];
  if (de < 0 || de >= copia.length) return copia;
  const destino = Math.min(Math.max(para, 0), copia.length - 1);
  if (destino === de) return copia;
  const [item] = copia.splice(de, 1);
  copia.splice(destino, 0, item);
  return copia;
}

/** Sobe (-1) ou desce (+1) um item pelo id. Id fora da lista ou já na ponta: a lista igual. */
export function moverUm(ids: readonly string[], id: string, direcao: -1 | 1): string[] {
  const de = ids.indexOf(id);
  if (de < 0) return [...ids];
  return moverPara(ids, de, de + direcao);
}

export function mesmaOrdem(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
