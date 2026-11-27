import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  avancarPedido,
  bloquearMesa,
  criarFichaManual,
  criarPedidoDeTeste,
  desfazerEntrega,
  editarItensDoPedido,
  entradaAvancar,
  entradaCriarFichaManual,
  entradaEditarItensDoPedido,
  entradaFecharFicha,
  entradaFecharMesa,
  entradaJuntarFichas,
  entradaLancarPedido,
  entradaPausar,
  entradaRecusar,
  entradaRenomearFicha,
  entradaResolverFalta,
  fecharFicha,
  fecharMesa,
  juntarFichas,
  lancarPedido,
  marcarVisto,
  pausarPedidos,
  recusarPedido,
  renomearFicha,
  resolverChamado,
  resolverFaltaItem,
} from "./acoes";
import { createBalcaoService, type BalcaoRpcCall } from "./servico";

const ID = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";

let erros: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  erros = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => erros.mockRestore());

const servico = (data: unknown) =>
  createBalcaoService(async () => ({ data, error: null }) as Awaited<ReturnType<BalcaoRpcCall>>);

describe("ações do painel (lógica sem Next)", () => {
  it("avançar: preparo, entrega, outro painel já avançou e recusas", async () => {
    const preparo = await avancarPedido(
      servico({
        ok: true,
        changed: true,
        public_id: ID,
        from_status: "pending",
        status: "preparing",
        seen_at: null,
        accepted_at: null,
        delivered_at: null,
      }),
      { publicId: ID, statusEsperado: "pending" },
    );
    expect(preparo).toEqual({
      ok: true,
      mensagem: "Pedido em preparo.",
      mudou: true,
      dados: { status: "preparing" },
    });

    const outro = await avancarPedido(
      servico({ ok: true, changed: false, public_id: ID, status: "preparing" }),
      { publicId: ID, statusEsperado: "pending" },
    );
    expect(outro).toMatchObject({
      ok: true,
      mudou: false,
      mensagem: "Outro painel já atualizou este pedido.",
    });

    const entregue = await avancarPedido(
      servico({ ok: false, code: "estado_invalido", status: "delivered" }),
      { publicId: ID },
    );
    expect(entregue).toEqual({
      ok: false,
      codigo: "estado_invalido",
      mensagem: "Este pedido já foi entregue.",
      rebuscar: true,
    });
  });

  it("marcar visto não mostra mensagem", async () => {
    const r = await marcarVisto(
      servico({ ok: true, changed: true, public_id: ID, seen_at: "2026-11-18T10:00:00+00:00" }),
      { publicId: ID },
    );
    expect(r).toMatchObject({ ok: true, mensagem: null, mudou: true });
  });

  it("recusar: motivo gravado, repetido por outro painel e recusa por entrega", async () => {
    const ok = await recusarPedido(
      servico({
        ok: true,
        changed: true,
        public_id: ID,
        status: "cancelled",
        cancel_reason: "Bebida acabou",
      }),
      { publicId: ID, motivo: "esgotou" },
    );
    expect(ok).toMatchObject({ ok: true, mensagem: "Pedido recusado." });
    const repetido = await recusarPedido(
      servico({
        ok: true,
        changed: false,
        public_id: ID,
        status: "cancelled",
        cancel_reason: null,
      }),
      { publicId: ID, motivo: "esgotou" },
    );
    expect(repetido).toMatchObject({
      ok: true,
      mudou: false,
      mensagem: "Este pedido já tinha sido recusado.",
    });
    const tarde = await recusarPedido(
      servico({ ok: false, code: "nao_cancelavel", status: "delivered" }),
      { publicId: ID, motivo: "outro", nota: "x" },
    );
    expect(tarde).toMatchObject({
      ok: false,
      codigo: "nao_cancelavel",
      mensagem: "Este pedido já foi entregue e não dá mais para recusar.",
    });
  });

  it("desfazer entrega e resolver chamado", async () => {
    expect(
      await desfazerEntrega(
        servico({ ok: true, changed: true, public_id: ID, status: "preparing" }),
        { publicId: ID },
      ),
    ).toMatchObject({ ok: true, mensagem: "Entrega desfeita. O pedido voltou para o preparo." });
    expect(
      await desfazerEntrega(
        servico({ ok: false, code: "prazo_expirado", delivered_at: "2026-11-18T10:00:00+00:00" }),
        { publicId: ID },
      ),
    ).toMatchObject({ ok: false, codigo: "prazo_expirado", rebuscar: true });
    expect(
      await resolverChamado(
        servico({ ok: true, changed: false, id: ID, status: "done", resolved_at: null }),
        { callId: ID },
      ),
    ).toMatchObject({ ok: true, mudou: false, mensagem: "Outro painel já atendeu este chamado." });
  });

  it("fechar mesa: pede confirmação com pedido aberto, fecha forçado, já fechada", async () => {
    const recusa = await fecharMesa(
      servico({ ok: false, code: "pedidos_abertos", open_orders: 1 }),
      { tableId: ID },
    );
    expect(recusa).toEqual({
      ok: false,
      codigo: "pedidos_abertos",
      mensagem: "Há 1 pedido em aberto. Fechar a mesa assim mesmo?",
      rebuscar: true,
      precisaConfirmar: { tipo: "fechar_mesa", pedidosAbertos: 1 },
    });

    const fechada = await fecharMesa(
      servico({
        ok: true,
        closed: true,
        session_id: ID,
        table_number: 12,
        orders_count: 3,
        total_cents: 6000,
        open_orders: 1,
        forced: true,
      }),
      { tableId: ID, forcar: true },
    );
    expect(fechada).toMatchObject({
      ok: true,
      mensagem: "Mesa 12 fechada com 1 pedido em aberto.",
      dados: { mesa: 12, totalCents: 6000, pedidos: 3 },
    });

    expect(
      await fecharMesa(servico({ ok: true, closed: false, reason: "sem_comanda_aberta" }), {
        tableId: ID,
      }),
    ).toMatchObject({ ok: true, mudou: false, mensagem: "A mesa já estava fechada." });
  });

  it("fechar mesa manda p_force só quando confirmado", async () => {
    const call = vi.fn<BalcaoRpcCall>(async () => ({
      data: { ok: true, closed: false, reason: "sem_comanda_aberta" },
      error: null,
    }));
    const s = createBalcaoService(call);
    await fecharMesa(s, { tableId: ID });
    await fecharMesa(s, { tableId: ID, forcar: true });
    expect(call.mock.calls.map((c) => c[1])).toEqual([
      { p_table_id: ID, p_force: false },
      { p_table_id: ID, p_force: true },
    ]);
  });

  it("bloquear/liberar mesa e pausar/retomar", async () => {
    expect(
      await bloquearMesa(
        servico({ ok: true, table_id: ID, table_number: 4, ordering_blocked: true }),
        { tableId: ID, bloqueada: true },
      ),
    ).toMatchObject({ ok: true, mensagem: "Pedidos pelo celular bloqueados na Mesa 4." });
    expect(
      await pausarPedidos(servico({ ok: true, paused_until: "2026-11-18T10:10:00+00:00" }), {
        minutos: 10,
      }),
    ).toMatchObject({
      ok: true,
      mensagem: "Pedidos pelo celular pausados por 10 minutos.",
      dados: { pausadoAte: "2026-11-18T10:10:00+00:00" },
    });
    expect(
      await pausarPedidos(servico({ ok: true, paused_until: null }), { minutos: 0 }),
    ).toMatchObject({ ok: true, mensagem: "Pedidos pelo celular liberados." });
  });

  it("lançar pedido e pedido de teste", async () => {
    const lancado = {
      ok: true,
      public_id: ID,
      daily_number: 28,
      total_cents: 2800,
      table_number: 12,
      created_at: "2026-11-18T10:00:00+00:00",
      replayed: false,
    };
    const entrada = {
      tableId: ID,
      itens: [{ product_id: ID2, quantity: 2 }],
      nota: null,
      chaveDeEnvio: ID,
    };
    expect(await lancarPedido(servico(lancado), entrada)).toMatchObject({
      ok: true,
      mensagem: "Pedido 28 lançado para a Mesa 12.",
      dados: { numero: 28, mesa: 12, totalCents: 2800 },
    });

    const callTab = vi.fn<BalcaoRpcCall>(async () => ({ data: lancado, error: null }));
    await lancarPedido(createBalcaoService(callTab), { ...entrada, tabId: ID2 });
    expect(callTab.mock.calls[0]?.[1]).toMatchObject({ p_tab_id: ID2 });
    expect(await lancarPedido(servico({ ...lancado, replayed: true }), entrada)).toMatchObject({
      ok: true,
      mudou: false,
      mensagem: "O pedido 28 da Mesa 12 já tinha sido lançado.",
    });
    expect(
      await lancarPedido(
        servico({
          ok: false,
          code: "esgotado",
          items: [{ product_id: ID2, name: "Heineken", reason: "esgotado" }],
        }),
        entrada,
      ),
    ).toMatchObject({
      ok: false,
      codigo: "esgotado",
      mensagem: "Heineken acabou de esgotar. Tire do pedido para continuar.",
    });
    expect(
      await criarPedidoDeTeste(servico({ ...lancado, daily_number: 9001, table_number: 0 })),
    ).toMatchObject({ ok: true, mensagem: "Pedido de teste criado. Ouviu o som?" });
    expect(await criarPedidoDeTeste(servico({ ok: false, code: "sem_bebidas" }))).toMatchObject({
      ok: false,
      codigo: "sem_bebidas",
    });
  });

  it("sem_permissao marca a sessão como encerrada", async () => {
    const r = await avancarPedido(servico({ ok: false, code: "sem_permissao" }), { publicId: ID });
    expect(r).toMatchObject({ ok: false, codigo: "sem_permissao", sessaoEncerrada: true });
  });

  it("fechar ficha: pede confirmação com pedido aberto, fecha forçado, já fechada", async () => {
    const recusa = await fecharFicha(
      servico({ ok: false, code: "pedidos_abertos", open_orders: 2 }),
      { tabId: ID },
    );
    expect(recusa).toEqual({
      ok: false,
      codigo: "pedidos_abertos",
      mensagem: "Há 2 pedidos em aberto. Fechar a ficha assim mesmo?",
      rebuscar: true,
      precisaConfirmar: { tipo: "fechar_ficha", pedidosAbertos: 2 },
    });

    const fechada = await fecharFicha(
      servico({
        ok: true,
        closed: true,
        tab_id: ID,
        tab_number: 3,
        session_id: ID2,
        table_number: 12,
        orders_count: 2,
        total_cents: 4200,
        open_orders: 1,
        forced: true,
      }),
      { tabId: ID, forcar: true },
    );
    expect(fechada).toMatchObject({
      ok: true,
      mensagem: "Ficha 3 fechada com 1 pedido em aberto.",
      dados: { ficha: 3, mesa: 12, totalCents: 4200, pedidos: 2 },
    });

    expect(
      await fecharFicha(servico({ ok: true, closed: false, reason: "ficha_ja_fechada" }), {
        tabId: ID,
      }),
    ).toMatchObject({ ok: true, mudou: false, mensagem: "A ficha já estava fechada." });

    const call = vi.fn<BalcaoRpcCall>(async () => ({
      data: { ok: true, closed: false, reason: "ficha_ja_fechada" },
      error: null,
    }));
    await fecharFicha(createBalcaoService(call), { tabId: ID });
    await fecharFicha(createBalcaoService(call), { tabId: ID, forcar: true });
    expect(call.mock.calls.map((c) => c[1])).toEqual([
      { p_tab_id: ID, p_force: false },
      { p_tab_id: ID, p_force: true },
    ]);
  });

  it("renomear ficha, juntar fichas e criar ficha manual", async () => {
    expect(
      await renomearFicha(
        servico({ ok: true, changed: true, id: ID, tab_number: 2, label: "Ana" }),
        { tabId: ID, apelido: "Ana" },
      ),
    ).toEqual({
      ok: true,
      mensagem: 'Ficha 2 chamada de "Ana".',
      mudou: true,
      dados: { id: ID, ficha: 2, apelido: "Ana" },
    });
    expect(
      await renomearFicha(
        servico({ ok: true, changed: true, id: ID, tab_number: 2, label: null }),
        { tabId: ID, apelido: null },
      ),
    ).toMatchObject({ ok: true, mensagem: "Nome da Ficha 2 removido.", mudou: true });
    expect(
      await renomearFicha(
        servico({ ok: true, changed: false, id: ID, tab_number: 2, label: "Ana" }),
        { tabId: ID, apelido: "Ana" },
      ),
    ).toMatchObject({ ok: true, mensagem: null, mudou: false });
    expect(
      await renomearFicha(servico({ ok: false, code: "ficha_fechada" }), {
        tabId: ID,
        apelido: "Ana",
      }),
    ).toMatchObject({ ok: false, codigo: "ficha_fechada", rebuscar: true });

    expect(
      await juntarFichas(
        servico({
          ok: true,
          source_tab_id: ID,
          source_tab_number: 1,
          target_tab_id: ID2,
          target_tab_number: 2,
          moved_orders: 3,
        }),
        { origemId: ID, destinoId: ID2 },
      ),
    ).toEqual({
      ok: true,
      mensagem: "Ficha 1 juntada na Ficha 2 (3 pedidos movidos).",
      mudou: true,
      dados: { origemNumero: 1, destinoId: ID2, destinoNumero: 2, pedidosMovidos: 3 },
    });
    expect(
      await juntarFichas(servico({ ok: false, code: "comandas_diferentes" }), {
        origemId: ID,
        destinoId: ID2,
      }),
    ).toMatchObject({ ok: false, codigo: "comandas_diferentes", rebuscar: true });

    expect(
      await criarFichaManual(
        servico({
          ok: true,
          id: ID,
          session_id: ID2,
          table_id: ID,
          table_number: 9,
          tab_number: 4,
          label: "Varanda",
        }),
        { tableId: ID, apelido: "Varanda" },
      ),
    ).toEqual({
      ok: true,
      mensagem: "Ficha 4 (Varanda) aberta na Mesa 9.",
      mudou: true,
      dados: {
        id: ID,
        sessionId: ID2,
        tableId: ID,
        mesa: 9,
        ficha: 4,
        apelido: "Varanda",
      },
    });
    expect(
      await criarFichaManual(servico({ ok: false, code: "apelido_longo" }), {
        tableId: ID,
        apelido: "x".repeat(30),
      }),
    ).toMatchObject({ ok: false, codigo: "apelido_longo", rebuscar: false });
  });

  it("resolver falta e editar itens do pedido", async () => {
    expect(
      await resolverFaltaItem(
        servico({
          ok: true,
          changed: true,
          id: ID,
          status: "resolved",
          resolved_at: "2026-11-26T12:00:00+00:00",
        }),
        { reportId: ID },
      ),
    ).toMatchObject({ ok: true, mudou: true, mensagem: "Aviso de falta resolvido." });
    expect(
      await resolverFaltaItem(
        servico({
          ok: true,
          changed: false,
          id: ID,
          status: "resolved",
          resolved_at: "2026-11-26T12:00:00+00:00",
        }),
        { reportId: ID },
      ),
    ).toMatchObject({ ok: true, mudou: false, mensagem: "Outro painel já resolveu este aviso." });

    expect(
      await editarItensDoPedido(
        servico({
          ok: true,
          changed: true,
          public_id: ID,
          status: "delivered",
          total_cents: 1400,
          cancelled: false,
        }),
        { publicId: ID, itens: [{ order_item_id: ID2, quantity: 1 }], motivo: "Faltou 1" },
      ),
    ).toEqual({
      ok: true,
      mensagem: "Itens do pedido atualizados.",
      mudou: true,
      dados: { publicId: ID, status: "delivered", totalCents: 1400, cancelled: false },
    });
    expect(
      await editarItensDoPedido(
        servico({
          ok: true,
          changed: true,
          public_id: ID,
          status: "cancelled",
          total_cents: 0,
          cancelled: true,
        }),
        { publicId: ID, itens: [{ order_item_id: ID2, quantity: 0 }], motivo: "Cancelado" },
      ),
    ).toMatchObject({
      ok: true,
      mensagem: "Pedido cancelado porque todos os itens foram removidos.",
      mudou: true,
      dados: { cancelled: true },
    });
    expect(
      await editarItensDoPedido(
        servico({
          ok: true,
          changed: false,
          public_id: ID,
          status: "preparing",
          total_cents: 2800,
        }),
        { publicId: ID, itens: [{ order_item_id: ID2, quantity: 2 }], motivo: "Sem mudança" },
      ),
    ).toMatchObject({ ok: true, mensagem: null, mudou: false });
    expect(
      await editarItensDoPedido(servico({ ok: false, code: "pedido_invalido" }), {
        publicId: ID,
        itens: [{ order_item_id: ID2, quantity: 1 }],
        motivo: "Teste",
      }),
    ).toMatchObject({
      ok: false,
      codigo: "pedido_invalido",
      mensagem: "Pedidos de teste não podem ser alterados.",
      rebuscar: false,
    });
    expect(
      await editarItensDoPedido(servico({ ok: false, code: "fora_do_prazo" }), {
        publicId: ID,
        itens: [{ order_item_id: ID2, quantity: 1 }],
        motivo: "Ajuste",
      }),
    ).toMatchObject({ ok: false, codigo: "fora_do_prazo", rebuscar: true });
  });

  it("falha interna (banco, rede, fora do contrato) vira a mensagem geral, sem detalhe", async () => {
    const quebrado = createBalcaoService(async () => {
      throw new Error("senha do banco: 1234");
    });
    const r = await avancarPedido(quebrado, { publicId: ID });
    expect(r).toEqual({
      ok: false,
      codigo: "erro_interno",
      mensagem: "Não conseguimos concluir agora. Confira a conexão e tente de novo.",
      rebuscar: false,
    });
    expect(JSON.stringify(r)).not.toContain("1234");
    expect(await marcarVisto(servico({ qualquer: "coisa" }), { publicId: ID })).toMatchObject({
      ok: false,
      codigo: "erro_interno",
    });
  });
});

describe("validação da entrada das ações (Zod)", () => {
  it("recusa uuid ruim, motivo fora da lista, minutos fora de 0/10/20/30 e listas absurdas", () => {
    expect(entradaAvancar.safeParse({ publicId: "x" }).success).toBe(false);
    expect(entradaAvancar.safeParse({ publicId: ID, statusEsperado: "pending" }).success).toBe(
      true,
    );
    expect(entradaAvancar.safeParse({ publicId: ID, statusEsperado: "voando" }).success).toBe(
      false,
    );
    expect(entradaRecusar.safeParse({ publicId: ID, motivo: "porque sim" }).success).toBe(false);
    expect(
      entradaRecusar.safeParse({ publicId: ID, motivo: "outro", nota: "a".repeat(81) }).success,
    ).toBe(false);
    expect(
      entradaRecusar.safeParse({ publicId: ID, motivo: "outro", nota: "sem copo" }).success,
    ).toBe(true);
    for (const minutos of [0, 10, 20, 30]) {
      expect(entradaPausar.safeParse({ minutos }).success, String(minutos)).toBe(true);
    }
    for (const minutos of [5, 15, 60, -10, "10"]) {
      expect(entradaPausar.safeParse({ minutos }).success, String(minutos)).toBe(false);
    }
    expect(entradaFecharMesa.safeParse({ tableId: ID, forcar: "sim" }).success).toBe(false);
    expect(entradaFecharMesa.safeParse({ tableId: ID }).success).toBe(true);
    expect(
      entradaLancarPedido.safeParse({ tableId: ID, itens: [], chaveDeEnvio: ID }).success,
    ).toBe(false);
    expect(
      entradaLancarPedido.safeParse({
        tableId: ID,
        itens: Array.from({ length: 51 }, () => ({ product_id: ID, quantity: 1 })),
        chaveDeEnvio: ID,
      }).success,
    ).toBe(false);
    expect(
      entradaLancarPedido.safeParse({
        tableId: ID,
        itens: [{ product_id: ID, quantity: 1 }],
        chaveDeEnvio: ID,
        tabId: ID2,
      }).success,
    ).toBe(true);
    expect(
      entradaLancarPedido.safeParse({
        tableId: ID,
        itens: [{ product_id: ID, quantity: 1 }],
        chaveDeEnvio: ID,
        tabId: "nao-uuid",
      }).success,
    ).toBe(false);

    expect(entradaFecharFicha.safeParse({ tabId: ID }).success).toBe(true);
    expect(entradaFecharFicha.safeParse({ tabId: ID, forcar: "sim" }).success).toBe(false);

    expect(entradaRenomearFicha.safeParse({ tabId: ID, apelido: null }).success).toBe(true);
    expect(entradaRenomearFicha.safeParse({ tabId: ID, apelido: "a".repeat(41) }).success).toBe(
      false,
    );

    expect(entradaJuntarFichas.safeParse({ origemId: ID, destinoId: ID2 }).success).toBe(true);
    expect(entradaJuntarFichas.safeParse({ origemId: "x", destinoId: ID2 }).success).toBe(false);

    expect(entradaCriarFichaManual.safeParse({ tableId: ID }).success).toBe(true);
    expect(
      entradaCriarFichaManual.safeParse({ tableId: ID, apelido: "a".repeat(41) }).success,
    ).toBe(false);

    expect(entradaResolverFalta.safeParse({ reportId: ID }).success).toBe(true);
    expect(entradaResolverFalta.safeParse({ reportId: "x" }).success).toBe(false);

    const edicaoValida = entradaEditarItensDoPedido.safeParse({
      publicId: ID,
      itens: [{ order_item_id: ID2, quantity: 0 }],
      motivo: "  Faltou no estoque  ",
    });
    expect(edicaoValida.success).toBe(true);
    if (edicaoValida.success) expect(edicaoValida.data.motivo).toBe("Faltou no estoque");

    expect(
      entradaEditarItensDoPedido.safeParse({
        publicId: ID,
        itens: [{ order_item_id: ID2, quantity: 21 }],
        motivo: "Ajuste",
      }).success,
    ).toBe(false);
    expect(
      entradaEditarItensDoPedido.safeParse({
        publicId: ID,
        itens: [{ order_item_id: ID2, quantity: -1 }],
        motivo: "Ajuste",
      }).success,
    ).toBe(false);
    expect(
      entradaEditarItensDoPedido.safeParse({
        publicId: ID,
        itens: [],
        motivo: "Ajuste",
      }).success,
    ).toBe(false);
    expect(
      entradaEditarItensDoPedido.safeParse({
        publicId: ID,
        itens: [{ order_item_id: ID2, quantity: 1 }],
        motivo: "   ",
      }).success,
    ).toBe(false);
    expect(
      entradaEditarItensDoPedido.safeParse({
        publicId: ID,
        itens: [{ order_item_id: ID2, quantity: 1 }],
        motivo: "a".repeat(81),
      }).success,
    ).toBe(false);
  });
});
