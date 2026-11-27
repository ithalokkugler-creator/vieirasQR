-- VieirasQR, etapa 5 (Donos), checkpoint 1: estatísticas (D1, seção 8 e 12.4 da preparação).
--
-- UMA função pública, `stats_report(p_from, p_to)`, devolve um jsonb com todos os blocos da tela
-- /dono. Escolhida no lugar das sete funções da seção 12.4 porque é mais simples de testar (uma
-- chamada, um objeto conferido de ponta a ponta) e a tela precisa de todos os blocos de uma vez.
-- Quem chama: o dono (papel authenticated). Dentro da função:
--   * não é funcionário ativo ............ {"ok": false, "code": "sem_permissao"}
--   * é funcionário, mas não dono ........ {"ok": false, "code": "somente_dono"}
--   * período ausente ou ao contrário .... parametros_ausentes | periodo_invalido | periodo_longo
-- (mesmo contrato jsonb e mesmos códigos das funções da gestão).
--
-- REGRAS DE CONTA (cada uma tem teste em supabase/tests/estatisticas.test.ts):
--   * Período = dias de OPERAÇÃO, inclusivos. Dia de operação =
--     date((created_at at time zone restaurants.timezone) - restaurants.business_day_cutoff)
--     (private.business_day_of). Uma venda à 1h de sábado conta na sexta. O dia é calculado na hora
--     (e não lido de orders.business_day) para continuar certo se o dono mudar a virada do dia.
--   * Fora das vendas: pedidos source = 'test' (nem entram em contagem nenhuma) e cancelados
--     (têm contagem própria). Só pedidos ENTREGUES contam como venda; pedido novo ou em preparo
--     ainda não é venda.
--   * Vendas = quantidade × preço GRAVADO em order_items (unit_price_cents e product_name são cópias
--     do momento do pedido): mudar o preço ou arquivar a bebida depois não reescreve o passado.
--   * "Vendas registradas" é estimativa: o pagamento acontece fora do sistema.
--   * Período anterior = mesma duração, terminando no dia antes do começo (para o "vs. anterior").
--   * Pedido e chamado pertencem ao dia de operação em que foram CRIADOS.
--   * Tempos em segundos inteiros: até começar o preparo = accepted_at - created_at; até entregar =
--     delivered_at - created_at. Atrasado = entregue em mais de restaurants.late_after_s segundos.
--   * Ticket por pedido = vendas / pedidos entregues. Ticket por comanda = vendas / comandas
--     (table_sessions) que tiveram ao menos um pedido entregue no período (só conta o que foi
--     entregue DENTRO do período).
--   * Menos vendidas: toda bebida NÃO arquivada, inclusive as que venderam 0.
--   * Horário de pico: o dia da semana é o do DIA DE OPERAÇÃO (domingo = 0) e a hora é a do relógio
--     no fuso do restaurante (a 1h de sábado fica em "sexta, 1h").
--
-- Uma segunda função, `stats_export`, devolve as linhas da planilha CSV (um item vendido por linha), pela mesma regra.
--
-- Forma do resultado (ok = true): period, restaurant, overview {current, previous}, by_day, top_by_quantity,
-- top_by_value, least_sold, by_hour, by_table, by_category, service, ticket, calls. Veja o fim do arquivo
-- para o comentário da função.

-- ---------------------------------------------------------------------------------------
-- private.stats_pedidos: os pedidos do período (sem os de teste), com o dia de operação e a hora.
--   Pré-filtro por created_at para usar o índice (restaurant_id, created_at), com folga de um dia
--   para os dois lados; o filtro exato é o do dia de operação.
-- ---------------------------------------------------------------------------------------
create function private.stats_pedidos(p_rid uuid, p_from date, p_to date)
returns table (
  order_id uuid,
  dia date,
  hora integer,
  status public.order_status,
  source public.order_source,
  cancelled_by public.order_cancelled_by,
  cancel_reason text,
  table_id uuid,
  session_id uuid,
  created_at timestamptz,
  accepted_at timestamptz,
  delivered_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id,
         d.dia,
         extract(hour from (o.created_at at time zone r.timezone))::integer,
         o.status,
         o.source,
         o.cancelled_by,
         o.cancel_reason,
         o.table_id,
         o.session_id,
         o.created_at,
         o.accepted_at,
         o.delivered_at
  from public.restaurants r
  join public.orders o on o.restaurant_id = r.id
  cross join lateral (
    select private.business_day_of(o.created_at, r.timezone, r.business_day_cutoff) as dia
  ) d
  where r.id = p_rid
    and o.source <> 'test'
    and o.created_at >= ((p_from - 1)::timestamp at time zone r.timezone)
    and o.created_at < ((p_to + 2)::timestamp at time zone r.timezone)
    and d.dia between p_from and p_to;
$$;

revoke all on function private.stats_pedidos(uuid, date, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- private.stats_numeros: os números do topo de UM período (usada para o atual e o anterior).
-- ---------------------------------------------------------------------------------------
create function private.stats_numeros(p_rid uuid, p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ped as (
    select * from private.stats_pedidos(p_rid, p_from, p_to)
  ),
  valor as (
    select i.order_id,
           sum(i.quantity)::bigint as q,
           sum(i.quantity::bigint * i.unit_price_cents)::bigint as v
    from public.order_items i
    where i.restaurant_id = p_rid
      and i.order_id in (select p.order_id from ped p where p.status = 'delivered')
    group by i.order_id
  ),
  ent as (
    select p.*, coalesce(v.q, 0) as q, coalesce(v.v, 0) as v
    from ped p
    left join valor v on v.order_id = p.order_id
    where p.status = 'delivered'
  )
  select jsonb_build_object(
    'drinks', coalesce(sum(e.q), 0)::bigint,
    'sales_cents', coalesce(sum(e.v), 0)::bigint,
    'sales_qr_cents', coalesce(sum(e.v) filter (where e.source = 'qr'), 0)::bigint,
    'sales_staff_cents', coalesce(sum(e.v) filter (where e.source = 'staff'), 0)::bigint,
    'orders', count(*),
    'orders_qr', count(*) filter (where e.source = 'qr'),
    'orders_staff', count(*) filter (where e.source = 'staff'),
    'avg_deliver_s', round(avg(extract(epoch from (e.delivered_at - e.created_at))))::bigint,
    'cancelled', (select count(*) from ped p where p.status = 'cancelled')
  )
  from ent e;
$$;

revoke all on function private.stats_numeros(uuid, date, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- public.stats_report(p_from, p_to)
-- ---------------------------------------------------------------------------------------
create function public.stats_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_days integer;
  v_prev_to date;
  v_prev_from date;
  v_result jsonb;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_from is null or p_to is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_to < p_from then
    return jsonb_build_object('ok', false, 'code', 'periodo_invalido');
  end if;
  v_days := (p_to - p_from) + 1;
  if v_days > 366 then
    return jsonb_build_object('ok', false, 'code', 'periodo_longo');
  end if;
  v_prev_to := p_from - 1;
  v_prev_from := p_from - v_days;

  with
  r as (
    select rr.timezone, rr.business_day_cutoff, rr.late_after_s
    from public.restaurants rr
    where rr.id = v_rid
  ),
  ped as (
    select * from private.stats_pedidos(v_rid, p_from, p_to)
  ),
  -- itens vendidos: só de pedidos entregues, com o nome e o preço GRAVADOS no pedido
  it as (
    select p.order_id, p.dia, p.hora, p.table_id, p.session_id, p.created_at as order_created_at,
           i.product_id, i.product_name, i.quantity, i.unit_price_cents
    from ped p
    join public.order_items i on i.order_id = p.order_id and i.restaurant_id = v_rid
    where p.status = 'delivered'
  ),
  ent as (
    select p.*,
           coalesce(x.q, 0)::bigint as q,
           coalesce(x.v, 0)::bigint as v
    from ped p
    left join (
      select t.order_id,
             sum(t.quantity)::bigint as q,
             sum(t.quantity::bigint * t.unit_price_cents)::bigint as v
      from it t
      group by t.order_id
    ) x on x.order_id = p.order_id
    where p.status = 'delivered'
  ),
  por_produto as (
    select t.product_id,
           (array_agg(t.product_name order by t.order_created_at desc, t.order_id))[1] as name,
           sum(t.quantity)::bigint as q,
           sum(t.quantity::bigint * t.unit_price_cents)::bigint as v
    from it t
    group by t.product_id
  ),
  por_dia as (
    select e.dia,
           sum(e.q)::bigint as drinks,
           sum(e.v)::bigint as sales_cents,
           count(*) as orders
    from ent e
    group by e.dia
  ),
  chamados as (
    select c.kind, c.status, c.created_at, c.resolved_at
    from public.service_calls c
    cross join r
    where c.restaurant_id = v_rid
      and c.created_at >= ((p_from - 1)::timestamp at time zone r.timezone)
      and c.created_at < ((p_to + 2)::timestamp at time zone r.timezone)
      and private.business_day_of(c.created_at, r.timezone, r.business_day_cutoff)
          between p_from and p_to
  )
  select jsonb_build_object(
    'ok', true,
    'period', jsonb_build_object(
      'from', p_from, 'to', p_to, 'days', v_days,
      'previous_from', v_prev_from, 'previous_to', v_prev_to),
    'restaurant', (
      select jsonb_build_object(
        'timezone', r.timezone,
        'business_day_cutoff', to_char(r.business_day_cutoff, 'HH24:MI'),
        'cutoff_hour', extract(hour from r.business_day_cutoff)::integer,
        'late_after_s', r.late_after_s)
      from r),
    'overview', jsonb_build_object(
      'current', private.stats_numeros(v_rid, p_from, p_to),
      'previous', private.stats_numeros(v_rid, v_prev_from, v_prev_to)),
    'by_day', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', g.d::date,
        'drinks', coalesce(pd.drinks, 0),
        'sales_cents', coalesce(pd.sales_cents, 0),
        'orders', coalesce(pd.orders, 0)) order by g.d), '[]'::jsonb)
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g(d)
      left join por_dia pd on pd.dia = g.d::date),
    'top_by_quantity', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'product_id', a.product_id, 'name', a.name, 'image_thumb_path', pr.image_thumb_path,
        'quantity', a.q, 'value_cents', a.v) order by a.q desc, a.v desc, a.name, a.product_id), '[]'::jsonb)
      from (select * from por_produto order by q desc, v desc, name, product_id limit 10) a
      left join public.products pr on pr.id = a.product_id and pr.restaurant_id = v_rid),
    'top_by_value', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'product_id', a.product_id, 'name', a.name, 'image_thumb_path', pr.image_thumb_path,
        'quantity', a.q, 'value_cents', a.v) order by a.v desc, a.q desc, a.name, a.product_id), '[]'::jsonb)
      from (select * from por_produto order by v desc, q desc, name, product_id limit 10) a
      left join public.products pr on pr.id = a.product_id and pr.restaurant_id = v_rid),
    'least_sold', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'product_id', b.id, 'name', b.name, 'image_thumb_path', b.image_thumb_path,
        'quantity', b.q) order by b.q, b.name, b.id), '[]'::jsonb)
      from (
        select pr.id, pr.name, pr.image_thumb_path, coalesce(pp.q, 0)::bigint as q
        from public.products pr
        left join por_produto pp on pp.product_id = pr.id
        where pr.restaurant_id = v_rid and pr.archived_at is null
        order by coalesce(pp.q, 0), pr.name, pr.id
        limit 10
      ) b),
    'by_hour', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'dow', h.dow, 'hour', h.hora, 'drinks', h.q) order by h.dow, h.hora), '[]'::jsonb)
      from (
        select extract(dow from t.dia)::integer as dow, t.hora, sum(t.quantity)::bigint as q
        from it t
        group by 1, 2
      ) h),
    'by_table', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'table_number', m.number, 'orders', m.orders, 'drinks', m.drinks,
        'value_cents', m.v) order by m.drinks desc, m.v desc, m.number), '[]'::jsonb)
      from (
        select tb.number, count(*) as orders, sum(e.q)::bigint as drinks, sum(e.v)::bigint as v
        from ent e
        join public.tables tb on tb.id = e.table_id and tb.restaurant_id = v_rid
        group by tb.number
        order by sum(e.q) desc, sum(e.v) desc, tb.number
        limit 20
      ) m),
    'by_category', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'category_id', k.id, 'name', k.name, 'drinks', k.q, 'value_cents', k.v)
        order by k.v desc, k.q desc, k.name), '[]'::jsonb)
      from (
        select c.id, c.name, sum(t.quantity)::bigint as q,
               sum(t.quantity::bigint * t.unit_price_cents)::bigint as v
        from it t
        join public.products pr on pr.id = t.product_id and pr.restaurant_id = v_rid
        join public.categories c on c.id = pr.category_id and c.restaurant_id = v_rid
        group by c.id, c.name
      ) k),
    'service', (
      select jsonb_build_object(
        'delivered', count(*) filter (where p.status = 'delivered'),
        'avg_accept_s', round(avg(extract(epoch from (p.accepted_at - p.created_at)))
          filter (where p.status = 'delivered' and p.accepted_at is not null))::bigint,
        'avg_deliver_s', round(avg(extract(epoch from (p.delivered_at - p.created_at)))
          filter (where p.status = 'delivered'))::bigint,
        'late', count(*) filter (where p.status = 'delivered'
          and (p.delivered_at - p.created_at) > make_interval(secs => (select r.late_after_s from r))),
        'late_after_s', (select r.late_after_s from r),
        'cancelled', count(*) filter (where p.status = 'cancelled'),
        'cancelled_by_client', count(*) filter (where p.status = 'cancelled' and p.cancelled_by = 'client'),
        'cancelled_by_staff', count(*) filter (where p.status = 'cancelled' and p.cancelled_by = 'staff'),
        'cancel_reasons', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'cancelled_by', x.cancelled_by, 'reason', x.reason, 'count', x.n)
            order by x.n desc, x.cancelled_by, x.reason), '[]'::jsonb)
          from (
            select p2.cancelled_by, p2.cancel_reason as reason, count(*) as n
            from ped p2
            where p2.status = 'cancelled'
            group by p2.cancelled_by, p2.cancel_reason
            order by count(*) desc, p2.cancelled_by, p2.cancel_reason
            limit 20
          ) x))
      from ped p),
    'ticket', (
      select jsonb_build_object(
        'orders', (select count(*) from ent),
        'sales_cents', (select coalesce(sum(e.v), 0)::bigint from ent e),
        'per_order_cents', (select round(sum(e.v)::numeric / nullif(count(*), 0))::bigint from ent e),
        'sessions', (select count(distinct e.session_id) from ent e),
        'per_session_cents', (
          select round(sum(s.v)::numeric / nullif(count(*), 0))::bigint
          from (select e.session_id, sum(e.v) as v from ent e group by e.session_id) s))),
    'calls', (
      select jsonb_build_object(
        'total', count(*),
        'open', count(*) filter (where c.status = 'open'),
        'waiter', jsonb_build_object(
          'count', count(*) filter (where c.kind = 'waiter'),
          'resolved', count(*) filter (where c.kind = 'waiter' and c.status = 'done'),
          'avg_resolve_s', round(avg(extract(epoch from (c.resolved_at - c.created_at)))
            filter (where c.kind = 'waiter' and c.status = 'done'))::bigint),
        'bill', jsonb_build_object(
          'count', count(*) filter (where c.kind = 'bill'),
          'resolved', count(*) filter (where c.kind = 'bill' and c.status = 'done'),
          'avg_resolve_s', round(avg(extract(epoch from (c.resolved_at - c.created_at)))
            filter (where c.kind = 'bill' and c.status = 'done'))::bigint))
      from chamados c)
  )
  into v_result;

  return v_result;
end;
$$;

revoke all on function public.stats_report(date, date) from public, anon, authenticated, service_role;
grant execute on function public.stats_report(date, date) to authenticated;

comment on function public.stats_report(date, date) is
  'Estatísticas do período (dias de operação, inclusivos) para a tela /dono: números do topo com o período anterior, por dia, mais e menos vendidas, horários de pico, mesas, categorias, atendimento, ticket e chamados. Só o dono; fora das vendas: pedidos de teste e cancelados.';

-- ---------------------------------------------------------------------------------------
-- public.stats_export(p_from, p_to): as linhas da planilha "Baixar planilha (CSV)".
--   UMA LINHA POR ITEM VENDIDO (bebida de um pedido ENTREGUE, sem pedidos de teste nem cancelados), com
--   o nome e o preço gravados no pedido, ordenadas por data e hora do pedido. A mesma regra das
--   estatísticas (dia de operação, fuso e virada do restaurante), então a soma da coluna "total" é
--   exatamente "Vendas registradas" da tela. Só o dono (mesmos códigos de recusa de stats_report).
--   Sucesso: {"ok": true, "rows": [{order_number, day, created_at_local, table_number, source,
--            product_name, category, quantity, unit_price_cents, total_cents, deliver_s}]}
--   Recusa:  muitas_linhas (mais de 100.000 itens: peça um período menor)
-- ---------------------------------------------------------------------------------------
create function public.stats_export(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_max_rows constant integer := 100000;
  v_rid uuid := private.staff_restaurant_id();
  v_n bigint;
  v_rows jsonb;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_from is null or p_to is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_to < p_from then
    return jsonb_build_object('ok', false, 'code', 'periodo_invalido');
  end if;
  if (p_to - p_from) + 1 > 366 then
    return jsonb_build_object('ok', false, 'code', 'periodo_longo');
  end if;

  select count(*) into v_n
  from private.stats_pedidos(v_rid, p_from, p_to) p
  join public.order_items i on i.order_id = p.order_id and i.restaurant_id = v_rid
  where p.status = 'delivered';
  if v_n > c_max_rows then
    return jsonb_build_object('ok', false, 'code', 'muitas_linhas');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'order_number', o.daily_number,
    'day', p.dia,
    'created_at_local', to_char(p.created_at at time zone r.timezone, 'YYYY-MM-DD HH24:MI:SS'),
    'table_number', tb.number,
    'source', p.source,
    'product_name', i.product_name,
    'category', c.name,
    'quantity', i.quantity,
    'unit_price_cents', i.unit_price_cents,
    'total_cents', i.quantity::bigint * i.unit_price_cents,
    'deliver_s', round(extract(epoch from (p.delivered_at - p.created_at)))::bigint
  ) order by p.created_at, o.daily_number, i.created_at, i.product_name, i.id), '[]'::jsonb)
  into v_rows
  from private.stats_pedidos(v_rid, p_from, p_to) p
  join public.restaurants r on r.id = v_rid
  join public.orders o on o.id = p.order_id
  join public.order_items i on i.order_id = p.order_id and i.restaurant_id = v_rid
  left join public.tables tb on tb.id = p.table_id and tb.restaurant_id = v_rid
  left join public.products pr on pr.id = i.product_id and pr.restaurant_id = v_rid
  left join public.categories c on c.id = pr.category_id and c.restaurant_id = v_rid
  where p.status = 'delivered';

  return jsonb_build_object('ok', true, 'rows', v_rows);
end;
$$;

revoke all on function public.stats_export(date, date) from public, anon, authenticated, service_role;
grant execute on function public.stats_export(date, date) to authenticated;

comment on function public.stats_export(date, date) is
  'Linhas da planilha de vendas do período (um item vendido por linha, pedidos entregues e sem teste). Só o dono.';
