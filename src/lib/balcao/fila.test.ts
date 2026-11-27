import { describe, expect, it } from "vitest";
import { chamado, iso, pedido, uuid } from "../../../tests/apoio/balcao";
import type { PanelMissingReport } from "./contratos";
import {
  agruparFila,
  codificarEspera,
  decidirTecla,
  decodificarEspera,
  duracaoCurta,
  etiquetaDaFicha,
  etiquetaDeOrigem,
  horaNoFuso,
  maisAntigoPrimeiro,
  minutosDeEspera,
  ordemDeNavegacao,
  ordenarChamados,
  ordenarFaltas,
  proximaSelecao,
  proximoDepoisDeConcluir,
  resumoDeBebidas,
  rotuloDaFalta,
  rotuloDeEspera,
  rotuloDeTempo,
  rotuloDoAvanco,
  rotuloDoChamado,
  tempoMedioTexto,
  type EntradaDeTecla,
} from "./fila";

const T0 = Date.parse("2026-11-18T22:00:00Z");

function falta(sobrescrever: Partial<PanelMissingReport> = {}): PanelMissingReport {
  return {
    id: uuid(),
    order_public_id: uuid(),
    daily_number: 1,
    order_item_id: uuid(),
    product_id: uuid(),
    product_name: "Chope Brahma",
    unit_price_cents: 1400,
    ordered_quantity: 2,
    missing_quantity: 1,
    reason: "missing",
    note: null,
    table_id: uuid(),
    table_number: 12,
    session_id: uuid(),
    tab_id: null,
    tab_number: null,
    tab_label: null,
    created_at: iso(T0),
    ...sobrescrever,
  };
}

describe("agrupamento e ordem da fila", () => {
  it("NOVOS e EM PREPARO, o mais antigo no topo de cada grupo", () => {
    const n2 = pedido({ criadoEmMs: T0 - 60_000, daily_number: 2 });
    const n1 = pedido({ criadoEmMs: T0 - 180_000, daily_number: 1 });
    const p2 = pedido({ criadoEmMs: T0 - 120_000, daily_number: 4, status: "preparing" });
    const p1 = pedido({ criadoEmMs: T0 - 300_000, daily_number: 3, status: "preparing" });
    const grupos = agruparFila([n2, p2, n1, p1]);
    expect(grupos.novos.map((o) => o.daily_number)).toEqual([1, 2]);
    expect(grupos.emPreparo.map((o) => o.daily_number)).toEqual([3, 4]);
  });

  it("empate na hora de criação decide pelo número do dia; a lista de entrada não muda", () => {
    const a = pedido({ criadoEmMs: T0, daily_number: 8 });
    const b = pedido({ criadoEmMs: T0, daily_number: 7 });
    const entrada = [a, b];
    expect(maisAntigoPrimeiro(entrada).map((o) => o.daily_number)).toEqual([7, 8]);
    expect(entrada[0]).toBe(a);
  });

  it("aceita microssegundos do Postgres na ordenação", () => {
    const depois = pedido({ created_at: "2026-11-18T22:00:00.900000+00:00" });
    const antes = pedido({ created_at: "2026-11-18T22:00:00.100000+00:00" });
    expect(maisAntigoPrimeiro([depois, antes])[0]).toBe(antes);
  });

  it("fila vazia dá dois grupos vazios", () => {
    expect(agruparFila([])).toEqual({ novos: [], emPreparo: [] });
  });

  it("os chamados entram na ordem de chegada", () => {
    const tarde = chamado({ created_at: iso(T0) });
    const cedo = chamado({ created_at: iso(T0 - 60_000) });
    expect(ordenarChamados([tarde, cedo])).toEqual([cedo, tarde]);
  });

  it("os avisos de falta entram do mais antigo para o mais recente", () => {
    const tarde = falta({ created_at: iso(T0), daily_number: 2 });
    const cedo = falta({ created_at: iso(T0 - 60_000), daily_number: 1 });
    const mesmoHorarioMenor = falta({ created_at: iso(T0 - 60_000), daily_number: 0 });
    expect(ordenarFaltas([tarde, cedo, mesmoHorarioMenor])).toEqual([
      mesmoHorarioMenor,
      cedo,
      tarde,
    ]);
  });

  it("as setas percorrem NOVOS e depois EM PREPARO", () => {
    const n = pedido({ criadoEmMs: T0 - 1000 });
    const p = pedido({ criadoEmMs: T0 - 9000, status: "preparing" });
    expect(ordemDeNavegacao(agruparFila([p, n]))).toEqual([n.public_id, p.public_id]);
  });
});

describe("rótulos de tempo", () => {
  it("minutos inteiros, nunca negativos", () => {
    expect(minutosDeEspera(0)).toBe(0);
    expect(minutosDeEspera(59.9)).toBe(0);
    expect(minutosDeEspera(60)).toBe(1);
    expect(minutosDeEspera(419)).toBe(6);
    expect(minutosDeEspera(-30)).toBe(0);
  });

  it("duração curta passa de minutos para horas", () => {
    expect(duracaoCurta(7)).toBe("7 min");
    expect(duracaoCurta(60)).toBe("1 h");
    expect(duracaoCurta(65)).toBe("1 h 05 min");
    expect(duracaoCurta(135)).toBe("2 h 15 min");
  });

  it("'agora' no primeiro minuto e 'há N min' depois", () => {
    expect(rotuloDeTempo(0)).toBe("agora");
    expect(rotuloDeTempo(1)).toBe("há 1 min");
    expect(rotuloDeTempo(70)).toBe("há 1 h 10 min");
  });

  it("espera junto da faixa: normal, atenção e ATRASADO (a cor nunca vem sozinha)", () => {
    expect(rotuloDeEspera(2, "normal")).toBe("há 2 min");
    expect(rotuloDeEspera(4, "atencao")).toBe("há 4 min · atenção");
    expect(rotuloDeEspera(7, "atrasado")).toBe("há 7 min · ATRASADO");
    expect(rotuloDeEspera(0, "atencao")).toBe("agora · atenção");
  });

  it("espera e faixa viram um número só, e voltam", () => {
    // 180 s e 360 s são os padrões do restaurante
    for (const [segundos, minutos, faixa] of [
      [0, 0, "normal"],
      [119, 1, "normal"],
      [179, 2, "normal"],
      [180, 3, "atencao"],
      [359, 5, "atencao"],
      [360, 6, "atrasado"],
      [3_700, 61, "atrasado"],
    ] as const) {
      expect(decodificarEspera(codificarEspera(segundos, 180, 360))).toEqual({ minutos, faixa });
    }
    expect(decodificarEspera(-1)).toEqual({ minutos: 0, faixa: "normal" });
  });

  it("o código só muda quando o minuto ou a faixa mudam (não a cada segundo)", () => {
    expect(codificarEspera(61, 180, 360)).toBe(codificarEspera(119, 180, 360));
    expect(codificarEspera(119, 180, 360)).not.toBe(codificarEspera(120, 180, 360));
    // limite configurável fora de um minuto redondo: a faixa muda no meio do minuto
    expect(codificarEspera(149, 150, 360)).not.toBe(codificarEspera(150, 150, 360));
  });

  it("tempo médio do turno", () => {
    expect(tempoMedioTexto(null)).toBe("—");
    expect(tempoMedioTexto(42)).toBe("42 s");
    expect(tempoMedioTexto(240)).toBe("4 min");
    expect(tempoMedioTexto(270)).toBe("4 min 30 s");
    expect(tempoMedioTexto(Number.NaN)).toBe("—");
  });

  it("hora no fuso do restaurante", () => {
    expect(horaNoFuso(Date.parse("2026-11-18T22:47:00Z"), "America/Sao_Paulo")).toBe("19:47");
    expect(horaNoFuso(Date.parse("2026-11-18T22:47:00Z"), "UTC")).toBe("22:47");
    // fuso desconhecido não derruba a barra
    expect(horaNoFuso(Date.parse("2026-11-18T22:47:00Z"), "Lugar/Nenhum")).toMatch(/^\d\d:\d\d$/);
  });
});

describe("cartão e detalhe", () => {
  it("resumo das bebidas corta e conta o que ficou de fora", () => {
    const itens = [1, 2, 3, 4, 5, 6].map((n) => ({ quantity: n, name: `Bebida ${n}` }));
    const r = resumoDeBebidas(itens, 4);
    expect(r.linhas).toHaveLength(4);
    expect(r.restantes).toBe(2);
    expect(resumoDeBebidas(itens.slice(0, 2)).restantes).toBe(0);
  });

  it("origem do pedido: teste e lançado pelo balcão aparecem; do celular não leva selo", () => {
    expect(etiquetaDeOrigem("test")).toBe("TESTE");
    expect(etiquetaDeOrigem("staff")).toBe("lançado pelo balcão");
    expect(etiquetaDeOrigem("qr")).toBeNull();
  });

  it("botão principal: começar preparo e depois entregar; modo simples entrega direto", () => {
    expect(rotuloDoAvanco("pending", false)).toBe("Começar preparo");
    expect(rotuloDoAvanco("preparing", false)).toBe("Marcar como entregue");
    expect(rotuloDoAvanco("pending", true)).toBe("Marcar como entregue");
  });

  it("chamado de atendente e de conta", () => {
    expect(rotuloDoChamado("waiter")).toBe("CHAMANDO ATENDENTE");
    expect(rotuloDoChamado("bill")).toBe("QUERO A CONTA");
  });

  it("rótulo da falta e etiqueta da ficha", () => {
    expect(rotuloDaFalta("missing")).toBe("FALTOU BEBIDA");
    expect(rotuloDaFalta("wrong_item")).toBe("VEIO ERRADO");

    expect(etiquetaDaFicha(null, "João")).toBeNull();
    expect(etiquetaDaFicha(undefined, null)).toBeNull();
    expect(etiquetaDaFicha(2, null)).toBe("Ficha 2");
    expect(etiquetaDaFicha(2, "   ")).toBe("Ficha 2");
    expect(etiquetaDaFicha(2, " João ")).toBe("Ficha 2 · João");
  });
});

describe("teclado da fila", () => {
  const solto = { editavel: false, interativo: false, cartaoDaFila: null };
  const tecla = (key: string, resto: Partial<EntradaDeTecla> = {}): EntradaDeTecla => ({
    key,
    ctrl: false,
    alt: false,
    meta: false,
    repeticao: false,
    alvo: solto,
    dialogoAberto: false,
    ...resto,
  });

  it("setas sobem e descem; Enter avança o selecionado", () => {
    expect(decidirTecla(tecla("ArrowUp"))).toBe("anterior");
    expect(decidirTecla(tecla("ArrowDown"))).toBe("proximo");
    expect(decidirTecla(tecla("Enter"))).toBe("avancar");
    expect(decidirTecla(tecla("a"))).toBeNull();
  });

  it("não dispara em campos de texto, listas de escolha ou texto editável", () => {
    const campo = { ...solto, editavel: true, interativo: true };
    expect(decidirTecla(tecla("Enter", { alvo: campo }))).toBeNull();
    expect(decidirTecla(tecla("ArrowDown", { alvo: campo }))).toBeNull();
  });

  it("não dispara com folha aberta nem com Ctrl, Alt ou Meta", () => {
    expect(decidirTecla(tecla("Enter", { dialogoAberto: true }))).toBeNull();
    expect(decidirTecla(tecla("ArrowDown", { dialogoAberto: true }))).toBeNull();
    expect(decidirTecla(tecla("Enter", { ctrl: true }))).toBeNull();
    expect(decidirTecla(tecla("ArrowUp", { alt: true }))).toBeNull();
    expect(decidirTecla(tecla("Enter", { meta: true }))).toBeNull();
  });

  it("Enter num botão é do botão; no cartão da fila só avança se ele é o selecionado", () => {
    const botao = { ...solto, interativo: true };
    expect(decidirTecla(tecla("Enter", { alvo: botao }))).toBeNull();
    const cartao = (selecionado: boolean) => ({
      ...solto,
      interativo: true,
      cartaoDaFila: { selecionado },
    });
    expect(decidirTecla(tecla("Enter", { alvo: cartao(true) }))).toBe("avancar");
    expect(decidirTecla(tecla("Enter", { alvo: cartao(false) }))).toBeNull();
    // as setas funcionam com o foco num botão ou cartão
    expect(decidirTecla(tecla("ArrowDown", { alvo: cartao(true) }))).toBe("proximo");
  });

  it("Enter segurado não avança duas vezes", () => {
    expect(decidirTecla(tecla("Enter", { repeticao: true }))).toBeNull();
  });

  it("a seta escolhe o primeiro sem seleção, anda de um em um e para nas pontas", () => {
    const ordem = ["a", "b", "c"];
    expect(proximaSelecao(ordem, null, "proximo")).toBe("a");
    expect(proximaSelecao(ordem, null, "anterior")).toBe("a");
    expect(proximaSelecao(ordem, "a", "proximo")).toBe("b");
    expect(proximaSelecao(ordem, "c", "proximo")).toBe("c");
    expect(proximaSelecao(ordem, "b", "anterior")).toBe("a");
    expect(proximaSelecao(ordem, "a", "anterior")).toBe("a");
    expect(proximaSelecao(ordem, "sumiu", "proximo")).toBe("a");
    expect(proximaSelecao([], "a", "proximo")).toBeNull();
  });

  it("Esc limpa a seleção e E/e abrem esgotados, respeitando bloqueios de contexto", () => {
    const campo = { ...solto, editavel: true, interativo: true };
    const botao = { ...solto, interativo: true };

    expect(decidirTecla(tecla("Escape"))).toBe("limpar");
    expect(decidirTecla(tecla("Escape", { alvo: botao }))).toBe("limpar");
    expect(decidirTecla(tecla("Escape", { alvo: campo }))).toBeNull();
    expect(decidirTecla(tecla("Escape", { dialogoAberto: true }))).toBeNull();
    expect(decidirTecla(tecla("Escape", { ctrl: true }))).toBeNull();
    expect(decidirTecla(tecla("Escape", { repeticao: true }))).toBeNull();

    expect(decidirTecla(tecla("e"))).toBe("esgotados");
    expect(decidirTecla(tecla("E"))).toBe("esgotados");
    expect(decidirTecla(tecla("e", { alvo: botao }))).toBe("esgotados");
    expect(decidirTecla(tecla("e", { alvo: campo }))).toBeNull();
    expect(decidirTecla(tecla("E", { dialogoAberto: true }))).toBeNull();
    expect(decidirTecla(tecla("e", { repeticao: true }))).toBeNull();
    expect(decidirTecla(tecla("e", { ctrl: true }))).toBeNull();
    expect(decidirTecla(tecla("e", { alt: true }))).toBeNull();
    expect(decidirTecla(tecla("e", { meta: true }))).toBeNull();
  });

  it("auto-seleciona o próximo pedido após concluir (ou o anterior se era o último)", () => {
    expect(proximoDepoisDeConcluir(["a", "b", "c"], "a")).toBe("b");
    expect(proximoDepoisDeConcluir(["a", "b", "c"], "b")).toBe("c");
    expect(proximoDepoisDeConcluir(["a", "b", "c"], "c")).toBe("b");
    expect(proximoDepoisDeConcluir(["a"], "a")).toBeNull();
    expect(proximoDepoisDeConcluir(["b", "c"], "sumiu")).toBe("b");
    expect(proximoDepoisDeConcluir([], "a")).toBeNull();
  });
});
