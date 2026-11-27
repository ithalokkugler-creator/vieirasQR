/**
 * Etiqueta do cache do cardápio de um restaurante.
 *
 * `getMenu` (src/lib/pedidos/cardapio.ts) marca o que guarda com esta etiqueta. A ETAPA 4 (gestão do
 * cardápio) deve chamar `updateTag(menuTag(restaurantId))` em TODA Server Action que muda o que o
 * cliente vê: bebida (nome, preço, descrição, foto, "Esgotado", arquivar), categoria (nome, ordem,
 * ativa) e aviso ou taxa de serviço do restaurante. Assim o próximo cliente já enxerga a mudança.
 */
export function menuTag(restaurantId: string): string {
  return `menu:${restaurantId}`;
}
