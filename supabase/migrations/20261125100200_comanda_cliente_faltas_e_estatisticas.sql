-- VieirasQR, Fase 1 (3 de 3): comanda do cliente, avisos de falta/item errado, ajuste pelo balcão,
-- snapshot do painel e estatísticas com fichas e faltas.
--
-- O que muda:
--   * ENUMs missing_item_reason e missing_item_status + tabela public.missing_item_reports.
--   * Trigger notify_balcao_update em public.orders passa a disparar também em total_cents.
--   * Revogação de public.cancel_order_by_client.
--   * Novas RPCs do cliente (service_role): get_table_client_history, report_missing_items.
--   * Novas RPCs da equipe (authenticated): resolve_missing_item_report, staff_update_order_items.
--   * Fechamento/fusão/limpeza passam a resolver/mover missing_item_reports.
--   * get_panel_snapshot() atualizado com presença, permissões, fichas, faltas e ids de itens.
--   * private.stats_pedidos, stats_report e stats_export atualizados com fichas e faltas.

-- ---------------------------------------------------------------------------------------
-- 1. ENUMs e Tabela public.missing_item_reports
-- ---------------------------------------------------------------------------------------
create type public.missing_item_reason as enum ('missing', 'wrong_item');
create type public.missing_item_status as enum ('open', 'resolved');

alter table public.order_items
  add constraint order_items_id_order_restaurant_key unique (id, order_id, restaurant_id);

create table public.missing_item_reports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  table_id uuid not null,
  session_id uuid not null,
  tab_id uuid,
  order_id uuid not null,
  order_item_id uuid not null,
  client_id uuid,
  reason public.missing_item_reason not null default 'missing',
  missing_quantity integer not null check (missing_quantity between 1 and 20),
  note text check (note is null or char_length(note) <= 100),
  status public.missing_item_status not null default 'open',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  updated_at timestamptz not null default now(),
  constraint missing_item_reports_resolved_at_matches_status
    check ((status = 'resolved') = (resolved_at is not null)),
  constraint missing_item_reports_resolved_after_created
    check (resolved_at is null or resolved_at >= created_at),
  constraint missing_item_reports_resolved_by_needs_resolved_at
    check (resolved_by is null or resolved_at is not null),
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete cascade,
  foreign key (order_item_id, order_id, restaurant_id)
    references public.order_items (id, order_id, restaurant_id) on delete cascade,
  foreign key (resolved_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict,
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  foreign key (session_id, table_id, restaurant_id)
    references public.table_sessions (id, table_id, restaurant_id) on delete restrict,
  foreign key (tab_id, session_id, restaurant_id)
    references public.session_tabs (id, session_id, restaurant_id) on delete restrict
);

create unique index missing_item_reports_one_open_per_item
  on public.missing_item_reports (order_item_id)
  where status = 'open';
create index missing_item_reports_open_idx
  on public.missing_item_reports (restaurant_id, created_at)
  where status = 'open';
create index missing_item_reports_session_idx
  on public.missing_item_reports (session_id);
create index missing_item_reports_restaurant_created_idx
  on public.missing_item_reports (restaurant_id, created_at);

create trigger set_updated_at
  before update on public.missing_item_reports
  for each row execute function private.set_updated_at();

create trigger forbid_restaurant_id_change
  before update of restaurant_id on public.missing_item_reports
  for each row execute function private.forbid_restaurant_id_change();

alter table public.missing_item_reports enable row level security;

create policy "equipe le avisos de falta" on public.missing_item_reports
  for select to authenticated
  using ((select private.is_staff(restaurant_id)));

revoke all on public.missing_item_reports from public, anon, authenticated, service_role;
grant select on public.missing_item_reports to authenticated;
grant select, insert, update, delete on public.missing_item_reports to service_role;

create function private.notify_balcao_missing_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(
      jsonb_build_object('op', lower(tg_op), 'id', new.id),
      'missing_item_changed',
      'balcao:' || new.restaurant_id::text,
      true
    );
  exception when others then
    raise warning 'balcao: nao foi possivel publicar o aviso de falta (sqlstate %)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function private.notify_balcao_missing_item() from public;

create trigger notify_balcao_missing_item_insert
  after insert on public.missing_item_reports
  for each row execute function private.notify_balcao_missing_item();

create trigger notify_balcao_missing_item_update
  after update of status on public.missing_item_reports
  for each row
  when (old.status is distinct from new.status)
  execute function private.notify_balcao_missing_item();

-- ---------------------------------------------------------------------------------------
-- 2. Trigger notify_balcao_update em public.orders: inclui total_cents
-- ---------------------------------------------------------------------------------------
drop trigger notify_balcao_update on public.orders;
create trigger notify_balcao_update
  after update of status, seen_at, total_cents on public.orders
  for each row
  when (
    old.status is distinct from new.status
    or old.seen_at is distinct from new.seen_at
    or old.total_cents is distinct from new.total_cents
  )
  execute function private.notify_balcao();

-- ---------------------------------------------------------------------------------------
-- 3. Revogar public.cancel_order_by_client
-- ---------------------------------------------------------------------------------------
revoke all on function public.cancel_order_by_client(uuid, uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- 4. RPCs do cliente (service_role)
-- ---------------------------------------------------------------------------------------

-- get_table_client_history(p_token, p_client_id)
-- Devolve a comanda aberta da mesa, fichas (sem client_id), pedidos com itens (e id dos itens) e
-- chamados abertos. Nunca expõe client_id, idempotency_key, note, handled_by ou orders.id.
create function public.get_table_client_history(
  p_token text,
  p_client_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_table_id uuid;
  v_restaurant_id uuid;
  v_table_number integer;
  v_active boolean;
  v_service_fee_percent numeric(5, 2);
  v_session_id uuid;
  v_session_opened_at timestamptz;
  v_session_json jsonb := null;
  v_my_tab jsonb := null;
begin
  if p_token is null or p_token !~ '^[A-HJ-NP-Za-km-np-z2-9]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;

  select t.id, t.restaurant_id, t.number, t.active, r.service_fee_percent
  into v_table_id, v_restaurant_id, v_table_number, v_active, v_service_fee_percent
  from public.tables t
  join public.restaurants r on r.id = t.restaurant_id
  where t.qr_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;

  select s.id, s.opened_at
  into v_session_id, v_session_opened_at
  from public.table_sessions s
  where s.table_id = v_table_id and s.restaurant_id = v_restaurant_id and s.closed_at is null;

  if v_session_id is not null then
    select jsonb_build_object(
      'id', v_session_id,
      'opened_at', v_session_opened_at,
      'orders_count', count(*) filter (where o.status <> 'cancelled'),
      'total_cents', coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0)
    )
    into v_session_json
    from public.orders o
    where o.session_id = v_session_id and o.source <> 'test';

    if p_client_id is not null then
      select jsonb_build_object(
        'id', st.id,
        'tab_number', st.tab_number,
        'label', st.label,
        'opened_at', st.opened_at,
        'orders_count', coalesce(agg.orders_count, 0),
        'total_cents', coalesce(agg.total_cents, 0)
      )
      into v_my_tab
      from public.session_tabs st
      left join lateral (
        select count(*) filter (where o.status <> 'cancelled') as orders_count,
               coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0) as total_cents
        from public.orders o
        where o.tab_id = st.id and o.source <> 'test'
      ) agg on true
      where st.session_id = v_session_id
        and st.restaurant_id = v_restaurant_id
        and st.client_id = p_client_id
        and st.closed_at is null;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'server_time', clock_timestamp(),
    'table_number', v_table_number,
    'service_fee_percent', v_service_fee_percent,
    'session', v_session_json,
    'my_tab', v_my_tab,
    'tabs', case
      when v_session_id is null then '[]'::jsonb
      else coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', st.id,
            'tab_number', st.tab_number,
            'label', st.label,
            'is_mine', (p_client_id is not null and st.client_id = p_client_id),
            'opened_at', st.opened_at,
            'closed_at', st.closed_at,
            'orders_count', coalesce(agg.orders_count, 0),
            'total_cents', coalesce(agg.total_cents, 0)
          )
          order by st.tab_number
        )
        from public.session_tabs st
        left join lateral (
          select count(*) filter (where o.status <> 'cancelled') as orders_count,
                 coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0) as total_cents
          from public.orders o
          where o.tab_id = st.id and o.source <> 'test'
        ) agg on true
        where st.session_id = v_session_id and st.restaurant_id = v_restaurant_id
      ), '[]'::jsonb)
    end,
    'orders', case
      when v_session_id is null then '[]'::jsonb
      else coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'public_id', o.public_id,
            'daily_number', o.daily_number,
            'status', o.status,
            'source', o.source,
            'tab_id', o.tab_id,
            'tab_number', st.tab_number,
            'tab_label', st.label,
            'is_mine', (p_client_id is not null and o.client_id = p_client_id),
            'total_cents', o.total_cents,
            'created_at', o.created_at,
            'accepted_at', o.accepted_at,
            'delivered_at', o.delivered_at,
            'cancelled_at', o.cancelled_at,
            'cancel_reason', o.cancel_reason,
            'cancelled_by', o.cancelled_by,
            'items', coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'id', oi.id,
                  'product_id', oi.product_id,
                  'name', oi.product_name,
                  'quantity', oi.quantity,
                  'unit_price_cents', oi.unit_price_cents,
                  'missing_report', (
                    select jsonb_build_object(
                      'id', m.id,
                      'reason', m.reason,
                      'missing_quantity', m.missing_quantity,
                      'note', m.note,
                      'status', m.status,
                      'created_at', m.created_at,
                      'resolved_at', m.resolved_at
                    )
                    from public.missing_item_reports m
                    where m.order_item_id = oi.id
                      and m.restaurant_id = oi.restaurant_id
                    order by (m.status = 'open') desc, m.created_at desc, m.id desc
                    limit 1
                  )
                )
                order by oi.created_at, oi.product_name, oi.id
              )
              from public.order_items oi
              where oi.order_id = o.id and oi.restaurant_id = o.restaurant_id
            ), '[]'::jsonb)
          )
          order by o.created_at desc, o.daily_number desc
        )
        from public.orders o
        left join public.session_tabs st
          on st.id = o.tab_id and st.restaurant_id = o.restaurant_id
        where o.session_id = v_session_id
          and o.restaurant_id = v_restaurant_id
          and o.source <> 'test'
      ), '[]'::jsonb)
    end,
    'open_calls', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'kind', c.kind,
          'tab_id', c.tab_id,
          'tab_number', st.tab_number,
          'tab_label', st.label,
          'is_mine', (p_client_id is not null and c.client_id = p_client_id),
          'created_at', c.created_at
        )
        order by c.created_at
      )
      from public.service_calls c
      left join public.session_tabs st
        on st.id = c.tab_id and st.restaurant_id = c.restaurant_id
      where c.table_id = v_table_id
        and c.restaurant_id = v_restaurant_id
        and c.status = 'open'
    ), '[]'::jsonb)
  );
end;
$$;

-- report_missing_items(...)
create function public.report_missing_items(
  p_token text,
  p_client_id uuid,
  p_order_public_id uuid,
  p_items jsonb,
  p_reason public.missing_item_reason default 'missing',
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_items constant integer := 15;
  c_max_quantity constant integer := 20;
  c_max_note_length constant integer := 100;
  c_max_recent_per_table constant integer := 10;
  c_uuid_pattern constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

  v_table_id uuid;
  v_restaurant_id uuid;
  v_active boolean;
  v_note text;
  v_count integer;
  v_element jsonb;
  v_item_id uuid;
  v_qty numeric;
  v_item_ids uuid[] := array[]::uuid[];
  v_quantities integer[] := array[]::integer[];
  v_order record;
  v_tab_closed_at timestamptz;
  v_matched integer;
  v_now timestamptz;
  v_recent_count integer;
  v_created_count integer;
  v_created_ids jsonb;
begin
  if p_token is null or p_client_id is null or p_order_public_id is null or p_reason is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  if p_token !~ '^[A-HJ-NP-Za-km-np-z2-9]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;

  select t.id, t.restaurant_id, t.active
  into v_table_id, v_restaurant_id, v_active
  from public.tables t
  where t.qr_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;

  v_note := nullif(btrim(p_note, E' \t\r\n'), '');
  if v_note is not null and char_length(v_note) > c_max_note_length then
    return jsonb_build_object('ok', false, 'code', 'nota_longa');
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'itens_formato');
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count = 0 then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'lista_vazia');
  end if;
  if v_count > c_max_items then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'muitos_itens');
  end if;

  for v_element in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_element) is distinct from 'object' then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'itens_formato');
    end if;
    if jsonb_typeof(v_element -> 'order_item_id') is distinct from 'string'
       or (v_element ->> 'order_item_id') !~ c_uuid_pattern then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'item_invalido');
    end if;
    v_item_id := (v_element ->> 'order_item_id')::uuid;

    if jsonb_typeof(v_element -> 'missing_quantity') is distinct from 'number' then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'quantidade_invalida');
    end if;
    v_qty := (v_element ->> 'missing_quantity')::numeric;
    if v_qty <> trunc(v_qty) or v_qty < 1 or v_qty > c_max_quantity then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'quantidade_invalida');
    end if;

    if v_item_id = any (v_item_ids) then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'itens_repetidos');
    end if;

    v_item_ids := v_item_ids || v_item_id;
    v_quantities := v_quantities || v_qty::integer;
  end loop;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_restaurant_id::text, 0));

  select o.id, o.session_id, o.tab_id, o.status, s.closed_at as session_closed_at
  into v_order
  from public.orders o
  join public.table_sessions s
    on s.id = o.session_id and s.restaurant_id = o.restaurant_id
  where o.public_id = p_order_public_id
    and o.table_id = v_table_id
    and o.restaurant_id = v_restaurant_id
    and o.source <> 'test'
  for share of o;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  if v_order.session_closed_at is not null then
    return jsonb_build_object('ok', false, 'code', 'comanda_fechada');
  end if;
  if v_order.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'code', 'pedido_cancelado');
  end if;
  if v_order.tab_id is not null then
    select st.closed_at
    into v_tab_closed_at
    from public.session_tabs st
    where st.id = v_order.tab_id and st.restaurant_id = v_restaurant_id;

    if v_tab_closed_at is not null then
      return jsonb_build_object('ok', false, 'code', 'ficha_fechada');
    end if;
  end if;

  if exists (
    select 1
    from unnest(v_item_ids) as u(id)
    where not exists (
      select 1
      from public.order_items oi
      where oi.id = u.id
        and oi.order_id = v_order.id
        and oi.restaurant_id = v_restaurant_id
    )
  ) then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'item_invalido');
  end if;

  select count(*)
  into v_matched
  from unnest(v_item_ids, v_quantities) as u(id, qty)
  join public.order_items oi
    on oi.id = u.id
   and oi.order_id = v_order.id
   and oi.restaurant_id = v_restaurant_id
  where u.qty <= oi.quantity;

  if v_matched <> cardinality(v_item_ids) then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos', 'reason', 'quantidade_invalida');
  end if;

  v_now := clock_timestamp();

  select count(*)
  into v_recent_count
  from public.missing_item_reports m
  where m.table_id = v_table_id
    and (m.status = 'open' or m.created_at > v_now - interval '10 minutes');

  if v_recent_count >= c_max_recent_per_table then
    return jsonb_build_object('ok', false, 'code', 'muitos_avisos');
  end if;

  with inserted as (
    insert into public.missing_item_reports (
      restaurant_id, table_id, session_id, tab_id, order_id, order_item_id,
      client_id, reason, missing_quantity, note, created_at
    )
    select
      v_restaurant_id,
      v_table_id,
      v_order.session_id,
      v_order.tab_id,
      v_order.id,
      u.id,
      p_client_id,
      p_reason,
      u.qty,
      v_note,
      v_now
    from unnest(v_item_ids, v_quantities) as u(id, qty)
    on conflict (order_item_id) where status = 'open' do nothing
    returning id, order_item_id
  )
  select
    count(*)::integer,
    coalesce(jsonb_agg(i.id order by i.order_item_id), '[]'::jsonb)
  into v_created_count, v_created_ids
  from inserted i;

  return jsonb_build_object(
    'ok', true,
    'created_count', v_created_count,
    'already_open_count', cardinality(v_item_ids) - v_created_count,
    'report_ids', v_created_ids
  );
end;
$$;

revoke all on function public.get_table_client_history(text, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.report_missing_items(text, uuid, uuid, jsonb, public.missing_item_reason, text)
  from public, anon, authenticated, service_role;

grant execute on function public.get_table_client_history(text, uuid) to service_role;
grant execute on function public.report_missing_items(text, uuid, uuid, jsonb, public.missing_item_reason, text)
  to service_role;

comment on function public.get_table_client_history(text, uuid) is
  'Lê a comanda aberta da mesa, fichas e pedidos com itens para a tela do cliente. Só service_role.';
comment on function public.report_missing_items(text, uuid, uuid, jsonb, public.missing_item_reason, text) is
  'Registra aviso de item faltante ou errado para itens de um pedido da comanda aberta da mesa. Só service_role.';

-- ---------------------------------------------------------------------------------------
-- 5. RPCs da equipe (authenticated)
-- ---------------------------------------------------------------------------------------

-- resolve_missing_item_report(p_report_id)
create function public.resolve_missing_item_report(p_report_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_now timestamptz := clock_timestamp();
  v_report public.missing_item_reports%rowtype;
  v_changed boolean := false;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_report_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select m.*
  into v_report
  from public.missing_item_reports m
  where m.id = p_report_id and m.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_report.status = 'open' then
    update public.missing_item_reports m
    set status = 'resolved',
        resolved_at = greatest(v_now, m.created_at),
        resolved_by = v_uid
    where m.id = v_report.id
    returning m.* into v_report;
    v_changed := true;
  end if;

  return jsonb_build_object(
    'ok', true,
    'changed', v_changed,
    'id', v_report.id,
    'status', v_report.status,
    'resolved_at', v_report.resolved_at
  );
end;
$$;

-- staff_update_order_items(p_public_id, p_items, p_reason)
create function public.staff_update_order_items(
  p_public_id uuid,
  p_items jsonb,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_quantity constant integer := 20;
  c_max_reason_length constant integer := 80;
  c_uuid_pattern constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_reason text;
  v_count integer;
  v_element jsonb;
  v_item_id uuid;
  v_qty numeric;
  v_item_ids uuid[] := array[]::uuid[];
  v_quantities integer[] := array[]::integer[];
  v_changed_item_ids uuid[] := array[]::uuid[];
  v_order public.orders%rowtype;
  v_now timestamptz;
  v_tz text;
  v_cutoff time;
  v_today date;
  v_session_closed_at timestamptz;
  v_matched integer;
  v_before jsonb;
  v_after jsonb;
  v_remaining_count integer;
  v_new_total bigint;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_public_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  v_reason := nullif(btrim(p_reason, E' \t\r\n'), '');
  if v_reason is null then
    return jsonb_build_object('ok', false, 'code', 'motivo_obrigatorio');
  end if;
  if char_length(v_reason) > c_max_reason_length then
    return jsonb_build_object('ok', false, 'code', 'motivo_longo');
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count = 0 then
    return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
  end if;

  for v_element in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_element) is distinct from 'object' then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
    end if;
    if jsonb_typeof(v_element -> 'order_item_id') is distinct from 'string'
       or (v_element ->> 'order_item_id') !~ c_uuid_pattern then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
    end if;
    v_item_id := (v_element ->> 'order_item_id')::uuid;

    if jsonb_typeof(v_element -> 'quantity') is distinct from 'number' then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
    end if;
    v_qty := (v_element ->> 'quantity')::numeric;
    if v_qty <> trunc(v_qty) or v_qty < 0 or v_qty > c_max_quantity then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
    end if;

    if v_item_id = any (v_item_ids) then
      return jsonb_build_object('ok', false, 'code', 'itens_invalidos');
    end if;

    v_item_ids := v_item_ids || v_item_id;
    v_quantities := v_quantities || v_qty::integer;
  end loop;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select r.timezone, r.business_day_cutoff
  into v_tz, v_cutoff
  from public.restaurants r
  where r.id = v_rid
  for share;

  select o.*
  into v_order
  from public.orders o
  where o.public_id = p_public_id and o.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  if v_order.source = 'test' then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido');
  end if;
  if v_order.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'code', 'estado_invalido', 'status', v_order.status);
  end if;

  v_now := clock_timestamp();
  v_today := private.business_day_of(v_now, v_tz, v_cutoff);

  select s.closed_at
  into v_session_closed_at
  from public.table_sessions s
  where s.id = v_order.session_id;

  if v_session_closed_at is not null and v_order.business_day <> v_today then
    return jsonb_build_object('ok', false, 'code', 'fora_do_prazo');
  end if;

  select count(*)
  into v_matched
  from public.order_items oi
  where oi.order_id = v_order.id
    and oi.restaurant_id = v_rid
    and oi.id = any (v_item_ids);

  if v_matched <> cardinality(v_item_ids) then
    return jsonb_build_object('ok', false, 'code', 'item_invalido');
  end if;

  select coalesce(array_agg(oi.id), array[]::uuid[])
  into v_changed_item_ids
  from unnest(v_item_ids, v_quantities) as u(id, qty)
  join public.order_items oi
    on oi.id = u.id and oi.order_id = v_order.id and oi.restaurant_id = v_rid
  where oi.quantity is distinct from u.qty;

  if cardinality(v_changed_item_ids) = 0 then
    return jsonb_build_object(
      'ok', true,
      'changed', false,
      'public_id', v_order.public_id,
      'status', v_order.status,
      'total_cents', v_order.total_cents
    );
  end if;

  select jsonb_build_object(
    'status', v_order.status,
    'total_cents', v_order.total_cents,
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'order_item_id', oi.id,
          'product_id', oi.product_id,
          'product_name', oi.product_name,
          'unit_price_cents', oi.unit_price_cents,
          'quantity', oi.quantity
        )
        order by oi.created_at, oi.id
      )
      from public.order_items oi
      where oi.order_id = v_order.id and oi.restaurant_id = v_rid
    ), '[]'::jsonb)
  )
  into v_before;

  update public.missing_item_reports m
  set status = 'resolved',
      resolved_at = greatest(v_now, m.created_at),
      resolved_by = v_uid
  where m.order_id = v_order.id
    and m.restaurant_id = v_rid
    and m.order_item_id = any (v_changed_item_ids)
    and m.status = 'open';

  update public.order_items oi
  set quantity = u.qty
  from unnest(v_item_ids, v_quantities) as u(id, qty)
  where oi.id = u.id
    and oi.order_id = v_order.id
    and oi.restaurant_id = v_rid
    and u.qty > 0
    and oi.quantity <> u.qty;

  delete from public.order_items oi
  using unnest(v_item_ids, v_quantities) as u(id, qty)
  where oi.id = u.id
    and oi.order_id = v_order.id
    and oi.restaurant_id = v_rid
    and u.qty = 0;

  select count(*)::integer, coalesce(sum(oi.quantity::bigint * oi.unit_price_cents), 0)::bigint
  into v_remaining_count, v_new_total
  from public.order_items oi
  where oi.order_id = v_order.id and oi.restaurant_id = v_rid;

  if v_remaining_count = 0 then
    update public.orders o
    set status = 'cancelled',
        delivered_at = null,
        cancelled_at = v_now,
        cancelled_by = 'staff',
        cancel_reason = v_reason,
        total_cents = 0,
        seen_at = coalesce(o.seen_at, v_now),
        handled_by = v_uid
    where o.id = v_order.id
    returning o.* into v_order;
  else
    update public.orders o
    set total_cents = v_new_total::integer,
        handled_by = v_uid
    where o.id = v_order.id
    returning o.* into v_order;
  end if;

  select jsonb_build_object(
    'reason', v_reason,
    'status', v_order.status,
    'total_cents', v_order.total_cents,
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'order_item_id', oi.id,
          'product_id', oi.product_id,
          'product_name', oi.product_name,
          'unit_price_cents', oi.unit_price_cents,
          'quantity', oi.quantity
        )
        order by oi.created_at, oi.id
      )
      from public.order_items oi
      where oi.order_id = v_order.id and oi.restaurant_id = v_rid
    ), '[]'::jsonb)
  )
  into v_after;

  insert into public.audit_log (restaurant_id, user_id, action, entity, entity_id, before, after)
  values (v_rid, v_uid, 'update', 'order_adjustment', v_order.id, v_before, v_after);

  return jsonb_build_object(
    'ok', true,
    'changed', true,
    'public_id', v_order.public_id,
    'status', v_order.status,
    'total_cents', v_order.total_cents,
    'cancelled', v_remaining_count = 0
  );
end;
$$;

revoke all on function public.resolve_missing_item_report(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.staff_update_order_items(uuid, jsonb, text)
  from public, anon, authenticated, service_role;

grant execute on function public.resolve_missing_item_report(uuid) to authenticated;
grant execute on function public.staff_update_order_items(uuid, jsonb, text) to authenticated;

comment on function public.resolve_missing_item_report(uuid) is
  'Marca um aviso de item faltante/errado como resolvido (open -> resolved). Só funcionário ativo.';
comment on function public.staff_update_order_items(uuid, jsonb, text) is
  'Ajusta quantidades dos itens do pedido (0 remove o item; 0 itens restantes cancela o pedido) com motivo e auditoria. Só funcionário ativo.';

-- ---------------------------------------------------------------------------------------
-- 6. Fechamento/fusão/limpeza passam a resolver/mover missing_item_reports
-- ---------------------------------------------------------------------------------------
create or replace function public.close_table_session(p_table_id uuid, p_force boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_number integer;
  v_session_id uuid;
  v_closed_at timestamptz;
  v_open integer;
  v_orders integer;
  v_total bigint;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_table_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select t.number
  into v_number
  from public.tables t
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select s.id
  into v_session_id
  from public.table_sessions s
  where s.table_id = p_table_id and s.closed_at is null
  for update;

  if not found then
    return jsonb_build_object('ok', true, 'closed', false, 'reason', 'sem_comanda_aberta');
  end if;

  select count(*) filter (where o.status in ('pending', 'preparing')),
         count(*) filter (where o.status <> 'cancelled'),
         coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0)
  into v_open, v_orders, v_total
  from public.orders o
  where o.session_id = v_session_id;

  if v_open > 0 and not coalesce(p_force, false) then
    return jsonb_build_object('ok', false, 'code', 'pedidos_abertos', 'open_orders', v_open);
  end if;

  update public.table_sessions s
  set closed_at = greatest(clock_timestamp(), s.opened_at), closed_by = v_uid
  where s.id = v_session_id
  returning s.closed_at into v_closed_at;

  update public.session_tabs st
  set closed_at = greatest(v_closed_at, st.opened_at), closed_by = v_uid
  where st.session_id = v_session_id and st.closed_at is null;

  update public.missing_item_reports m
  set status = 'resolved',
      resolved_at = greatest(v_closed_at, m.created_at),
      resolved_by = v_uid
  where m.session_id = v_session_id
    and m.restaurant_id = v_rid
    and m.status = 'open';

  return jsonb_build_object(
    'ok', true, 'closed', true, 'session_id', v_session_id, 'table_number', v_number,
    'orders_count', v_orders, 'total_cents', v_total, 'open_orders', v_open,
    'forced', v_open > 0);
end;
$$;

create or replace function public.close_table_tab(p_tab_id uuid, p_force boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_tab public.session_tabs%rowtype;
  v_closed_at timestamptz;
  v_table_number integer;
  v_open integer;
  v_orders integer;
  v_total bigint;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_tab_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select st.*
  into v_tab
  from public.session_tabs st
  where st.id = p_tab_id and st.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_tab.closed_at is not null then
    return jsonb_build_object('ok', true, 'closed', false, 'reason', 'ficha_ja_fechada');
  end if;

  select count(*) filter (where o.status in ('pending', 'preparing')),
         count(*) filter (where o.status <> 'cancelled'),
         coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0)
  into v_open, v_orders, v_total
  from public.orders o
  where o.tab_id = p_tab_id;

  if v_open > 0 and not coalesce(p_force, false) then
    return jsonb_build_object('ok', false, 'code', 'pedidos_abertos', 'open_orders', v_open);
  end if;

  update public.session_tabs st
  set closed_at = greatest(clock_timestamp(), st.opened_at),
      closed_by = v_uid
  where st.id = p_tab_id
  returning st.closed_at into v_closed_at;

  update public.missing_item_reports m
  set status = 'resolved',
      resolved_at = greatest(v_closed_at, m.created_at),
      resolved_by = v_uid
  where m.tab_id = p_tab_id
    and m.restaurant_id = v_rid
    and m.status = 'open';

  select t.number into v_table_number
  from public.tables t
  where t.id = v_tab.table_id and t.restaurant_id = v_rid;

  return jsonb_build_object(
    'ok', true,
    'closed', true,
    'tab_id', v_tab.id,
    'tab_number', v_tab.tab_number,
    'session_id', v_tab.session_id,
    'table_number', v_table_number,
    'orders_count', v_orders,
    'total_cents', v_total,
    'open_orders', v_open,
    'forced', v_open > 0
  );
end;
$$;

create or replace function public.merge_table_tabs(p_source_tab_id uuid, p_target_tab_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_now timestamptz;
  v_locked_ids uuid[];
  v_source public.session_tabs%rowtype;
  v_target public.session_tabs%rowtype;
  v_session_closed_at timestamptz;
  v_moved_orders integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_source_tab_id is null or p_target_tab_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_source_tab_id = p_target_tab_id then
    return jsonb_build_object('ok', false, 'code', 'mesma_ficha');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select array_agg(locked.id)
  into v_locked_ids
  from (
    select st.id
    from public.session_tabs st
    where st.id in (p_source_tab_id, p_target_tab_id)
      and st.restaurant_id = v_rid
    order by st.id
    for update
  ) locked;

  if coalesce(cardinality(v_locked_ids), 0) <> 2 then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  select * into v_source from public.session_tabs where id = p_source_tab_id;
  select * into v_target from public.session_tabs where id = p_target_tab_id;

  if v_source.session_id <> v_target.session_id then
    return jsonb_build_object('ok', false, 'code', 'comandas_diferentes');
  end if;

  select s.closed_at into v_session_closed_at
  from public.table_sessions s
  where s.id = v_source.session_id;

  if v_session_closed_at is not null then
    return jsonb_build_object('ok', false, 'code', 'comanda_fechada');
  end if;

  if v_source.closed_at is not null or v_target.closed_at is not null then
    return jsonb_build_object('ok', false, 'code', 'ficha_fechada');
  end if;

  v_now := clock_timestamp();

  if exists (
    select 1 from public.service_calls c
    where c.table_id = v_target.table_id
      and c.kind = 'bill'
      and c.status = 'open'
      and c.tab_id = v_target.id
  ) then
    update public.service_calls c
    set status = 'done',
        resolved_at = greatest(v_now, c.created_at),
        resolved_by = v_uid
    where c.tab_id = v_source.id
      and c.restaurant_id = v_rid
      and c.kind = 'bill'
      and c.status = 'open';
  end if;

  update public.service_calls c
  set tab_id = v_target.id
  where c.tab_id = v_source.id
    and c.restaurant_id = v_rid;

  update public.missing_item_reports m
  set tab_id = v_target.id
  where m.tab_id = v_source.id
    and m.restaurant_id = v_rid;

  update public.orders o
  set tab_id = v_target.id
  where o.tab_id = v_source.id
    and o.restaurant_id = v_rid;
  get diagnostics v_moved_orders = row_count;

  update public.session_tabs st
  set closed_at = greatest(v_now, st.opened_at),
      closed_by = v_uid
  where st.id = v_source.id;

  insert into public.audit_log (restaurant_id, user_id, action, entity, entity_id, before, after)
  values (
    v_rid,
    v_uid,
    'update',
    'session_tabs_merge',
    v_target.id,
    jsonb_build_object(
      'source_tab_id', v_source.id,
      'source_tab_number', v_source.tab_number,
      'source_label', v_source.label,
      'target_tab_id', v_target.id,
      'target_tab_number', v_target.tab_number,
      'target_label', v_target.label
    ),
    jsonb_build_object(
      'target_tab_id', v_target.id,
      'target_tab_number', v_target.tab_number,
      'moved_orders', v_moved_orders,
      'closed_source_tab_id', v_source.id
    )
  );

  return jsonb_build_object(
    'ok', true,
    'source_tab_id', v_source.id,
    'source_tab_number', v_source.tab_number,
    'target_tab_id', v_target.id,
    'target_tab_number', v_target.tab_number,
    'moved_orders', v_moved_orders
  );
end;
$$;

create or replace function private.close_idle_sessions(p_now timestamptz default clock_timestamp())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with closed_sessions as (
    update public.table_sessions s
    set closed_at = greatest(p_now, s.opened_at)
    where s.closed_at is null
      and greatest(
            s.opened_at,
            coalesce((select max(o.updated_at) from public.orders o where o.session_id = s.id), s.opened_at),
            coalesce((select max(c.updated_at) from public.service_calls c where c.session_id = s.id), s.opened_at),
            coalesce((select max(m.updated_at) from public.missing_item_reports m where m.session_id = s.id), s.opened_at)
          ) < p_now - interval '4 hours'
    returning s.id, s.closed_at
  ),
  closed_tabs as (
    update public.session_tabs st
    set closed_at = greatest(cs.closed_at, st.opened_at)
    from closed_sessions cs
    where st.session_id = cs.id and st.closed_at is null
    returning st.id
  ),
  resolved_reports as (
    update public.missing_item_reports m
    set status = 'resolved',
        resolved_at = greatest(cs.closed_at, m.created_at)
    from closed_sessions cs
    where m.session_id = cs.id and m.status = 'open'
    returning m.id
  )
  select count(*) into v_count from closed_sessions;
  return v_count;
end;
$$;

create or replace function private.close_sessions_at_business_day_rollover(
  p_now timestamptz default clock_timestamp()
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with closed_sessions as (
    update public.table_sessions s
    set closed_at = greatest(p_now, s.opened_at)
    from public.restaurants r
    where r.id = s.restaurant_id
      and s.closed_at is null
      and private.business_day_of(s.opened_at, r.timezone, r.business_day_cutoff)
          < private.business_day_of(p_now, r.timezone, r.business_day_cutoff)
    returning s.id, s.closed_at
  ),
  closed_tabs as (
    update public.session_tabs st
    set closed_at = greatest(cs.closed_at, st.opened_at)
    from closed_sessions cs
    where st.session_id = cs.id and st.closed_at is null
    returning st.id
  ),
  resolved_reports as (
    update public.missing_item_reports m
    set status = 'resolved',
        resolved_at = greatest(cs.closed_at, m.created_at)
    from closed_sessions cs
    where m.session_id = cs.id and m.status = 'open'
    returning m.id
  )
  select count(*) into v_count from closed_sessions;
  return v_count;
end;
$$;

revoke all on function private.close_idle_sessions(timestamptz) from public;
revoke all on function private.close_sessions_at_business_day_rollover(timestamptz) from public;

-- ---------------------------------------------------------------------------------------
-- 7. Atualizar public.get_panel_snapshot()
-- ---------------------------------------------------------------------------------------
create or replace function public.get_panel_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_history_limit constant integer := 300;
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_role public.user_role;
  v_now timestamptz := clock_timestamp();
  r record;
  v_day date;
  v_stats jsonb;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;

  select p.role into v_role
  from public.profiles p
  where p.id = v_uid and p.active;

  select x.id, x.name, x.timezone, x.business_day_cutoff, x.simple_mode, x.warn_after_s,
         x.late_after_s, x.ordering_enabled, x.ordering_paused_until, x.require_live_panel,
         x.panel_last_seen_at, x.panel_last_seen_by_role,
         x.staff_can_manage_menu, x.staff_menu_access_until,
         x.staff_can_manage_tables_qr, x.staff_tables_qr_access_until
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
      'require_live_panel', r.require_live_panel,
      'panel_last_seen_at', r.panel_last_seen_at,
      'panel_last_seen_by_role', r.panel_last_seen_by_role,
      'panel_online', r.panel_last_seen_at is not null and r.panel_last_seen_at >= v_now - interval '2 minutes',
      'ordering', private.ordering_state(v_rid, v_now)
    ),
    'permissions', jsonb_build_object(
      'role', v_role,
      'can_manage_menu', private.can_manage_menu(v_rid),
      'can_manage_tables_qr', private.can_manage_tables_qr(v_rid),
      'staff_can_manage_menu', r.staff_can_manage_menu,
      'staff_menu_access_until', r.staff_menu_access_until,
      'staff_can_manage_tables_qr', r.staff_can_manage_tables_qr,
      'staff_tables_qr_access_until', r.staff_tables_qr_access_until
    ),
    'orders', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'public_id', o.public_id,
          'daily_number', o.daily_number,
          'table_id', o.table_id,
          'table_number', t.number,
          'session_id', o.session_id,
          'tab_id', o.tab_id,
          'tab_number', st.tab_number,
          'tab_label', st.label,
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
                'id', i.id,
                'name', i.product_name,
                'quantity', i.quantity,
                'unit_price_cents', i.unit_price_cents,
                'is_alcoholic', p.is_alcoholic,
                'image_thumb_path', p.image_thumb_path)
              order by i.created_at, i.product_name, i.id)
            from public.order_items i
            join public.products p on p.id = i.product_id and p.restaurant_id = i.restaurant_id
            where i.order_id = o.id and i.restaurant_id = o.restaurant_id
          ), '[]'::jsonb))
        order by o.created_at, o.daily_number)
      from public.orders o
      join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
      left join public.session_tabs st on st.id = o.tab_id and st.restaurant_id = o.restaurant_id
      where o.restaurant_id = v_rid and o.status in ('pending', 'preparing')
    ), '[]'::jsonb),
    'service_calls', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'kind', c.kind,
          'table_id', c.table_id,
          'table_number', t.number,
          'tab_id', c.tab_id,
          'tab_number', st.tab_number,
          'tab_label', st.label,
          'created_at', c.created_at)
        order by c.created_at)
      from public.service_calls c
      join public.tables t on t.id = c.table_id and t.restaurant_id = c.restaurant_id
      left join public.session_tabs st on st.id = c.tab_id and st.restaurant_id = c.restaurant_id
      where c.restaurant_id = v_rid and c.status = 'open'
    ), '[]'::jsonb),
    'missing_reports', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'order_public_id', o.public_id,
          'daily_number', o.daily_number,
          'order_item_id', m.order_item_id,
          'product_id', oi.product_id,
          'product_name', oi.product_name,
          'unit_price_cents', oi.unit_price_cents,
          'ordered_quantity', oi.quantity,
          'missing_quantity', m.missing_quantity,
          'reason', m.reason,
          'note', m.note,
          'table_id', m.table_id,
          'table_number', t.number,
          'session_id', m.session_id,
          'tab_id', m.tab_id,
          'tab_number', st.tab_number,
          'tab_label', st.label,
          'created_at', m.created_at
        )
        order by m.created_at, m.id
      )
      from public.missing_item_reports m
      join public.orders o on o.id = m.order_id and o.restaurant_id = m.restaurant_id
      join public.order_items oi on oi.id = m.order_item_id and oi.restaurant_id = m.restaurant_id
      join public.tables t on t.id = m.table_id and t.restaurant_id = m.restaurant_id
      left join public.session_tabs st on st.id = m.tab_id and st.restaurant_id = m.restaurant_id
      where m.restaurant_id = v_rid and m.status = 'open'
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
            'session_id', o.session_id,
            'tab_id', o.tab_id,
            'tab_number', st.tab_number,
            'tab_label', st.label,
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
                jsonb_build_object(
                  'id', i.id,
                  'name', i.product_name,
                  'quantity', i.quantity,
                  'unit_price_cents', i.unit_price_cents)
                order by i.created_at, i.product_name, i.id)
              from public.order_items i
              where i.order_id = o.id and i.restaurant_id = o.restaurant_id
            ), '[]'::jsonb)) as j
        from public.orders o
        join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
        left join public.session_tabs st on st.id = o.tab_id and st.restaurant_id = o.restaurant_id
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
            'total_cents', agg.total_cents,
            'tabs', coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'id', st.id,
                  'tab_number', st.tab_number,
                  'label', st.label,
                  'opened_at', st.opened_at,
                  'closed_at', st.closed_at,
                  'orders_count', coalesce(tab_agg.orders_count, 0),
                  'open_orders', coalesce(tab_agg.open_orders, 0),
                  'total_cents', coalesce(tab_agg.total_cents, 0)
                )
                order by st.tab_number
              )
              from public.session_tabs st
              left join lateral (
                select count(*) filter (where o.status <> 'cancelled') as orders_count,
                       count(*) filter (where o.status in ('pending', 'preparing')) as open_orders,
                       coalesce(sum(o.total_cents) filter (where o.status <> 'cancelled'), 0) as total_cents
                from public.orders o
                where o.tab_id = st.id
              ) tab_agg on true
              where st.session_id = s.id and st.restaurant_id = s.restaurant_id
            ), '[]'::jsonb)) end)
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

comment on function public.get_panel_snapshot() is
  'Retrato do painel do balcão (presença, permissões, fila, chamados, avisos de falta, histórico do dia, contagens, esgotados, mesas, comandas e fichas) numa só consulta. Só funcionário ativo.';

-- ---------------------------------------------------------------------------------------
-- 8. Estatísticas (stats_pedidos, stats_numeros, stats_report, stats_export)
-- ---------------------------------------------------------------------------------------
drop function public.stats_export(date, date);
drop function public.stats_report(date, date);
drop function private.stats_numeros(uuid, date, date);
drop function private.stats_pedidos(uuid, date, date);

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
  tab_id uuid,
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
         o.tab_id,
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
  ),
  faltas as (
    select m.id,
           m.reason,
           m.status,
           m.missing_quantity,
           m.created_at,
           m.resolved_at,
           oi.product_id,
           oi.product_name,
           pr.image_thumb_path
    from public.missing_item_reports m
    cross join r
    join public.orders o on o.id = m.order_id and o.restaurant_id = v_rid and o.source <> 'test'
    join public.order_items oi on oi.id = m.order_item_id and oi.restaurant_id = v_rid
    left join public.products pr on pr.id = oi.product_id and pr.restaurant_id = v_rid
    where m.restaurant_id = v_rid
      and m.created_at >= ((p_from - 1)::timestamp at time zone r.timezone)
      and m.created_at < ((p_to + 2)::timestamp at time zone r.timezone)
      and private.business_day_of(m.created_at, r.timezone, r.business_day_cutoff)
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
        'table_number', m.number,
        'orders', m.orders,
        'sessions', m.sessions,
        'tabs', m.tabs,
        'drinks', m.drinks,
        'value_cents', m.v) order by m.drinks desc, m.v desc, m.number), '[]'::jsonb)
      from (
        select tb.number,
               count(*) as orders,
               count(distinct e.session_id) as sessions,
               count(distinct e.tab_id) as tabs,
               sum(e.q)::bigint as drinks,
               sum(e.v)::bigint as v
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
          from (select e.session_id, sum(e.v) as v from ent e group by e.session_id) s),
        'tabs', (select count(distinct e.tab_id) from ent e where e.tab_id is not null),
        'per_tab_cents', (
          select round(sum(t.v)::numeric / nullif(count(*), 0))::bigint
          from (select e.tab_id, sum(e.v) as v from ent e where e.tab_id is not null group by e.tab_id) t),
        'avg_tabs_per_session', (
          select round(count(distinct e.tab_id)::numeric / nullif(count(distinct e.session_id), 0), 2)
          from ent e),
        'shared_sessions', (
          select count(*)
          from (
            select e.session_id
            from ent e
            where e.tab_id is not null
            group by e.session_id
            having count(distinct e.tab_id) > 1
          ) sh))),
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
      from chamados c),
    'missing_reports', (
      select jsonb_build_object(
        'total', count(*),
        'open', count(*) filter (where f.status = 'open'),
        'resolved', count(*) filter (where f.status = 'resolved'),
        'missing_count', count(*) filter (where f.reason = 'missing'),
        'wrong_item_count', count(*) filter (where f.reason = 'wrong_item'),
        'avg_resolve_s', round(avg(extract(epoch from (f.resolved_at - f.created_at)))
          filter (where f.status = 'resolved'))::bigint,
        'top_products', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'product_id', tp.product_id,
            'name', tp.name,
            'image_thumb_path', tp.image_thumb_path,
            'reports', tp.reports,
            'missing_quantity', tp.missing_quantity
          ) order by tp.reports desc, tp.missing_quantity desc, tp.name, tp.product_id), '[]'::jsonb)
          from (
            select f2.product_id,
                   (array_agg(f2.product_name order by f2.created_at desc, f2.id))[1] as name,
                   max(f2.image_thumb_path) as image_thumb_path,
                   count(*) as reports,
                   sum(f2.missing_quantity)::bigint as missing_quantity
            from faltas f2
            group by f2.product_id
            order by count(*) desc, sum(f2.missing_quantity) desc,
                     (array_agg(f2.product_name order by f2.created_at desc, f2.id))[1], f2.product_id
            limit 10
          ) tp
        ))
      from faltas f)
  )
  into v_result;

  return v_result;
end;
$$;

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
    'session_code', upper(substr(replace(p.session_id::text, '-', ''), 1, 6)),
    'tab_label', case
      when st.id is null then 'Balcão'
      when st.label is not null then 'Ficha ' || st.tab_number || ' (' || st.label || ')'
      else 'Ficha ' || st.tab_number
    end,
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
  left join public.session_tabs st on st.id = p.tab_id and st.restaurant_id = v_rid
  left join public.products pr on pr.id = i.product_id and pr.restaurant_id = v_rid
  left join public.categories c on c.id = pr.category_id and c.restaurant_id = v_rid
  where p.status = 'delivered';

  return jsonb_build_object('ok', true, 'rows', v_rows);
end;
$$;

revoke all on function public.stats_report(date, date) from public, anon, authenticated, service_role;
grant execute on function public.stats_report(date, date) to authenticated;

revoke all on function public.stats_export(date, date) from public, anon, authenticated, service_role;
grant execute on function public.stats_export(date, date) to authenticated;

comment on function public.stats_report(date, date) is
  'Estatísticas do período (dias de operação, inclusivos) para a tela /dono: números do topo com o período anterior, por dia, mais e menos vendidas, horários de pico, mesas, categorias, atendimento, ticket (com fichas), chamados e avisos de falta. Só o dono; fora das vendas: pedidos de teste e cancelados.';
comment on function public.stats_export(date, date) is
  'Linhas da planilha de vendas do período (um item vendido por linha, pedidos entregues e sem teste), com código da comanda e ficha. Só o dono.';
