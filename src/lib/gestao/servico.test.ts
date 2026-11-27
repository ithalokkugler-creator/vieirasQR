import { describe, expect, it, vi } from "vitest";
import { createGestaoService, GestaoInternalError, type GestaoRpcCall } from "./servico";

const ID = "11111111-1111-4111-8111-111111111111";
const resposta = (data: unknown) => vi.fn<GestaoRpcCall>(async () => ({ data, error: null }));

describe("cliente das funções da gestão", () => {
  it("chama a função certa com os argumentos p_* e devolve o resultado validado", async () => {
    const call = resposta({ ok: true, id: ID, name: "Petiscos", sort_order: 120 });
    const r = await createGestaoService(call).createCategory("Petiscos", "beer");
    expect(call).toHaveBeenCalledWith("create_category", { p_name: "Petiscos", p_icon: "beer" });
    expect(r).toEqual({ ok: true, id: ID, name: "Petiscos", sort_order: 120 });
  });

  it("mapeia cada método para a função e os argumentos do banco", async () => {
    const call = vi.fn<GestaoRpcCall>(async (fn) => ({
      data:
        fn === "reorder_categories" || fn === "reorder_products"
          ? { ok: true, changed: true }
          : { ok: false, code: "nao_encontrado" },
      error: null,
    }));
    const s = createGestaoService(call);
    const bebida = {
      categoryId: ID,
      name: "Chope",
      description: null,
      priceCents: 1000,
      isAlcoholic: true,
      isFeatured: false,
      isAvailable: true,
    };
    await s.reorderCategories([ID]);
    await s.updateCategory(ID, "X");
    await s.archiveCategory(ID);
    await s.createProduct(bebida);
    await s.updateProduct(ID, bebida);
    await s.archiveProduct(ID);
    await s.reorderProducts(ID, [ID]);
    await s.setProductAvailable(ID, false);
    await s.setProductImage(ID, "a", "b");
    await s.setNotice("Oi", true);
    await s.createTable();
    await s.updateTableSeats(ID, 6);
    await s.setTableActive(ID, false);
    await s.regenerateTableToken(ID);
    await s.setOrderingEnabled(true);
    await s.setOpeningHours(null);

    const chamadas = Object.fromEntries(call.mock.calls.map(([fn, args]) => [fn, args]));
    expect(chamadas.reorder_categories).toEqual({ p_ids: [ID] });
    expect(chamadas.update_category).toEqual({ p_id: ID, p_name: "X", p_icon: null });
    expect(chamadas.create_product).toEqual({
      p_category_id: ID,
      p_name: "Chope",
      p_description: null,
      p_price_cents: 1000,
      p_is_alcoholic: true,
      p_is_featured: false,
      p_is_available: true,
      p_image_credit: null,
      p_image_source_url: null,
    });
    expect(chamadas.update_product).toMatchObject({
      p_id: ID,
      p_category_id: ID,
      p_price_cents: 1000,
    });
    expect(chamadas.reorder_products).toEqual({ p_category_id: ID, p_ids: [ID] });
    expect(chamadas.set_product_available).toEqual({ p_id: ID, p_available: false });
    expect(chamadas.set_product_image).toEqual({
      p_product_id: ID,
      p_thumb_path: "a",
      p_full_path: "b",
    });
    expect(chamadas.set_notice).toEqual({ p_text: "Oi", p_active: true });
    expect(chamadas.create_table).toEqual({ p_seats: 4, p_shape: "square" });
    expect(chamadas.update_table_seats).toEqual({ p_table_id: ID, p_seats: 6 });
    expect(chamadas.set_table_active).toEqual({ p_table_id: ID, p_active: false });
    expect(chamadas.regenerate_table_token).toEqual({ p_table_id: ID });
    expect(chamadas.set_ordering_enabled).toEqual({ p_enabled: true });
    expect(chamadas.set_opening_hours).toEqual({ p_hours: null });
  });

  it("recusa de negócio volta como valor (não lança)", async () => {
    const r = await createGestaoService(
      resposta({ ok: false, code: "categoria_com_bebidas", products: 3 }),
    ).archiveCategory(ID);
    expect(r).toEqual({ ok: false, code: "categoria_com_bebidas", products: 3 });
  });

  it("erro do banco, rede e resposta fora do contrato lançam GestaoInternalError e vão para o log sem dados", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const erroDoBanco = createGestaoService(async () => ({
      data: null,
      error: { message: "boom", code: "XX000" },
    }));
    await expect(erroDoBanco.archiveProduct(ID)).rejects.toBeInstanceOf(GestaoInternalError);

    const rede = createGestaoService(async () => {
      throw new Error("sem rede");
    });
    await expect(rede.archiveProduct(ID)).rejects.toBeInstanceOf(GestaoInternalError);

    // código de recusa desconhecido e campo com tipo errado
    for (const ruim of [
      { ok: false, code: "codigo_novo" },
      { ok: true, changed: "sim", id: ID, name: "x" },
      null,
      "texto",
    ]) {
      await expect(createGestaoService(resposta(ruim)).archiveProduct(ID)).rejects.toMatchObject({
        name: "GestaoInternalError",
        fn: "archive_product",
      });
    }
    const texto = JSON.stringify(log.mock.calls);
    expect(texto).toContain("resposta fora do contrato");
    expect(texto).toContain("code=codigo_novo");
    log.mockRestore();
  });
});
