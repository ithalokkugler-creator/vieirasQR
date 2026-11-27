import { describe, expect, it, vi } from "vitest";
import {
  aceitarPedidos,
  alterarDisponibilidade,
  alterarLugares,
  apagarBebida,
  apagarCategoria,
  ativarMesa,
  criarBebida,
  criarCategoria,
  criarMesa,
  definirFoto,
  editarBebida,
  entradaAviso,
  entradaCriarBebida,
  entradaCriarMesa,
  entradaDefinirFoto,
  entradaHorario,
  entradaLugares,
  entradaOrdemDasCategorias,
  falhaDeEntrada,
  falhaDeFoto,
  gerarNovoQr,
  ordenarBebidas,
  ordenarCategorias,
  removerFoto,
  salvarAviso,
  salvarHorario,
} from "./acoes";
import { caminhosDaFoto } from "./foto";
import { createGestaoService, type GestaoRpcCall, type GestaoRpcName } from "./servico";

const REST = "11111111-1111-4111-8111-111111111111";
const ID = "a1b2c3d4-0000-4000-8000-000000000001";
const OUTRO = "a1b2c3d4-0000-4000-8000-000000000002";

/** Serviço de verdade (com contrato Zod) sobre respostas combinadas por função. */
function servico(respostas: Partial<Record<GestaoRpcName, unknown>>) {
  const call = vi.fn<GestaoRpcCall>(async (fn) => {
    if (!(fn in respostas)) throw new Error(`resposta não combinada para ${fn}`);
    return { data: respostas[fn], error: null };
  });
  return { service: createGestaoService(call), call };
}

const storage = () => {
  const remove = vi.fn<(paths: string[]) => Promise<{ error: null }>>(async () => ({
    error: null,
  }));
  return { remove, storage: { from: vi.fn(() => ({ remove })) } };
};

const bebida = {
  categoriaId: ID,
  nome: "Chope",
  descricao: null,
  precoCentavos: 1000,
  contemAlcool: true,
  destaque: false,
  disponivel: true,
};

describe("entrada validada com Zod (forma e tipo; os limites de negócio são do banco)", () => {
  it("rejeita id que não é uuid, tipos errados e listas gigantes", () => {
    expect(entradaCriarBebida.safeParse({ ...bebida, categoriaId: "x" }).success).toBe(false);
    expect(entradaCriarBebida.safeParse({ ...bebida, precoCentavos: 10.5 }).success).toBe(false);
    expect(entradaCriarBebida.safeParse({ ...bebida, contemAlcool: "sim" }).success).toBe(false);
    expect(entradaCriarBebida.safeParse(bebida).success).toBe(true);
    expect(entradaOrdemDasCategorias.safeParse({ ids: Array(201).fill(ID) }).success).toBe(false);
    expect(entradaLugares.safeParse({ mesaId: ID, lugares: 3.5 }).success).toBe(false);
    expect(entradaAviso.safeParse({ texto: 5, ativo: true }).success).toBe(false);
    expect(entradaAviso.safeParse({ texto: null, ativo: false }).success).toBe(true);
    expect(entradaCriarMesa.safeParse({ formato: "oval" }).success).toBe(false);
    expect(entradaCriarMesa.safeParse({}).success).toBe(true);
    expect(entradaDefinirFoto.safeParse({ id: ID, miniatura: "a" }).success).toBe(false);
  });

  it("horário: chaves de dia e faixas HH:MM; nulo vale (sempre aberto)", () => {
    expect(entradaHorario.safeParse({ horario: null }).success).toBe(true);
    expect(
      entradaHorario.safeParse({ horario: { mon: [{ open: "18:00", close: "02:00" }] } }).success,
    ).toBe(true);
    expect(
      entradaHorario.safeParse({ horario: { mon: [{ open: "6pm", close: "02:00" }] } }).success,
    ).toBe(false);
    expect(
      entradaHorario.safeParse({
        horario: { mon: Array(4).fill({ open: "10:00", close: "11:00" }) },
      }).success,
    ).toBe(false);
    expect(entradaHorario.safeParse({}).success).toBe(false);
  });

  it("falhaDeEntrada e falhaDeFoto trazem texto pronto e não pedem sessão nova", () => {
    expect(falhaDeEntrada()).toMatchObject({
      ok: false,
      codigo: "entrada_invalida",
      rebuscar: true,
    });
    expect(falhaDeFoto("tamanho")).toMatchObject({ ok: false, codigo: "foto_grande" });
    expect(falhaDeFoto("tipo").mensagem).toContain("imagem");
  });
});

describe("categorias", () => {
  it("criar: mensagem com o nome; nome repetido vira frase de categoria", async () => {
    const ok = servico({
      create_category: { ok: true, id: ID, name: "Petiscos", sort_order: 120 },
    });
    expect(await criarCategoria(ok.service, { nome: "Petiscos" })).toEqual({
      ok: true,
      mensagem: "Categoria “Petiscos” criada.",
      mudou: true,
      dados: { id: ID, nome: "Petiscos" },
    });
    const repetida = servico({ create_category: { ok: false, code: "nome_repetido" } });
    expect(await criarCategoria(repetida.service, { nome: "Petiscos" })).toMatchObject({
      ok: false,
      codigo: "nome_repetido",
      mensagem: "Já existe uma categoria com este nome.",
      rebuscar: false,
    });
  });

  it("apagar categoria: com bebidas pede para a tela se atualizar; já apagada não é erro", async () => {
    const cheia = servico({
      archive_category: { ok: false, code: "categoria_com_bebidas", products: 2 },
    });
    expect(await apagarCategoria(cheia.service, { id: ID })).toMatchObject({
      ok: false,
      codigo: "categoria_com_bebidas",
      rebuscar: true,
      mensagem: expect.stringContaining("2 bebidas"),
    });
    const ja = servico({
      archive_category: { ok: true, changed: false, id: ID, name: "Petiscos" },
    });
    expect(await apagarCategoria(ja.service, { id: ID })).toMatchObject({ ok: true, mudou: false });
  });

  it("ordenar: lista desatualizada = tela velha, tentar de novo", async () => {
    const r = servico({ reorder_categories: { ok: false, code: "lista_desatualizada" } });
    expect(await ordenarCategorias(r.service, { ids: [ID] })).toMatchObject({
      ok: false,
      codigo: "lista_desatualizada",
      rebuscar: true,
    });
    const ok = servico({ reorder_categories: { ok: true, changed: true } });
    expect(await ordenarCategorias(ok.service, { ids: [ID] })).toMatchObject({
      ok: true,
      mudou: true,
      mensagem: "Ordem salva.",
    });
  });
});

describe("bebidas", () => {
  it("criar e editar mandam os campos certos ao banco", async () => {
    const criar = servico({ create_product: { ok: true, id: ID, name: "Chope", sort_order: 10 } });
    const r = await criarBebida(criar.service, { ...bebida, creditoDaFoto: "foto própria" });
    expect(r).toMatchObject({
      ok: true,
      mudou: true,
      mensagem: "Chope adicionada ao cardápio.",
      dados: { id: ID },
    });
    expect(criar.call.mock.calls[0][1]).toMatchObject({
      p_category_id: ID,
      p_name: "Chope",
      p_price_cents: 1000,
      p_is_alcoholic: true,
      p_image_credit: "foto própria",
      p_image_source_url: null,
    });
    const editar = servico({ update_product: { ok: true, changed: false, id: ID, name: "Chope" } });
    expect(await editarBebida(editar.service, { id: ID, ...bebida })).toMatchObject({
      ok: true,
      mudou: false,
    });
  });

  it("cada recusa do banco vira a frase da tela (preço, nome longo, categoria)", async () => {
    const casos: [string, string][] = [
      ["preco_invalido", "Coloque o preço da bebida"],
      ["nome_longo", "até 40 caracteres"],
      ["nome_vazio", "Escreva o nome da bebida."],
      ["categoria_invalida", "Escolha a categoria"],
      ["descricao_longa", "até 80 caracteres"],
      ["origem_invalida", "http"],
    ];
    for (const [code, trecho] of casos) {
      const { service } = servico({ create_product: { ok: false, code } });
      const r = await criarBebida(service, bebida);
      expect(r, code).toMatchObject({ ok: false, codigo: code });
      expect(r.ok ? "" : r.mensagem, code).toContain(trecho);
    }
  });

  it("sem permissão encerra a sessão; somente_dono não", async () => {
    const sem = servico({ archive_product: { ok: false, code: "sem_permissao" } });
    expect(await apagarBebida(sem.service, { id: ID })).toMatchObject({
      ok: false,
      sessaoEncerrada: true,
    });
    const dono = servico({ create_table: { ok: false, code: "somente_dono" } });
    const r = await criarMesa(dono.service, {});
    expect(r).toMatchObject({
      ok: false,
      codigo: "somente_dono",
      mensagem: "Só o dono pode fazer esta mudança.",
    });
    expect(r.ok ? undefined : r.sessaoEncerrada).toBeUndefined();
  });

  it("disponibilidade: a frase de Esgotado/Disponível com o nome; ordenar bebidas usa a categoria", async () => {
    const d = servico({
      set_product_available: {
        ok: true,
        changed: true,
        id: ID,
        name: "Chope",
        is_available: false,
      },
    });
    expect(await alterarDisponibilidade(d.service, { id: ID, disponivel: false })).toMatchObject({
      ok: true,
      mensagem: "Chope marcada como esgotada.",
      mudou: true,
    });
    const o = servico({ reorder_products: { ok: true, changed: true } });
    await ordenarBebidas(o.service, { categoriaId: OUTRO, ids: [ID] });
    expect(o.call).toHaveBeenCalledWith("reorder_products", { p_category_id: OUTRO, p_ids: [ID] });
  });

  it("falha do banco (exceção) vira a mensagem genérica, sem vazar detalhe", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const service = createGestaoService(async () => ({
      data: null,
      error: { message: "relation x does not exist", code: "42P01" },
    }));
    const r = await apagarBebida(service, { id: ID });
    expect(r).toMatchObject({ ok: false, codigo: "erro_interno", rebuscar: false });
    expect(r.ok ? "" : r.mensagem).not.toContain("relation");
    log.mockRestore();
  });
});

describe("foto", () => {
  const { miniatura, cheia } = caminhosDaFoto(REST, ID);

  it("grava os caminhos e apaga os arquivos da foto antiga", async () => {
    const { service, call } = servico({
      set_product_image: {
        ok: true,
        changed: true,
        id: ID,
        name: "Chope",
        image_thumb_path: miniatura,
        image_full_path: cheia,
        old_thumb_path: "velha-320.webp",
        old_full_path: "velha-960.webp",
      },
    });
    const s = storage();
    const r = await definirFoto(service, s.storage, REST, { id: ID, miniatura, cheia });
    expect(r).toMatchObject({ ok: true, mudou: true, mensagem: "Foto salva." });
    expect(call).toHaveBeenCalledWith("set_product_image", {
      p_product_id: ID,
      p_thumb_path: miniatura,
      p_full_path: cheia,
    });
    expect(s.remove).toHaveBeenCalledWith(["velha-320.webp", "velha-960.webp"]);
  });

  it("caminho de outro restaurante ou bebida nem chega ao banco (arquivo_invalido)", async () => {
    const { service, call } = servico({});
    const s = storage();
    const outro = caminhosDaFoto("22222222-2222-4222-8222-222222222222", ID);
    const r = await definirFoto(service, s.storage, REST, {
      id: ID,
      miniatura: outro.miniatura,
      cheia: outro.cheia,
    });
    expect(r).toMatchObject({ ok: false, codigo: "arquivo_invalido" });
    expect(call).not.toHaveBeenCalled();
    expect(s.remove).not.toHaveBeenCalled();
  });

  it("arquivo_ausente (envio não terminou) e falha ao apagar a foto velha não derrubam a ação", async () => {
    const ausente = servico({ set_product_image: { ok: false, code: "arquivo_ausente" } });
    expect(
      await definirFoto(ausente.service, storage().storage, REST, { id: ID, miniatura, cheia }),
    ).toMatchObject({
      ok: false,
      codigo: "arquivo_ausente",
    });

    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ok = servico({
      set_product_image: {
        ok: true,
        changed: true,
        id: ID,
        name: "Chope",
        image_thumb_path: miniatura,
        image_full_path: cheia,
        old_thumb_path: "a",
        old_full_path: "b",
      },
    });
    const quebrado = { from: () => ({ remove: async () => ({ error: { message: "falhou" } }) }) };
    expect(
      await definirFoto(ok.service, quebrado, REST, { id: ID, miniatura, cheia }),
    ).toMatchObject({ ok: true, mudou: true });
    log.mockRestore();
  });

  it("mesma foto de novo (changed=false) não apaga nada; remover foto apaga as duas", async () => {
    const igual = servico({
      set_product_image: {
        ok: true,
        changed: false,
        id: ID,
        name: "Chope",
        image_thumb_path: miniatura,
        image_full_path: cheia,
        old_thumb_path: null,
        old_full_path: null,
      },
    });
    const s = storage();
    await definirFoto(igual.service, s.storage, REST, { id: ID, miniatura, cheia });
    expect(s.remove).not.toHaveBeenCalled();

    const tira = servico({
      set_product_image: {
        ok: true,
        changed: true,
        id: ID,
        name: "Chope",
        image_thumb_path: null,
        image_full_path: null,
        old_thumb_path: miniatura,
        old_full_path: cheia,
      },
    });
    const s2 = storage();
    const r = await removerFoto(tira.service, s2.storage, { id: ID });
    expect(r).toMatchObject({ ok: true, mensagem: "Foto removida." });
    expect(tira.call).toHaveBeenCalledWith("set_product_image", {
      p_product_id: ID,
      p_thumb_path: null,
      p_full_path: null,
    });
    expect(s2.remove).toHaveBeenCalledWith([miniatura, cheia]);
  });
});

describe("aviso, mesas e funcionamento", () => {
  it("aviso: ligado, desligado e sem mudança", async () => {
    const liga = servico({
      set_notice: { ok: true, changed: true, notice_text: "Happy hour", notice_active: true },
    });
    expect(await salvarAviso(liga.service, { texto: "Happy hour", ativo: true })).toMatchObject({
      ok: true,
      mensagem: "Aviso ligado no cardápio.",
      dados: { texto: "Happy hour", ativo: true },
    });
    const desliga = servico({
      set_notice: { ok: true, changed: true, notice_text: "Happy hour", notice_active: false },
    });
    expect(await salvarAviso(desliga.service, { texto: "Happy hour", ativo: false })).toMatchObject(
      {
        ok: true,
        mensagem: "Aviso salvo, mas escondido do cardápio.",
      },
    );
    const apaga = servico({
      set_notice: { ok: true, changed: true, notice_text: null, notice_active: false },
    });
    expect(await salvarAviso(apaga.service, { texto: null, ativo: false })).toMatchObject({
      ok: true,
      mensagem: "Aviso desligado.",
    });
    const igual = servico({
      set_notice: { ok: true, changed: false, notice_text: null, notice_active: false },
    });
    expect(await salvarAviso(igual.service, { texto: null, ativo: false })).toMatchObject({
      mensagem: "Salvo.",
      mudou: false,
    });
    const longo = servico({ set_notice: { ok: false, code: "aviso_longo" } });
    expect(await salvarAviso(longo.service, { texto: "x", ativo: true })).toMatchObject({
      ok: false,
      codigo: "aviso_longo",
    });
  });

  it("mesas: criar (número livre), lugares, ativar/desativar e novo QR (com o aviso do que muda)", async () => {
    const cria = servico({
      create_table: {
        ok: true,
        id: ID,
        number: 15,
        seats: 6,
        shape: "round",
        qr_token: "AbCdEfGh2345",
      },
    });
    expect(await criarMesa(cria.service, { lugares: 6, formato: "round" })).toMatchObject({
      ok: true,
      mensagem: "Mesa 15 criada.",
      dados: { id: ID, numero: 15, lugares: 6 },
    });
    expect(cria.call).toHaveBeenCalledWith("create_table", { p_seats: 6, p_shape: "round" });

    const lug = servico({
      update_table_seats: { ok: true, changed: true, id: ID, number: 3, seats: 1 },
    });
    expect(await alterarLugares(lug.service, { mesaId: ID, lugares: 1 })).toMatchObject({
      mensagem: "Mesa 3: 1 lugar.",
    });

    const off = servico({
      set_table_active: { ok: true, changed: true, id: ID, number: 3, active: false },
    });
    expect(await ativarMesa(off.service, { mesaId: ID, ativa: false })).toMatchObject({
      mensagem: "Mesa 3 desativada.",
    });
    const aberta = servico({
      set_table_active: { ok: false, code: "pedidos_abertos", open_orders: 2 },
    });
    expect(await ativarMesa(aberta.service, { mesaId: ID, ativa: false })).toMatchObject({
      ok: false,
      rebuscar: true,
      mensagem: expect.stringContaining("2 pedidos em aberto"),
    });

    const qr = servico({
      regenerate_table_token: { ok: true, id: ID, number: 12, qr_token: "ZzZzZzZz2345" },
    });
    const r = await gerarNovoQr(qr.service, { mesaId: ID });
    expect(r).toMatchObject({ ok: true, dados: { numero: 12, token: "ZzZzZzZz2345" } });
    expect(r.ok && r.mensagem).toContain("parou de funcionar");
  });

  it("funcionamento: interruptor geral e horário (nulo = sem restrição)", async () => {
    const liga = servico({
      set_ordering_enabled: { ok: true, changed: true, ordering_enabled: false },
    });
    expect(await aceitarPedidos(liga.service, { aceitar: false })).toMatchObject({
      mensagem: "Pedidos pelo celular desligados.",
    });

    const livre = servico({ set_opening_hours: { ok: true, changed: true, opening_hours: null } });
    const r = await salvarHorario(livre.service, { horario: null });
    expect(r.ok && r.mensagem).toContain("Sem restrição de horário");
    const dias = servico({
      set_opening_hours: {
        ok: true,
        changed: true,
        opening_hours: { mon: [{ open: "18:00", close: "23:00" }] },
      },
    });
    expect(
      await salvarHorario(dias.service, { horario: { mon: [{ open: "18:00", close: "23:00" }] } }),
    ).toMatchObject({ mensagem: "Horário salvo." });
    const vazio = servico({ set_opening_hours: { ok: false, code: "horario_sem_dias" } });
    expect(await salvarHorario(vazio.service, { horario: { mon: [] } })).toMatchObject({
      ok: false,
      codigo: "horario_sem_dias",
    });
  });
});
