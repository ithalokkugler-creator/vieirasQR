import { describe, expect, it } from "vitest";
import {
  describeOpeningTime,
  FAILURES,
  MESSAGES,
  missingReportRefusalToFailure,
  orderingMessage,
  refusalToFailure,
  serviceCallDoneMessage,
  soldOutMessage,
  tabLabelRefusalToFailure,
  type Refusal,
} from "./mensagens";
import type { PEDIDO_INVALIDO_REASONS } from "./contratos";

type PedidoInvalidoReason = (typeof PEDIDO_INVALIDO_REASONS)[number];

// Quarta-feira, 18/11/2026, 15:00 em São Paulo
const NOW = new Date("2026-11-18T15:00:00-03:00");
const ID = "b5833316-2e99-4179-be55-922436feb02e";

describe("horário de abertura", () => {
  const at = (iso: string, tz: string | undefined = "America/Sao_Paulo", now = NOW) =>
    describeOpeningTime(new Date(iso).toISOString(), tz, now);

  it("hoje: só a hora, no fuso do restaurante", () => {
    expect(at("2026-11-18T18:00:00-03:00")).toBe("às 18h");
    expect(at("2026-11-18T18:30:00-03:00")).toBe("às 18h30");
    expect(at("2026-11-18T18:05:00-03:00")).toBe("às 18h05");
    expect(
      at("2026-11-18T00:00:00-03:00", "America/Sao_Paulo", new Date("2026-11-18T00:00:00-03:00")),
    ).toBe("às 0h");
    // o mesmo instante, visto de outro fuso
    expect(at("2026-11-18T21:00:00Z", "UTC")).toBe("às 21h");
    expect(at("2026-11-18T21:00:00Z", "America/Sao_Paulo")).toBe("às 18h");
  });

  it("amanhã e dias seguintes levam o dia", () => {
    expect(at("2026-11-19T12:00:00-03:00")).toBe("amanhã às 12h");
    expect(at("2026-11-20T12:00:00-03:00")).toBe("na sexta às 12h");
    expect(at("2026-11-21T18:00:00-03:00")).toBe("no sábado às 18h");
    expect(at("2026-11-22T18:00:00-03:00")).toBe("no domingo às 18h");
    expect(at("2026-11-23T18:00:00-03:00")).toBe("na segunda às 18h");
  });

  it("a virada do dia usa o fuso do restaurante, não o do servidor", () => {
    // 01:00 UTC de quinta ainda é quarta à noite em São Paulo
    const now = new Date("2026-11-18T23:00:00-03:00");
    expect(at("2026-11-19T01:00:00Z", "America/Sao_Paulo", now)).toBe("às 22h");
  });

  it("data inválida dá nulo e fuso inválido cai em São Paulo", () => {
    expect(describeOpeningTime("não é data", "America/Sao_Paulo", NOW)).toBeNull();
    expect(at("2026-11-18T18:00:00-03:00", "Fuso/Que/Nao/Existe")).toBe("às 18h");
    expect(at("2026-11-18T18:00:00-03:00", undefined)).toBe("às 18h");
  });
});

describe("mensagens", () => {
  it("esgotado: uma bebida e várias", () => {
    expect(soldOutMessage(["Heineken long neck"])).toBe(
      "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
    );
    expect(soldOutMessage(["Chope 300 ml", "Heineken long neck"])).toBe(
      "Acabaram de esgotar: Chope 300 ml e Heineken long neck. Tire do pedido para continuar.",
    );
    expect(soldOutMessage(["A", "B", "C"])).toBe(
      "Acabaram de esgotar: A, B e C. Tire do pedido para continuar.",
    );
  });

  it("chamados", () => {
    expect(serviceCallDoneMessage("waiter", 12, false)).toBe(
      "Pronto! Um atendente já vem até a Mesa 12.",
    );
    expect(serviceCallDoneMessage("bill", 12, false)).toBe(
      "Pronto! Levamos a conta até a Mesa 12.",
    );
    expect(serviceCallDoneMessage("waiter", 12, true)).toContain("já está a caminho");
    expect(serviceCallDoneMessage("bill", 12, true)).toContain("já foi pedida");
  });

  it("faixa de pedidos fechados (C6)", () => {
    expect(orderingMessage({ accepting: false, reason: "pausado" }, NOW)).toBe(
      "No momento, peça direto com o atendente.",
    );
    expect(orderingMessage({ accepting: false, reason: "painel_offline" }, NOW)).toBe(
      MESSAGES.pedirComAtendente,
    );
    expect(orderingMessage({ accepting: false, reason: "mesa_bloqueada" }, NOW)).toBe(
      MESSAGES.pedirComAtendente,
    );
    expect(
      orderingMessage(
        {
          accepting: false,
          reason: "fora_do_horario",
          next_open_at: "2026-11-18T21:00:00+00:00",
          timezone: "America/Sao_Paulo",
        },
        NOW,
      ),
    ).toBe("Pedidos pelo celular abrem às 18h");
    expect(
      orderingMessage({ accepting: false, reason: "fora_do_horario", next_open_at: null }, NOW),
    ).toBe(MESSAGES.fechadoSemHorario);
  });
});

describe("recusa -> HTTP", () => {
  const f = (refusal: Refusal) => refusalToFailure(refusal, NOW);

  it("mesa inválida: 404 (não encontrada, inativa) e 403 (bloqueada)", () => {
    for (const reason of ["nao_encontrada", "inativa"] as const) {
      expect(f({ ok: false, code: "mesa_invalida", reason })).toEqual({
        status: 404,
        body: {
          code: "mesa_invalida",
          reason,
          message: "Não reconhecemos este código. Chame um atendente, por favor.",
        },
      });
    }
    expect(f({ ok: false, code: "mesa_invalida", reason: "bloqueada" })).toEqual({
      status: 403,
      body: {
        code: "mesa_invalida",
        reason: "bloqueada",
        message: "No momento, peça direto com o atendente.",
      },
    });
  });

  it("pedidos fechados: 409 com o texto de cada motivo e os dados de apoio", () => {
    expect(f({ ok: false, code: "pedidos_fechados", reason: "desligado" })).toEqual({
      status: 409,
      body: { code: "pedidos_fechados", reason: "desligado", message: MESSAGES.pedirComAtendente },
    });
    expect(
      f({
        ok: false,
        code: "pedidos_fechados",
        reason: "pausado",
        paused_until: "2026-11-18T18:30:00+00:00",
      }),
    ).toEqual({
      status: 409,
      body: {
        code: "pedidos_fechados",
        reason: "pausado",
        message: "No momento, peça direto com o atendente.",
        paused_until: "2026-11-18T18:30:00+00:00",
      },
    });
    expect(f({ ok: false, code: "pedidos_fechados", reason: "painel_offline" }).body.message).toBe(
      "No momento, peça direto com o atendente.",
    );
    expect(
      f({
        ok: false,
        code: "pedidos_fechados",
        reason: "fora_do_horario",
        next_open_at: "2026-11-18T21:00:00+00:00",
        timezone: "America/Sao_Paulo",
      }),
    ).toEqual({
      status: 409,
      body: {
        code: "pedidos_fechados",
        reason: "fora_do_horario",
        message: "Pedidos pelo celular abrem às 18h",
        next_open_at: "2026-11-18T21:00:00+00:00",
      },
    });
  });

  it("muitos pedidos: 429", () => {
    expect(f({ ok: false, code: "muitos_pedidos", reason: "aparelho" })).toMatchObject({
      status: 429,
      body: { code: "muitos_pedidos", reason: "aparelho", message: MESSAGES.muitosPedidosAparelho },
    });
    const mesa = f({ ok: false, code: "muitos_pedidos", reason: "mesa" });
    expect(mesa.status).toBe(429);
    expect(mesa.body.message).toContain("chame um atendente");
  });

  it("esgotado: 409 com o nome da bebida, sem o motivo interno", () => {
    expect(
      f({
        ok: false,
        code: "esgotado",
        items: [{ product_id: ID, name: "Heineken long neck", reason: "removida" }],
      }),
    ).toEqual({
      status: 409,
      body: {
        code: "esgotado",
        message: "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
        items: [{ product_id: ID, name: "Heineken long neck" }],
      },
    });
  });

  it("pedido inválido: 422, com texto próprio para o que o cliente pode corrigir", () => {
    const body = (reason: PedidoInvalidoReason) =>
      f({ ok: false, code: "pedido_invalido", reason });
    expect(body("lista_vazia")).toMatchObject({
      status: 422,
      body: { message: MESSAGES.pedidoVazio },
    });
    expect(body("muitas_bebidas").body.message).toBe(MESSAGES.muitasBebidas);
    expect(body("quantidade_invalida").body.message).toBe(MESSAGES.quantidadeInvalida);
    expect(body("observacao_longa").body.message).toBe(MESSAGES.observacaoLonga);
    expect(body("bebida_inexistente").body.message).toBe(MESSAGES.bebidaInexistente);
    for (const reason of [
      "chave_reutilizada",
      "itens_formato",
      "bebida_invalida",
      "itens_repetidos",
      "total_alto",
      "parametros_ausentes",
    ] as const) {
      expect(body(reason)).toMatchObject({
        status: 422,
        body: { message: MESSAGES.falhaAoEnviar },
      });
    }
  });

  it("não cancelável: 409; não encontrado: 404", () => {
    expect(
      f({ ok: false, code: "nao_cancelavel", status: "preparing", cancelled_by: null }),
    ).toMatchObject({
      status: 409,
      body: {
        code: "nao_cancelavel",
        reason: "preparing",
        message: MESSAGES.naoCancelavelPreparando,
      },
    });
    expect(
      f({ ok: false, code: "nao_cancelavel", status: "delivered", cancelled_by: null }).body
        .message,
    ).toBe(MESSAGES.naoCancelavelEntregue);
    expect(
      f({ ok: false, code: "nao_cancelavel", status: "cancelled", cancelled_by: "staff" }).body
        .message,
    ).toBe(MESSAGES.naoCancelavelCancelado);
    expect(f({ ok: false, code: "nao_encontrado" })).toEqual({
      status: 404,
      body: { code: "nao_encontrado", message: "Não encontramos este pedido." },
    });
  });

  it("falhas fora do banco", () => {
    expect(FAILURES.internalSend()).toEqual({
      status: 500,
      body: {
        code: "erro_interno",
        message:
          'Não conseguimos enviar. Toque em "Tentar de novo". Se preferir, chame um atendente.',
      },
    });
    expect(FAILURES.invalidOrigin().status).toBe(403);
    expect(FAILURES.cancelDisabled()).toEqual({
      status: 410,
      body: { code: "cancelamento_desativado", message: MESSAGES.cancelamentoDesativado },
    });
    expect(FAILURES.bodyTooLarge().status).toBe(413);
    expect(FAILURES.unsupportedType().status).toBe(415);
    expect(FAILURES.invalidRequest().status).toBe(400);
  });

  it("recusa de item faltando -> HTTP", () => {
    expect(
      missingReportRefusalToFailure({ ok: false, code: "mesa_invalida", reason: "nao_encontrada" }),
    ).toEqual({
      status: 404,
      body: { code: "mesa_invalida", reason: "nao_encontrada", message: MESSAGES.mesaInvalida },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "nao_encontrado" })).toEqual({
      status: 404,
      body: { code: "nao_encontrado", message: MESSAGES.pedidoNaoEncontrado },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "comanda_fechada" })).toEqual({
      status: 409,
      body: { code: "comanda_fechada", message: MESSAGES.comandaFechada },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "pedido_cancelado" })).toEqual({
      status: 409,
      body: { code: "pedido_cancelado", message: MESSAGES.pedidoCancelado },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "ficha_fechada" })).toEqual({
      status: 409,
      body: { code: "ficha_fechada", message: MESSAGES.fichaFechada },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "muitos_avisos" })).toEqual({
      status: 429,
      body: { code: "muitos_avisos", message: MESSAGES.muitosAvisos },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "nota_longa" })).toEqual({
      status: 400,
      body: { code: "nota_longa", message: MESSAGES.notaLonga },
    });
    expect(
      missingReportRefusalToFailure({
        ok: false,
        code: "itens_invalidos",
        reason: "quantidade_invalida",
      }),
    ).toEqual({
      status: 400,
      body: {
        code: "itens_invalidos",
        reason: "quantidade_invalida",
        message: MESSAGES.requisicaoInvalida,
      },
    });
    expect(missingReportRefusalToFailure({ ok: false, code: "parametros_ausentes" })).toEqual({
      status: 400,
      body: { code: "parametros_ausentes", message: MESSAGES.requisicaoInvalida },
    });
  });

  it("recusa de apelido da ficha -> HTTP", () => {
    expect(
      tabLabelRefusalToFailure({ ok: false, code: "mesa_invalida", reason: "inativa" }),
    ).toEqual({
      status: 404,
      body: { code: "mesa_invalida", reason: "inativa", message: MESSAGES.mesaInvalida },
    });
    expect(tabLabelRefusalToFailure({ ok: false, code: "ficha_nao_encontrada" })).toEqual({
      status: 404,
      body: { code: "ficha_nao_encontrada", message: MESSAGES.fichaNaoEncontrada },
    });
    expect(tabLabelRefusalToFailure({ ok: false, code: "apelido_longo" })).toEqual({
      status: 400,
      body: { code: "apelido_longo", message: MESSAGES.apelidoLongo },
    });
    expect(
      tabLabelRefusalToFailure({
        ok: false,
        code: "pedido_invalido",
        reason: "parametros_ausentes",
      }),
    ).toEqual({
      status: 400,
      body: {
        code: "pedido_invalido",
        reason: "parametros_ausentes",
        message: MESSAGES.requisicaoInvalida,
      },
    });
  });
});
