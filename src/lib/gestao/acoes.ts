import { z } from "zod";
import type { AcaoFalha, AcaoOk, ResultadoAcao } from "@/lib/balcao/acoes";
import { FORMAS_DE_MESA, horarioSchema, ICONES_CATEGORIA, type RecusaGestao } from "./contratos";
import { apagarFotosAntigas, caminhosPertencem, type ArmazenamentoLike } from "./foto";
import {
  MENSAGENS_GESTAO,
  MENSAGENS_SUCESSO,
  mensagemDaRecusa,
  recusaPedeRebusca,
  type Contexto,
} from "./mensagens";
import type { GestaoService } from "./servico";

export type { AcaoFalha, AcaoOk, ResultadoAcao };

/**
 * Lógica das ações da gestão, SEM Next: cada função recebe o serviço (e, para a foto, o Storage) já
 * montado e devolve um `ResultadoAcao` tipado com a mensagem pronta para a tela, no mesmo padrão de
 * src/lib/balcao/acoes.ts. As Server Actions de verdade (src/app/(painel)/gestao/actions.ts) só
 * fazem: exigir funcionário (ou dono), validar a entrada com os schemas daqui, montar o cliente do
 * usuário, chamar uma destas funções e, quando algo do cardápio mudou, `updateTag(menuTag(...))`.
 *
 * Os limites de negócio (40 caracteres etc.) ficam só no banco; o Zod daqui confere forma e tipo e
 * põe tetos largos contra corpo enorme. Assim a frase de erro de cada limite vem de um lugar só.
 */

// ---------------------------------------------------------------------------------------
// Entrada das ações (validada com Zod no servidor: a tela nunca é confiável)
// ---------------------------------------------------------------------------------------
const uuid = z.guid();
const texto = (max: number) => z.string().max(max);
/** Teto largo: o limite de verdade (e a frase) é do banco. */
const textoCurto = texto(200);

export const entradaCriarCategoria = z.object({
  nome: textoCurto,
  icone: z.enum(ICONES_CATEGORIA).nullable().optional(),
});
export const entradaEditarCategoria = z.object({
  id: uuid,
  nome: textoCurto,
  icone: z.enum(ICONES_CATEGORIA).nullable().optional(),
});
export const entradaIdDaCategoria = z.object({ id: uuid });
export const entradaOrdemDasCategorias = z.object({ ids: z.array(uuid).max(200) });

const camposDaBebida = {
  categoriaId: uuid,
  nome: textoCurto,
  descricao: textoCurto.nullable().optional(),
  precoCentavos: z.number().int().min(-1).max(2_000_000_000),
  contemAlcool: z.boolean(),
  destaque: z.boolean(),
  disponivel: z.boolean(),
  creditoDaFoto: texto(1000).nullable().optional(),
  origemDaFoto: texto(2000).nullable().optional(),
};
export const entradaCriarBebida = z.object(camposDaBebida);
export const entradaEditarBebida = z.object({ id: uuid, ...camposDaBebida });
export const entradaIdDaBebida = z.object({ id: uuid });
export const entradaOrdemDasBebidas = z.object({
  categoriaId: uuid,
  ids: z.array(uuid).max(500),
});
export const entradaDisponibilidade = z.object({ id: uuid, disponivel: z.boolean() });
export const entradaDefinirFoto = z.object({
  id: uuid,
  miniatura: texto(300),
  cheia: texto(300),
});

export const entradaAviso = z.object({ texto: texto(1000).nullable(), ativo: z.boolean() });

export const entradaCriarMesa = z.object({
  lugares: z.number().int().min(0).max(1000).optional(),
  formato: z.enum(FORMAS_DE_MESA).optional(),
});
export const entradaLugares = z.object({
  mesaId: uuid,
  lugares: z.number().int().min(-1).max(1000),
});
export const entradaAtivarMesa = z.object({ mesaId: uuid, ativa: z.boolean() });
export const entradaIdDaMesa = z.object({ mesaId: uuid });
export const entradaAceitarPedidos = z.object({ aceitar: z.boolean() });
/** Nulo = sem restrição de horário (sempre aberto). */
export const entradaHorario = z.object({ horario: horarioSchema.nullable() });

// ---------------------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------------------
export function falhaInterna(): AcaoFalha {
  return {
    ok: false,
    codigo: "erro_interno",
    mensagem: MENSAGENS_GESTAO.falhaInterna,
    rebuscar: false,
  };
}

export function falhaDeEntrada(): AcaoFalha {
  return {
    ok: false,
    codigo: "entrada_invalida",
    mensagem: MENSAGENS_GESTAO.entradaInvalida,
    rebuscar: true,
  };
}

/** Foto que o navegador nem deveria ter mandado (tipo, tamanho): frase própria, sem ir ao banco. */
export function falhaDeFoto(motivo: "tamanho" | "tipo"): AcaoFalha {
  return {
    ok: false,
    codigo: motivo === "tamanho" ? "foto_grande" : "foto_tipo",
    mensagem:
      motivo === "tamanho" ? MENSAGENS_GESTAO.fotoMuitoGrande : MENSAGENS_GESTAO.fotoTipoInvalido,
    rebuscar: false,
  };
}

function falhaDeRecusa(recusa: RecusaGestao, contexto: Contexto): AcaoFalha {
  const falha: AcaoFalha = {
    ok: false,
    codigo: recusa.code,
    mensagem: mensagemDaRecusa(recusa, contexto),
    rebuscar: recusaPedeRebusca(recusa.code),
  };
  if (recusa.code === "sem_permissao") falha.sessaoEncerrada = true;
  return falha;
}

const ok = <D = undefined>(mensagem: string | null, mudou: boolean, dados?: D): AcaoOk<D> => ({
  ok: true,
  mensagem,
  mudou,
  dados: dados as D,
});

/** Qualquer coisa que a função lance (erro interno do serviço, rede) vira a mensagem genérica. */
async function protegido<D>(fn: () => Promise<ResultadoAcao<D>>): Promise<ResultadoAcao<D>> {
  try {
    return await fn();
  } catch {
    // O detalhe já foi para o log do servidor (servico.ts); a tela só recebe o texto geral.
    return falhaInterna();
  }
}

type Entrada<S extends z.ZodType> = z.infer<S>;

function dadosDaBebida(e: Entrada<typeof entradaCriarBebida>) {
  return {
    categoryId: e.categoriaId,
    name: e.nome,
    description: e.descricao ?? null,
    priceCents: e.precoCentavos,
    isAlcoholic: e.contemAlcool,
    isFeatured: e.destaque,
    isAvailable: e.disponivel,
    imageCredit: e.creditoDaFoto ?? null,
    imageSourceUrl: e.origemDaFoto ?? null,
  };
}

// ---------------------------------------------------------------------------------------
// Categorias
// ---------------------------------------------------------------------------------------
export function criarCategoria(service: GestaoService, e: Entrada<typeof entradaCriarCategoria>) {
  return protegido<{ id: string; nome: string }>(async () => {
    const r = await service.createCategory(e.nome, e.icone ?? null);
    if (!r.ok) return falhaDeRecusa(r, "categoria");
    return ok(MENSAGENS_SUCESSO.categoriaCriada(r.name), true, { id: r.id, nome: r.name });
  });
}

export function editarCategoria(service: GestaoService, e: Entrada<typeof entradaEditarCategoria>) {
  return protegido(async () => {
    const r = await service.updateCategory(e.id, e.nome, e.icone ?? null);
    if (!r.ok) return falhaDeRecusa(r, "categoria");
    return ok(MENSAGENS_SUCESSO.categoriaSalva(r.name), r.changed);
  });
}

export function ordenarCategorias(
  service: GestaoService,
  e: Entrada<typeof entradaOrdemDasCategorias>,
) {
  return protegido(async () => {
    const r = await service.reorderCategories(e.ids);
    if (!r.ok) return falhaDeRecusa(r, "categoria");
    return ok(MENSAGENS_SUCESSO.ordemSalva, r.changed);
  });
}

export function apagarCategoria(service: GestaoService, e: Entrada<typeof entradaIdDaCategoria>) {
  return protegido(async () => {
    const r = await service.archiveCategory(e.id);
    if (!r.ok) return falhaDeRecusa(r, "categoria");
    return ok(
      r.changed ? MENSAGENS_SUCESSO.categoriaApagada(r.name) : MENSAGENS_SUCESSO.categoriaJaApagada,
      r.changed,
    );
  });
}

// ---------------------------------------------------------------------------------------
// Bebidas
// ---------------------------------------------------------------------------------------
export function criarBebida(service: GestaoService, e: Entrada<typeof entradaCriarBebida>) {
  return protegido<{ id: string; nome: string }>(async () => {
    const r = await service.createProduct(dadosDaBebida(e));
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    return ok(MENSAGENS_SUCESSO.bebidaCriada(r.name), true, { id: r.id, nome: r.name });
  });
}

export function editarBebida(service: GestaoService, e: Entrada<typeof entradaEditarBebida>) {
  return protegido(async () => {
    const r = await service.updateProduct(e.id, dadosDaBebida(e));
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    return ok(MENSAGENS_SUCESSO.bebidaSalva(r.name), r.changed);
  });
}

export function apagarBebida(service: GestaoService, e: Entrada<typeof entradaIdDaBebida>) {
  return protegido(async () => {
    const r = await service.archiveProduct(e.id);
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    return ok(
      r.changed ? MENSAGENS_SUCESSO.bebidaApagada(r.name) : MENSAGENS_SUCESSO.bebidaJaApagada,
      r.changed,
    );
  });
}

export function ordenarBebidas(service: GestaoService, e: Entrada<typeof entradaOrdemDasBebidas>) {
  return protegido(async () => {
    const r = await service.reorderProducts(e.categoriaId, e.ids);
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    return ok(MENSAGENS_SUCESSO.ordemSalva, r.changed);
  });
}

export function alterarDisponibilidade(
  service: GestaoService,
  e: Entrada<typeof entradaDisponibilidade>,
) {
  return protegido(async () => {
    const r = await service.setProductAvailable(e.id, e.disponivel);
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    // Mesma frase em todo lugar que muda "Esgotado" (balcão e gestão); o interruptor da gestão
    // mostra só "Salvo" ao lado, a folha "Esgotados" do balcão mostra esta frase.
    return ok(
      r.is_available
        ? MENSAGENS_SUCESSO.bebidaDisponivel(r.name)
        : MENSAGENS_SUCESSO.bebidaEsgotada(r.name),
      r.changed,
    );
  });
}

/**
 * Grava a foto DEPOIS de os dois arquivos já estarem no Storage (o navegador os enviou com a sessão
 * do funcionário). O banco confere o formato dos caminhos e se os arquivos existem; depois os
 * arquivos da foto antiga são apagados, no que der.
 */
export function definirFoto(
  service: GestaoService,
  storage: ArmazenamentoLike,
  restauranteId: string,
  e: Entrada<typeof entradaDefinirFoto>,
) {
  return protegido(async () => {
    if (!caminhosPertencem(restauranteId, e.id, e.miniatura, e.cheia)) {
      return falhaDeRecusa({ ok: false, code: "arquivo_invalido" }, "bebida");
    }
    const r = await service.setProductImage(e.id, e.miniatura, e.cheia);
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    if (r.changed) await apagarFotosAntigas(storage, [r.old_thumb_path, r.old_full_path]);
    return ok(MENSAGENS_SUCESSO.fotoSalva, r.changed);
  });
}

export function removerFoto(
  service: GestaoService,
  storage: ArmazenamentoLike,
  e: Entrada<typeof entradaIdDaBebida>,
) {
  return protegido(async () => {
    const r = await service.setProductImage(e.id, null, null);
    if (!r.ok) return falhaDeRecusa(r, "bebida");
    if (r.changed) await apagarFotosAntigas(storage, [r.old_thumb_path, r.old_full_path]);
    return ok(MENSAGENS_SUCESSO.fotoRemovida, r.changed);
  });
}

// ---------------------------------------------------------------------------------------
// Aviso do topo
// ---------------------------------------------------------------------------------------
export function salvarAviso(service: GestaoService, e: Entrada<typeof entradaAviso>) {
  return protegido<{ texto: string | null; ativo: boolean }>(async () => {
    const r = await service.setNotice(e.texto, e.ativo);
    if (!r.ok) return falhaDeRecusa(r, "geral");
    const mensagem = !r.changed
      ? MENSAGENS_SUCESSO.salvo
      : r.notice_active
        ? MENSAGENS_SUCESSO.avisoLigado
        : r.notice_text
          ? MENSAGENS_SUCESSO.avisoSalvoEscondido
          : MENSAGENS_SUCESSO.avisoDesligado;
    return ok(mensagem, r.changed, { texto: r.notice_text, ativo: r.notice_active });
  });
}

// ---------------------------------------------------------------------------------------
// Mesas (dono)
// ---------------------------------------------------------------------------------------
export function criarMesa(service: GestaoService, e: Entrada<typeof entradaCriarMesa>) {
  return protegido<{ id: string; numero: number; lugares: number }>(async () => {
    const r = await service.createTable(e.lugares ?? 4, e.formato ?? "square");
    if (!r.ok) return falhaDeRecusa(r, "geral");
    return ok(MENSAGENS_SUCESSO.mesaCriada(r.number), true, {
      id: r.id,
      numero: r.number,
      lugares: r.seats,
    });
  });
}

export function alterarLugares(service: GestaoService, e: Entrada<typeof entradaLugares>) {
  return protegido(async () => {
    const r = await service.updateTableSeats(e.mesaId, e.lugares);
    if (!r.ok) return falhaDeRecusa(r, "geral");
    return ok(MENSAGENS_SUCESSO.lugaresSalvos(r.number, r.seats), r.changed);
  });
}

export function ativarMesa(service: GestaoService, e: Entrada<typeof entradaAtivarMesa>) {
  return protegido(async () => {
    const r = await service.setTableActive(e.mesaId, e.ativa);
    if (!r.ok) return falhaDeRecusa(r, "geral");
    return ok(
      r.active
        ? MENSAGENS_SUCESSO.mesaAtivada(r.number)
        : MENSAGENS_SUCESSO.mesaDesativada(r.number),
      r.changed,
    );
  });
}

export function gerarNovoQr(service: GestaoService, e: Entrada<typeof entradaIdDaMesa>) {
  return protegido<{ numero: number; token: string }>(async () => {
    const r = await service.regenerateTableToken(e.mesaId);
    if (!r.ok) return falhaDeRecusa(r, "geral");
    return ok(MENSAGENS_SUCESSO.qrNovo(r.number), true, { numero: r.number, token: r.qr_token });
  });
}

// ---------------------------------------------------------------------------------------
// Funcionamento (dono)
// ---------------------------------------------------------------------------------------
export function aceitarPedidos(service: GestaoService, e: Entrada<typeof entradaAceitarPedidos>) {
  return protegido(async () => {
    const r = await service.setOrderingEnabled(e.aceitar);
    if (!r.ok) return falhaDeRecusa(r, "geral");
    return ok(
      r.ordering_enabled ? MENSAGENS_SUCESSO.pedidosLigados : MENSAGENS_SUCESSO.pedidosDesligados,
      r.changed,
    );
  });
}

export function salvarHorario(service: GestaoService, e: Entrada<typeof entradaHorario>) {
  return protegido(async () => {
    const r = await service.setOpeningHours(e.horario);
    if (!r.ok) return falhaDeRecusa(r, "geral");
    return ok(
      r.opening_hours === null ? MENSAGENS_SUCESSO.horarioLivre : MENSAGENS_SUCESSO.horarioSalvo,
      r.changed,
    );
  });
}
