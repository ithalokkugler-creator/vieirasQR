/**
 * O contador do item "Pedidos" na barra do topo, visível em QUALQUER tela do painel (Mesas, Histórico,
 * Cardápio...): quem está editando o cardápio vê na hora que chegou pedido, mesmo sem olhar a fila.
 * Conta os pedidos que ainda esperam (status "pending"), os chamados abertos e as faltas abertas.
 */
export type ContadorDaBarra = {
  /** O número que aparece no selo. */
  total: number;
  /** O texto do item para o leitor de tela: "Pedidos, 2 novos, 1 chamado" (na barra, sem o "Pedidos,": o nome vira "Pedidos 2 novos, 1 chamado"). */
  rotulo: string;
};

export function contadorDaBarra(
  novos: number,
  chamados: number,
  faltas = 0,
): ContadorDaBarra | null {
  const total = novos + chamados + faltas;
  if (total <= 0) return null;
  const partes: string[] = [];
  if (novos > 0) partes.push(novos === 1 ? "1 novo" : `${novos} novos`);
  if (chamados > 0) partes.push(chamados === 1 ? "1 chamado" : `${chamados} chamados`);
  if (faltas > 0) partes.push(faltas === 1 ? "1 falta" : `${faltas} faltas`);
  return { total, rotulo: `Pedidos, ${partes.join(", ")}` };
}
