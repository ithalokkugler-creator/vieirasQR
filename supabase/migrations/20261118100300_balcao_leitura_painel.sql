-- VieirasQR, etapa 3, checkpoint 1 (4 de 6): leitura do painel do balcão numa só ida ao banco.
--
-- DECISÃO: função get_panel_snapshot() em vez de consultas diretas com a RLS.
--   A RLS atual BASTA para ler (a equipe lê orders, order_items, service_calls, tables,
--   table_sessions e restaurants do próprio restaurante), e continua valendo para quem quiser
--   consultar direto. Mas a rebusca do painel acontece a cada aviso de Realtime, ao conectar, ao
--   voltar à aba e a cada 20 s, e precisa de: pedidos abertos com itens, chamados, mesas com
--   comanda, histórico e contagens do dia, esgotados e estado de pausa. Por consultas diretas isso
--   seriam 5 a 7 idas ao banco por rebusca, e em instantes diferentes (um pedido poderia aparecer
--   na fila e não na contagem). A função devolve tudo de uma vez, de UM só retrato do banco
--   (consistente), com:
--     * o relógio do servidor ("server_time"): o painel mede "há 3 min" sem confiar no relógio do
--       computador do balcão;
--     * o dia de operação (virada configurada) e as regras de histórico e de estatística num lugar
--       só: pedido de teste (source 'test') aparece na fila (para treinar) mas NÃO entra no
--       histórico nem nas contagens do turno;
--     * a mesa técnica (Mesa 0) fora da lista de mesas.
--   Só funcionário ativo (authenticated); sem dado do cliente (nenhum client_id, nenhuma chave).
--
-- Sucesso:
--   { "ok": true, "server_time", "business_day",
--     "restaurant": { "id", "name", "timezone", "simple_mode", "warn_after_s", "late_after_s",
--                     "ordering_enabled", "paused_until" (nulo se não está pausado),
--                     "ordering": { "accepting", "reason"?, ... } },
--     "orders":   [ { "public_id", "daily_number", "table_id", "table_number", "session_id",
--                     "status" (pending | preparing), "source", "note", "total_cents",
--                     "created_at", "seen_at", "accepted_at",
--                     "items": [ { "name", "quantity", "unit_price_cents", "is_alcoholic",
--                                  "image_thumb_path" } ] } ]               (mais antigo primeiro)
--     "service_calls": [ { "id", "kind", "table_id", "table_number", "created_at" } ]
--     "history":  [ { "public_id", "daily_number", "table_number", "status" (delivered | cancelled),
--                     "source", "total_cents", "created_at", "accepted_at", "delivered_at",
--                     "cancelled_at", "cancel_reason", "cancelled_by", "can_undo",
--                     "items": [ { "name", "quantity" } ] } ]   (dia de operação atual, até 300,
--                                                                 mais recente primeiro, sem teste)
--     "stats":    { "delivered", "cancelled", "avg_delivery_seconds" (nulo sem entregas),
--                   "open_pending", "open_preparing" }
--     "sold_out": [ { "id", "name" } ]
--     "tables":   [ { "id", "number", "active", "ordering_blocked", "seats",
--                     "session": null | { "id", "opened_at", "orders_count", "open_orders",
--                                          "total_cents" } } ]               (por número)
--   }
--   Recusa: {"ok": false, "code": "sem_permissao"}
--   "total_cents" da comanda soma os pedidos não cancelados: estimado, não é documento fiscal.
create function public.get_panel_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_history_limit constant integer := 300;
  v_rid uuid := private.staff_restaurant_id();
  v_now timestamptz := clock_timestamp();
  r record;
  v_day date;
  v_stats jsonb;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;

  select x.id, x.name, x.timezone, x.business_day_cutoff, x.simple_mode, x.warn_after_s,
         x.late_after_s, x.ordering_enabled, x.ordering_paused_until
  into r
  from public.restaurants x
  where x.id = v_rid;

  v_day := private.business_day_of(v_now, r.timezone, r.business_day_cutoff);

  select jsonb_build_object(
           'delivered', count(*) filter (where o.status = 'delivered'),
           'cancelled', count(*) filter (where o.status = 'cancelled'),
           'avg_delivery_seconds',
             round(avg(extract(epoch from o.delivered_at - o.created_at))
                   filter (where o.status = 'delivered')),
           'open_pending', count(*) filter (where o.status = 'pending'),
           'open_preparing', count(*) filter (where o.status = 'preparing'))
  into v_stats
  from public.orders o
  where o.restaurant_id = v_rid
    and o.source <> 'test'
    and (o.business_day = v_day or o.status in ('pending', 'preparing'));

  return jsonb_build_object(
    'ok', true,
    'server_time', v_now,
    'business_day', v_day,
    'restaurant', jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'timezone', r.timezone,
      'simple_mode', r.simple_mode,
      'warn_after_s', r.warn_after_s,
      'late_after_s', r.late_after_s,
      'ordering_enabled', r.ordering_enabled,
      'paused_until', case when r.ordering_paused_until > v_now then r.ordering_paused_until end,
      'ordering', private.ordering_state(v_rid, v_now)
    ),
    'orders', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'public_id', o.public_id,
          'daily_number', o.daily_number,
          'table_id', o.table_id,
          'table_number', t.number,
          'session_id', o.session_id,
          'status', o.status,
          'source', o.source,
          'note', o.note,
          'total_cents', o.total_cents,
          'created_at', o.created_at,
          'seen_at', o.seen_at,
          'accepted_at', o.accepted_at,
          'items', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'name', i.product_name,
                'quantity', i.quantity,
                'unit_price_cents', i.unit_price_cents,
                'is_alcoholic', p.is_alcoholic,
                'image_thumb_path', p.image_thumb_path)
              order by i.created_at, i.product_name)
            from public.order_items i
            join public.products p on p.id = i.product_id and p.restaurant_id = i.restaurant_id
            where i.order_id = o.id and i.restaurant_id = o.restaurant_id
          ), '[]'::jsonb))
        order by o.created_at, o.daily_number)
      from public.orders o
      join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
      where o.restaurant_id = v_rid and o.status in ('pending', 'preparing')
    ), '[]'::jsonb),
    'service_calls', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'kind', c.kind,
          'table_id', c.table_id,
          'table_number', t.number,
          'created_at', c.created_at)
        order by c.created_at)
      from public.service_calls c
      join public.tables t on t.id = c.table_id and t.restaurant_id = c.restaurant_id
      where c.restaurant_id = v_rid and c.status = 'open'
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(h.j order by h.ts desc)
      from (
        select
          coalesce(o.delivered_at, o.cancelled_at) as ts,
          jsonb_build_object(
            'public_id', o.public_id,
            'daily_number', o.daily_number,
            'table_number', t.number,
            'status', o.status,
            'source', o.source,
            'total_cents', o.total_cents,
            'created_at', o.created_at,
            'accepted_at', o.accepted_at,
            'delivered_at', o.delivered_at,
            'cancelled_at', o.cancelled_at,
            'cancel_reason', o.cancel_reason,
            'cancelled_by', o.cancelled_by,
            'can_undo', o.status = 'delivered' and o.delivered_at > v_now - interval '5 minutes',
            'items', coalesce((
              select jsonb_agg(
                jsonb_build_object('name', i.product_name, 'quantity', i.quantity)
                order by i.created_at, i.product_name)
              from public.order_items i
              where i.order_id = o.id and i.restaurant_id = o.restaurant_id
            ), '[]'::jsonb)) as j
        from public.orders o
        join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
        where o.restaurant_id = v_rid
          and o.status in ('delivered', 'cancelled')
          and o.source <> 'test'
          and o.business_day = v_day
        order by coalesce(o.delivered_at, o.cancelled_at) desc
        limit c_history_limit
      ) h
    ), '[]'::jsonb),
    'stats', v_stats,
    'sold_out', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name)
      from public.products p
      where p.restaurant_id = v_rid and p.archived_at is null and not p.is_available
    ), '[]'::jsonb),
    'tables', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'number', t.number,
          'active', t.active,
          'ordering_blocked', t.ordering_blocked,
          'seats', t.seats,
          'session', case when s.id is null then null else jsonb_build_object(
            'id', s.id,
            'opened_at', s.opened_at,
            'orders_count', agg.orders_count,
            'open_orders', agg.open_orders,
            'total_cents', agg.total_cents) end)
        order by t.number)
      from public.tables t
      left join public.table_sessions s
        on s.table_id = t.id and s.restaurant_id = t.restaurant_id and s.closed_at is null
      left join lateral (
        select count(*) filter (where o.status <> 'cancelled') as orders_count,
               count(*) filter (where o.status in ('pending', 'preparing')) as open_orders,
               coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0) as total_cents
        from public.orders o
        where o.session_id = s.id
      ) agg on true
      where t.restaurant_id = v_rid and not t.is_technical
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_panel_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.get_panel_snapshot() to authenticated;

comment on function public.get_panel_snapshot() is
  'Retrato do painel do balcão (fila, chamados, histórico do dia, contagens, esgotados, mesas e comandas) numa só consulta. Só funcionário ativo.';
