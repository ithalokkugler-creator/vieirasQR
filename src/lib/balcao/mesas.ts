import type {
  PanelHistoryEntry,
  PanelMissingReport,
  PanelOrder,
  PanelServiceCall,
  PanelSessionTab,
  PanelSnapshot,
} from "./contratos";
import { numeroDaBusca } from "./historico";
import { parseInstante } from "./relogio";

/**
 * Estado das mesas para a tela S2, derivado do retrato do painel (sem consulta nova): cada mesa ativa
 * (a mesa técnica nem vem no retrato) ganha um estado de uma palavra, o tempo da comanda aberta e o
 * total estimado.
 */

export type EstadoMesa =
  "livre" | "ocupada" | "novo" | "em_preparo" | "chamando" | "faltando" | "bloqueada";

export const ROTULO_ESTADO_MESA: Record<EstadoMesa, string> = {
  livre: "LIVRE",
  ocupada: "OCUPADA",
  novo: "PEDIDO NOVO",
  em_preparo: "EM PREPARO",
  chamando: "CHAMANDO",
  faltando: "ITEM FALTANDO",
  bloqueada: "BLOQUEADA",
};

export type LinhaDaMesa = {
  id: string;
  numero: number;
  estado: EstadoMesa;
  /** pedidos pelo celular bloqueados (aparece como selo também quando o estado é outro) */
  bloqueada: boolean;
  /** comanda aberta desde (texto do banco) */
  abertaEm: string | null;
  /** total estimado da comanda aberta */
  totalCents: number | null;
  pedidosAbertos: number;
  chamados: number;
  faltas: number;
  fichasAbertas: number;
};

type EntradaMesas = Pick<PanelSnapshot, "tables" | "orders" | "service_calls" | "missing_reports">;

/**
 * Prioridade do estado: faltando > chamando > pedido novo > em preparo > bloqueada > ocupada
 * (comanda aberta) > livre. O que pede ação do balcão sempre aparece primeiro.
 */
export function estadoDaMesa(entrada: {
  faltas?: number;
  chamados: number;
  pendentes: number;
  emPreparo: number;
  bloqueada: boolean;
  temComanda: boolean;
}): EstadoMesa {
  if ((entrada.faltas ?? 0) > 0) return "faltando";
  if (entrada.chamados > 0) return "chamando";
  if (entrada.pendentes > 0) return "novo";
  if (entrada.emPreparo > 0) return "em_preparo";
  if (entrada.bloqueada) return "bloqueada";
  if (entrada.temComanda) return "ocupada";
  return "livre";
}

export function linhasDeMesas(snapshot: EntradaMesas): LinhaDaMesa[] {
  const pendentes = new Map<string, number>();
  const emPreparo = new Map<string, number>();
  for (const pedido of snapshot.orders) {
    const mapa = pedido.status === "pending" ? pendentes : emPreparo;
    mapa.set(pedido.table_id, (mapa.get(pedido.table_id) ?? 0) + 1);
  }
  const chamados = new Map<string, number>();
  for (const chamado of snapshot.service_calls) {
    chamados.set(chamado.table_id, (chamados.get(chamado.table_id) ?? 0) + 1);
  }
  const faltas = new Map<string, number>();
  for (const falta of snapshot.missing_reports ?? []) {
    faltas.set(falta.table_id, (faltas.get(falta.table_id) ?? 0) + 1);
  }

  return snapshot.tables
    .filter((mesa) => mesa.active)
    .map((mesa) => {
      const p = pendentes.get(mesa.id) ?? 0;
      const e = emPreparo.get(mesa.id) ?? 0;
      const c = chamados.get(mesa.id) ?? 0;
      const f = faltas.get(mesa.id) ?? 0;
      const fichasAbertas = mesa.session?.tabs
        ? mesa.session.tabs.filter((t) => t.closed_at === null).length
        : 0;
      return {
        id: mesa.id,
        numero: mesa.number,
        estado: estadoDaMesa({
          faltas: f,
          chamados: c,
          pendentes: p,
          emPreparo: e,
          bloqueada: mesa.ordering_blocked,
          temComanda: mesa.session !== null,
        }),
        bloqueada: mesa.ordering_blocked,
        abertaEm: mesa.session?.opened_at ?? null,
        totalCents: mesa.session ? mesa.session.total_cents : null,
        pedidosAbertos: p + e,
        chamados: c,
        faltas: f,
        fichasAbertas,
      };
    })
    .sort((a, b) => a.numero - b.numero);
}

export type ComandaDaMesa = {
  /** pedidos novos e em preparo da mesa, mais antigo primeiro */
  abertos: PanelOrder[];
  /** entregues e recusados DESTA comanda (do dia), mais recente primeiro */
  encerrados: PanelHistoryEntry[];
  chamados: PanelServiceCall[];
  faltas: PanelMissingReport[];
  fichas: PanelSessionTab[];
};

/**
 * Os pedidos, chamados, faltas e fichas da comanda de uma mesa. Quando o histórico traz
 * `session_id`, filtra diretamente pela comanda atual; em retratos antigos sem `session_id`,
 * usa os pedidos criados depois da abertura da comanda (mesa sem comanda: só os abertos).
 */
export function comandaDaMesa(
  snapshot: Pick<
    PanelSnapshot,
    "orders" | "history" | "service_calls" | "tables" | "missing_reports"
  >,
  tableId: string,
): ComandaDaMesa {
  const mesa = snapshot.tables.find((m) => m.id === tableId);
  const abertos = snapshot.orders
    .filter((o) => o.table_id === tableId)
    .sort((a, b) => parseInstante(a.created_at) - parseInstante(b.created_at));
  const chamados = snapshot.service_calls
    .filter((c) => c.table_id === tableId)
    .sort((a, b) => parseInstante(a.created_at) - parseInstante(b.created_at));
  const faltas = (snapshot.missing_reports ?? [])
    .filter((m) => m.table_id === tableId)
    .sort((a, b) => parseInstante(a.created_at) - parseInstante(b.created_at));
  const fichas = [...(mesa?.session?.tabs ?? [])].sort((a, b) => a.tab_number - b.tab_number);
  const sessao = mesa?.session ?? null;
  const abertura = sessao ? parseInstante(sessao.opened_at) : Number.NaN;
  const encerrados =
    mesa && sessao
      ? snapshot.history.filter((h) =>
          h.session_id
            ? h.session_id === sessao.id
            : h.table_number === mesa.number && parseInstante(h.created_at) >= abertura,
        )
      : [];
  return { abertos, encerrados, chamados, faltas, fichas };
}

// ---------------------------------------------------------------------------------------
// Filtros, busca e ordenação por prioridade
// ---------------------------------------------------------------------------------------
export type FiltroMesa = "todas" | "atencao" | "ocupadas" | "livres";

export type ContadoresDeMesas = Record<FiltroMesa, number>;

const PRIORIDADE_ESTADO: Record<EstadoMesa, number> = {
  faltando: 0,
  chamando: 1,
  novo: 2,
  em_preparo: 3,
  bloqueada: 4,
  ocupada: 5,
  livre: 6,
};

const ESTADOS_ATENCAO: ReadonlySet<EstadoMesa> = new Set([
  "faltando",
  "chamando",
  "novo",
  "em_preparo",
  "bloqueada",
]);

/** Mesas não livres ordenadas pela urgência do estado e, no empate, pelo número. */
export function mesasAtivasPorPrioridade(linhas: readonly LinhaDaMesa[]): LinhaDaMesa[] {
  return linhas
    .filter((l) => l.estado !== "livre")
    .sort(
      (a, b) => PRIORIDADE_ESTADO[a.estado] - PRIORIDADE_ESTADO[b.estado] || a.numero - b.numero,
    );
}

export function contarMesasPorFiltro(linhas: readonly LinhaDaMesa[]): ContadoresDeMesas {
  let atencao = 0;
  let ocupadas = 0;
  let livres = 0;
  for (const linha of linhas) {
    if (linha.estado === "livre") {
      livres += 1;
    } else {
      ocupadas += 1;
      if (ESTADOS_ATENCAO.has(linha.estado)) atencao += 1;
    }
  }
  return {
    todas: linhas.length,
    atencao,
    ocupadas,
    livres,
  };
}

export function filtrarMesas(
  linhas: readonly LinhaDaMesa[],
  filtro: FiltroMesa,
  busca = "",
): LinhaDaMesa[] {
  const numero = numeroDaBusca(busca);
  return linhas.filter((linha) => {
    if (filtro === "atencao" && !ESTADOS_ATENCAO.has(linha.estado)) return false;
    if (filtro === "ocupadas" && linha.estado === "livre") return false;
    if (filtro === "livres" && linha.estado !== "livre") return false;
    if (numero !== "" && !String(linha.numero).startsWith(numero)) return false;
    return true;
  });
}
