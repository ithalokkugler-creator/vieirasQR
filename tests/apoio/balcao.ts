import type {
  PanelHistoryEntry,
  PanelOrder,
  PanelServiceCall,
  PanelSnapshot,
  PanelTable,
} from "../../src/lib/balcao/contratos";

/**
 * Montadores de retrato do painel para os testes unitários (contrato, detecção, conexão).
 * Tudo com ids de formato válido (uuid) e datas ISO com microssegundos, como o Postgres devolve.
 */

let contador = 0;
export function uuid(): string {
  contador += 1;
  return `00000000-0000-4000-8000-${String(contador).padStart(12, "0")}`;
}

export const RESTAURANTE_ID = "11111111-1111-4111-8111-111111111111";

export const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "000+00:00");

export function pedido(
  sobrescrever: Partial<PanelOrder> & { criadoEmMs?: number } = {},
): PanelOrder {
  const { criadoEmMs, ...resto } = sobrescrever;
  return {
    public_id: uuid(),
    daily_number: 1,
    table_id: uuid(),
    table_number: 12,
    session_id: null,
    status: "pending",
    source: "qr",
    note: null,
    total_cents: 2800,
    created_at: iso(criadoEmMs ?? 1_000_000),
    seen_at: null,
    accepted_at: null,
    items: [
      {
        name: "Chope Brahma",
        quantity: 2,
        unit_price_cents: 1400,
        is_alcoholic: true,
        image_thumb_path: null,
      },
    ],
    ...resto,
  };
}

export function chamado(sobrescrever: Partial<PanelServiceCall> = {}): PanelServiceCall {
  return {
    id: uuid(),
    kind: "waiter",
    table_id: uuid(),
    table_number: 9,
    created_at: iso(1_000_000),
    ...sobrescrever,
  };
}

export function retrato(
  sobrescrever: Partial<Omit<PanelSnapshot, "restaurant">> & {
    serverMs?: number;
    restaurant?: Partial<PanelSnapshot["restaurant"]>;
  } = {},
): PanelSnapshot {
  const { serverMs, restaurant, ...resto } = sobrescrever;
  return {
    ok: true,
    server_time: iso(serverMs ?? 1_000_000),
    business_day: "2026-11-18",
    restaurant: {
      id: RESTAURANTE_ID,
      name: "Vieiras",
      timezone: "America/Sao_Paulo",
      simple_mode: false,
      warn_after_s: 180,
      late_after_s: 360,
      ordering_enabled: true,
      paused_until: null,
      ordering: { accepting: true },
      ...restaurant,
    },
    orders: [],
    service_calls: [],
    history: [],
    stats: {
      delivered: 0,
      cancelled: 0,
      avg_delivery_seconds: null,
      open_pending: 0,
      open_preparing: 0,
    },
    sold_out: [],
    tables: [],
    ...resto,
  };
}

export function mesa(sobrescrever: Partial<PanelTable> = {}): PanelTable {
  return {
    id: uuid(),
    number: 12,
    active: true,
    ordering_blocked: false,
    seats: 4,
    session: null,
    ...sobrescrever,
  };
}

export function comanda(
  sobrescrever: Partial<NonNullable<PanelTable["session"]>> & { abertaEmMs?: number } = {},
): NonNullable<PanelTable["session"]> {
  const { abertaEmMs, ...resto } = sobrescrever;
  return {
    id: uuid(),
    opened_at: iso(abertaEmMs ?? 1_000_000),
    orders_count: 1,
    open_orders: 0,
    total_cents: 2800,
    ...resto,
  };
}

export function historico(
  sobrescrever: Partial<PanelHistoryEntry> & { entregueEmMs?: number } = {},
): PanelHistoryEntry {
  const { entregueEmMs, ...resto } = sobrescrever;
  return {
    public_id: uuid(),
    daily_number: 1,
    table_number: 12,
    status: "delivered",
    source: "qr",
    total_cents: 2800,
    created_at: iso(900_000),
    accepted_at: null,
    delivered_at: iso(entregueEmMs ?? 1_000_000),
    cancelled_at: null,
    cancel_reason: null,
    cancelled_by: null,
    can_undo: false,
    items: [{ name: "Chope Brahma", quantity: 2 }],
    ...resto,
  };
}
