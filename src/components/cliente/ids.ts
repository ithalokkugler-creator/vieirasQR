/**
 * Ids compartilhados entre componentes de servidor e de navegador. Ficam num arquivo SEM "use client":
 * um valor exportado de um módulo "use client" não pode ser lido pelo servidor.
 */

/** Contêiner que vira inerte atrás da folha (a coluna do cliente). */
export const CLIENT_ROOT_ID = "conteudo-cliente";

/** Id da seção de cada categoria na página (a faixa de categorias rola até ele). */
export const categorySectionId = (id: string) => `cat-${id}`;
