import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  confirmacaoFecharFicha,
  confirmacaoFecharMesa,
  MENSAGENS_BALCAO,
  MENSAGENS_SUCESSO,
  mensagemDaRecusa,
  recusaPedeRebusca,
  TEXTOS_BALCAO,
  type RecusaBalcao,
} from "./mensagens";

const ID = "00000000-0000-4000-8000-000000000001";
const SQL = readFileSync(
  path.resolve(__dirname, "../../../supabase/migrations/20261118100200_balcao_funcoes.sql"),
  "utf8",
);

const RECUSAS: RecusaBalcao[] = [
  { ok: false, code: "sem_permissao" },
  { ok: false, code: "nao_encontrado" },
  { ok: false, code: "parametros_ausentes" },
  { ok: false, code: "estado_invalido", status: "delivered" },
  { ok: false, code: "estado_invalido", status: "cancelled" },
  { ok: false, code: "nao_cancelavel", status: "delivered" },
  { ok: false, code: "nao_cancelavel", status: "cancelled" },
  { ok: false, code: "prazo_expirado", delivered_at: "2026-11-18T10:00:00+00:00" },
  { ok: false, code: "motivo_invalido" },
  { ok: false, code: "texto_longo" },
  { ok: false, code: "pedidos_abertos", open_orders: 1 },
  { ok: false, code: "pedidos_abertos", open_orders: 3 },
  { ok: false, code: "minutos_invalidos" },
  { ok: false, code: "sem_bebidas" },
  { ok: false, code: "mesa_invalida", reason: "nao_encontrada" },
  { ok: false, code: "mesa_invalida", reason: "inativa" },
  {
    ok: false,
    code: "esgotado",
    items: [{ product_id: ID, name: "Heineken long neck", reason: "esgotado" }],
  },
  { ok: false, code: "pedido_invalido", reason: "lista_vazia" },
  { ok: false, code: "pedido_invalido", reason: "muitas_bebidas" },
  { ok: false, code: "pedido_invalido", reason: "quantidade_invalida" },
  { ok: false, code: "pedido_invalido", reason: "observacao_longa" },
  { ok: false, code: "pedido_invalido", reason: "bebida_inexistente" },
  { ok: false, code: "pedido_invalido", reason: "chave_reutilizada" },
  { ok: false, code: "pedido_invalido", reason: "total_alto" },
  { ok: false, code: "ficha_invalida" },
  { ok: false, code: "apelido_longo" },
  { ok: false, code: "ficha_fechada" },
  { ok: false, code: "mesma_ficha" },
  { ok: false, code: "comandas_diferentes" },
  { ok: false, code: "comanda_fechada" },
  { ok: false, code: "motivo_obrigatorio" },
  { ok: false, code: "motivo_longo" },
  { ok: false, code: "itens_invalidos" },
  { ok: false, code: "fora_do_prazo" },
  { ok: false, code: "item_invalido" },
  { ok: false, code: "pedido_invalido" },
];

describe("mensagens do painel", () => {
  it("toda recusa tem uma mensagem em português, curta e sem termo técnico", () => {
    for (const recusa of RECUSAS) {
      const texto = mensagemDaRecusa(recusa);
      const nome = JSON.stringify(recusa);
      expect(texto.length, nome).toBeGreaterThan(10);
      expect(texto.length, nome).toBeLessThan(120);
      expect(texto, nome).toMatch(/[.?]$/);
      expect(texto, nome).not.toMatch(/erro|null|undefined|código|code|rpc|sql|banco|500/i);
    }
  });

  it("cobre todos os códigos que o SQL das funções do balcão devolve", () => {
    const noSql = new Set([...SQL.matchAll(/'code', '([a-z_]+)'/g)].map((m) => m[1]));
    const cobertos = new Set(RECUSAS.map((r) => r.code));
    for (const codigo of noSql) expect(cobertos.has(codigo as never), codigo).toBe(true);
  });

  it("textos que o funcionário lê, por recusa", () => {
    const m = (r: RecusaBalcao) => mensagemDaRecusa(r);
    expect(m({ ok: false, code: "estado_invalido", status: "delivered" })).toBe(
      "Este pedido já foi entregue.",
    );
    expect(m({ ok: false, code: "nao_cancelavel", status: "delivered" })).toBe(
      "Este pedido já foi entregue e não dá mais para recusar.",
    );
    expect(m({ ok: false, code: "nao_cancelavel", status: "cancelled" })).toBe(
      "Este pedido já foi cancelado.",
    );
    expect(m({ ok: false, code: "prazo_expirado", delivered_at: "x" })).toBe(
      "Passaram mais de 5 minutos da entrega. Não dá mais para desfazer.",
    );
    expect(m({ ok: false, code: "pedidos_abertos", open_orders: 1 })).toBe(
      "Há 1 pedido em aberto. Fechar a mesa assim mesmo?",
    );
    expect(m({ ok: false, code: "pedidos_abertos", open_orders: 3 })).toBe(
      "Há 3 pedidos em aberto. Fechar a mesa assim mesmo?",
    );
    expect(m({ ok: false, code: "minutos_invalidos" })).toBe(MENSAGENS_BALCAO.minutosInvalidos);
    expect(m({ ok: false, code: "mesa_invalida", reason: "inativa" })).toBe(
      "Esta mesa está desativada.",
    );
    expect(m(RECUSAS.find((r) => r.code === "esgotado")!)).toBe(
      "Heineken long neck acabou de esgotar. Tire do pedido para continuar.",
    );
    expect(m({ ok: false, code: "pedido_invalido", reason: "chave_reutilizada" })).toBe(
      MENSAGENS_BALCAO.pedidoNaoLancado,
    );
    expect(m({ ok: false, code: "pedido_invalido" })).toBe(MENSAGENS_BALCAO.pedidoNaoEditavel);
    expect(m({ ok: false, code: "apelido_longo" })).toBe(MENSAGENS_BALCAO.apelidoLongo);
    expect(m({ ok: false, code: "ficha_fechada" })).toBe(MENSAGENS_BALCAO.fichaFechada);
    expect(m({ ok: false, code: "mesma_ficha" })).toBe(MENSAGENS_BALCAO.mesmaFicha);
    expect(m({ ok: false, code: "comandas_diferentes" })).toBe(MENSAGENS_BALCAO.comandasDiferentes);
    expect(m({ ok: false, code: "comanda_fechada" })).toBe(MENSAGENS_BALCAO.comandaFechada);
    expect(m({ ok: false, code: "motivo_obrigatorio" })).toBe(MENSAGENS_BALCAO.motivoObrigatorio);
    expect(m({ ok: false, code: "motivo_longo" })).toBe(MENSAGENS_BALCAO.motivoLongo);
    expect(m({ ok: false, code: "itens_invalidos" })).toBe(MENSAGENS_BALCAO.itensInvalidos);
    expect(m({ ok: false, code: "fora_do_prazo" })).toBe(MENSAGENS_BALCAO.foraDoPrazo);
    expect(m({ ok: false, code: "item_invalido" })).toBe(MENSAGENS_BALCAO.itemInvalido);
    expect(confirmacaoFecharMesa(2)).toBe("Há 2 pedidos em aberto. Fechar a mesa assim mesmo?");
    expect(confirmacaoFecharFicha(1)).toBe("Há 1 pedido em aberto. Fechar a ficha assim mesmo?");
    expect(confirmacaoFecharFicha(3)).toBe("Há 3 pedidos em aberto. Fechar a ficha assim mesmo?");
  });

  it("recusa de tela desatualizada pede rebusca; recusa de entrada ou permissão não", () => {
    expect(recusaPedeRebusca({ ok: false, code: "nao_encontrado" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "estado_invalido", status: "delivered" })).toBe(
      true,
    );
    expect(recusaPedeRebusca({ ok: false, code: "prazo_expirado", delivered_at: "x" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "ficha_invalida" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "ficha_fechada" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "comanda_fechada" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "comandas_diferentes" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "mesma_ficha" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "item_invalido" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "fora_do_prazo" })).toBe(true);
    expect(recusaPedeRebusca({ ok: false, code: "motivo_invalido" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "sem_permissao" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "minutos_invalidos" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "apelido_longo" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "motivo_obrigatorio" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "motivo_longo" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "itens_invalidos" })).toBe(false);
    expect(recusaPedeRebusca({ ok: false, code: "pedido_invalido" })).toBe(false);
  });

  it("mensagens de sucesso", () => {
    expect(MENSAGENS_SUCESSO.avancou("preparing")).toBe("Pedido em preparo.");
    expect(MENSAGENS_SUCESSO.avancou("delivered")).toBe("Pedido entregue.");
    expect(MENSAGENS_SUCESSO.mesaFechada(12, false, 0)).toBe("Mesa 12 fechada.");
    expect(MENSAGENS_SUCESSO.mesaFechada(12, true, 1)).toBe(
      "Mesa 12 fechada com 1 pedido em aberto.",
    );
    expect(MENSAGENS_SUCESSO.mesaFechada(12, true, 2)).toBe(
      "Mesa 12 fechada com 2 pedidos em aberto.",
    );
    expect(MENSAGENS_SUCESSO.mesaBloqueada(4, true)).toContain("bloqueados na Mesa 4");
    expect(MENSAGENS_SUCESSO.mesaBloqueada(4, false)).toContain("liberados na Mesa 4");
    expect(MENSAGENS_SUCESSO.pausou(20)).toBe("Pedidos pelo celular pausados por 20 minutos.");
    expect(MENSAGENS_SUCESSO.lancou(28, 12)).toBe("Pedido 28 lançado para a Mesa 12.");
    expect(MENSAGENS_SUCESSO.fichaFechada(2, false, 0)).toBe("Ficha 2 fechada.");
    expect(MENSAGENS_SUCESSO.fichaFechada(2, true, 1)).toBe(
      "Ficha 2 fechada com 1 pedido em aberto.",
    );
    expect(MENSAGENS_SUCESSO.fichaFechada(2, true, 2)).toBe(
      "Ficha 2 fechada com 2 pedidos em aberto.",
    );
    expect(MENSAGENS_SUCESSO.fichaJaFechada).toBe("A ficha já estava fechada.");
    expect(MENSAGENS_SUCESSO.fichaRenomeada(2, "João")).toBe('Ficha 2 chamada de "João".');
    expect(MENSAGENS_SUCESSO.fichaRenomeada(2, null)).toBe("Nome da Ficha 2 removido.");
    expect(MENSAGENS_SUCESSO.fichasJuntadas(1, 2, 0)).toBe("Ficha 1 juntada na Ficha 2.");
    expect(MENSAGENS_SUCESSO.fichasJuntadas(1, 2, 1)).toBe(
      "Ficha 1 juntada na Ficha 2 (1 pedido movido).",
    );
    expect(MENSAGENS_SUCESSO.fichasJuntadas(1, 2, 3)).toBe(
      "Ficha 1 juntada na Ficha 2 (3 pedidos movidos).",
    );
    expect(MENSAGENS_SUCESSO.fichaCriada(3, 5, null)).toBe("Ficha 3 aberta na Mesa 5.");
    expect(MENSAGENS_SUCESSO.fichaCriada(3, 5, "Varanda")).toBe(
      "Ficha 3 (Varanda) aberta na Mesa 5.",
    );
    expect(MENSAGENS_SUCESSO.faltaResolvida).toBe("Aviso de falta resolvido.");
    expect(MENSAGENS_SUCESSO.faltaJaResolvida).toBe("Outro painel já resolveu este aviso.");
    expect(MENSAGENS_SUCESSO.pedidoEditado).toBe("Itens do pedido atualizados.");
    expect(MENSAGENS_SUCESSO.pedidoCanceladoNaEdicao).toBe(
      "Pedido cancelado porque todos os itens foram removidos.",
    );
  });

  it("textos fixos da seção 10 da preparação, palavra por palavra", () => {
    expect(TEXTOS_BALCAO.iniciarTurno).toBe("Iniciar turno");
    expect(TEXTOS_BALCAO.confereSom).toBe("Ouviu o som?");
    expect(TEXTOS_BALCAO.filaVazia).toBe("Nenhum pedido esperando.");
    expect(TEXTOS_BALCAO.comecarPreparo).toBe("Começar preparo");
    expect(TEXTOS_BALCAO.marcarEntregue).toBe("Marcar como entregue");
    expect(TEXTOS_BALCAO.semConexao).toBe(
      "SEM CONEXÃO. Os pedidos novos não estão chegando. Confira a internet.",
    );
    expect(TEXTOS_BALCAO.reconectado).toBe("Reconectado. Pedidos atualizados.");
    expect(TEXTOS_BALCAO.somBloqueado).toBe(
      "O som está desligado neste navegador. Clique aqui para ligar.",
    );
    expect(TEXTOS_BALCAO.planta).toBe("Aqui terá a planta 2D do salão");
  });
});
