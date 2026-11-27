import { drinkImageUrl } from "@/lib/pedidos/catalogo";
import { horarioSchema, type Horario } from "./contratos";

/**
 * O cardápio na forma que as telas da gestão (G1 e G2) usam. Montagem pura (sem banco nem Next):
 * recebe as linhas lidas com a sessão do funcionário e devolve categorias com suas bebidas na ordem
 * do cliente, o endereço das fotos e a contagem de "sem foto".
 */

export type LinhaDeCategoria = {
  id: string;
  name: string;
  icon: string | null;
  sort_order: number;
};

export type LinhaDeBebida = {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  price_cents: number;
  image_thumb_path: string | null;
  image_full_path: string | null;
  image_credit: string | null;
  image_source_url: string | null;
  is_available: boolean;
  is_alcoholic: boolean;
  is_featured: boolean;
  sort_order: number;
};

export type BebidaDaGestao = {
  id: string;
  categoriaId: string;
  nome: string;
  descricao: string | null;
  precoCentavos: number;
  fotoMiniaturaUrl: string | null;
  fotoCheiaUrl: string | null;
  semFoto: boolean;
  creditoDaFoto: string | null;
  origemDaFoto: string | null;
  disponivel: boolean;
  contemAlcool: boolean;
  destaque: boolean;
};

export type CategoriaDaGestao = {
  id: string;
  nome: string;
  icone: string | null;
  bebidas: BebidaDaGestao[];
};

export type CardapioDaGestao = {
  categorias: CategoriaDaGestao[];
  /** Quantas bebidas não têm foto (o contador "2 bebidas sem foto" do topo). */
  bebidasSemFoto: number;
};

const porOrdem = <T extends { sort_order: number; name: string; id: string }>(a: T, b: T) =>
  a.sort_order - b.sort_order || a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id);

export function montarCardapioDaGestao(
  categorias: LinhaDeCategoria[],
  bebidas: LinhaDeBebida[],
  supabaseUrl: string | undefined,
): CardapioDaGestao {
  let semFoto = 0;
  const resultado = [...categorias].sort(porOrdem).map<CategoriaDaGestao>((c) => ({
    id: c.id,
    nome: c.name,
    icone: c.icon,
    bebidas: bebidas
      .filter((b) => b.category_id === c.id)
      .sort(porOrdem)
      .map<BebidaDaGestao>((b) => {
        const temFoto = b.image_thumb_path !== null;
        if (!temFoto) semFoto += 1;
        return {
          id: b.id,
          categoriaId: b.category_id,
          nome: b.name,
          descricao: b.description,
          precoCentavos: b.price_cents,
          fotoMiniaturaUrl: drinkImageUrl(b.image_thumb_path, supabaseUrl),
          fotoCheiaUrl: drinkImageUrl(b.image_full_path ?? b.image_thumb_path, supabaseUrl),
          semFoto: !temFoto,
          creditoDaFoto: b.image_credit,
          origemDaFoto: b.image_source_url,
          disponivel: b.is_available,
          contemAlcool: b.is_alcoholic,
          destaque: b.is_featured,
        };
      }),
  }));
  return { categorias: resultado, bebidasSemFoto: semFoto };
}

/** "2 bebidas sem foto" / "1 bebida sem foto" / nada quando todas têm foto. */
export function textoSemFoto(quantidade: number): string | null {
  if (quantidade <= 0) return null;
  return quantidade === 1 ? "1 bebida sem foto" : `${quantidade} bebidas sem foto`;
}

/** Lê o horário gravado no banco; formato fora do esperado vira "sem restrição" (nunca quebra a tela). */
export function lerHorario(valor: unknown): Horario | null {
  if (valor === null || valor === undefined) return null;
  const analise = horarioSchema.safeParse(valor);
  return analise.success ? analise.data : null;
}
