-- VieirasQR, Fase 1 (2 de 3): fichas por celular (session_tabs), pedidos/chamados por ficha e RPCs.
--
-- O que muda:
--   * Tabela public.session_tabs (fichas dentro de uma comanda aberta/fechada), com apelido opcional
--     até 24 caracteres e até uma ficha aberta por (session_id, client_id).
--   * orders.tab_id e service_calls.tab_id, com FKs compostas para session_tabs.
--   * service_calls passa a permitir um chamado aberto de garçom por mesa e um chamado aberto de
--     conta por ficha (ou para a mesa sem ficha).
--   * Backfill dos pedidos existentes (não teste, com client_id).
--   * private.create_order_core cria/reaproveita ficha para source = 'qr', valida ficha aberta para
--     source = 'staff' com p_tab_id, e deixa nulo para source = 'test'.
--   * Novas RPCs: close_table_tab, rename_table_tab, merge_table_tabs, create_manual_tab (equipe)
--     e set_client_tab_label (cliente/servidor).
--   * Fechamento em cascata de session_tabs em close_table_session, close_idle_sessions e
--     close_sessions_at_business_day_rollover + gatilho Realtime notify_balcao_session_tab.

-- ---------------------------------------------------------------------------------------
-- 1. Tabela public.session_tabs
-- ---------------------------------------------------------------------------------------
create table public.session_tabs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  table_id uuid not null,
  session_id uuid not null,
  tab_number integer not null check (tab_number > 0),
  client_id uuid,
  label text check (label is null or (char_length(btrim(label)) between 1 and 24)),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint session_tabs_closed_after_opened check (closed_at is null or closed_at >= opened_at),
  constraint session_tabs_closed_by_needs_closed_at check (closed_by is null or closed_at is not null),
  unique (id, restaurant_id),
  unique (id, session_id, restaurant_id),
  unique (session_id, tab_number),
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  foreign key (session_id, table_id, restaurant_id)
    references public.table_sessions (id, table_id, restaurant_id) on delete restrict,
  foreign key (closed_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict
);

create unique index session_tabs_one_open_per_client
  on public.session_tabs (session_id, client_id)
  where closed_at is null and client_id is not null;
create index session_tabs_session_idx on public.session_tabs (session_id, tab_number);
create index session_tabs_restaurant_opened_idx on public.session_tabs (restaurant_id, opened_at);

create trigger set_updated_at
  before update on public.session_tabs
  for each row execute function private.set_updated_at();

create trigger forbid_restaurant_id_change
  before update of restaurant_id on public.session_tabs
  for each row execute function private.forbid_restaurant_id_change();

alter table public.session_tabs enable row level security;

create policy "equipe le fichas" on public.session_tabs
  for select to authenticated
  using ((select private.is_staff(restaurant_id)));

revoke all on public.session_tabs from public, anon, authenticated, service_role;
grant select on public.session_tabs to authenticated;
grant select, insert, update, delete on public.session_tabs to service_role;

-- ---------------------------------------------------------------------------------------
-- 2. Coluna tab_id em orders e service_calls + índices de chamados
-- ---------------------------------------------------------------------------------------
alter table public.orders
  add column tab_id uuid,
  add constraint orders_tab_fk
    foreign key (tab_id, session_id, restaurant_id)
    references public.session_tabs (id, session_id, restaurant_id) on delete restrict;

create index orders_tab_idx on public.orders (tab_id) where tab_id is not null;

alter table public.service_calls
  add column tab_id uuid,
  add constraint service_calls_tab_needs_session check (tab_id is null or session_id is not null),
  add constraint service_calls_tab_fk
    foreign key (tab_id, session_id, restaurant_id)
    references public.session_tabs (id, session_id, restaurant_id) on delete restrict;

create index service_calls_tab_idx on public.service_calls (tab_id) where tab_id is not null;

drop index public.service_calls_one_open_per_table_kind;

create unique index service_calls_one_open_waiter_per_table
  on public.service_calls (table_id)
  where status = 'open' and kind = 'waiter';

create unique index service_calls_one_open_bill_per_tab
  on public.service_calls (table_id, coalesce(tab_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'open' and kind = 'bill';

-- ---------------------------------------------------------------------------------------
-- 3. Backfill de dados existentes
-- ---------------------------------------------------------------------------------------
with pairs as (
  select
    o.restaurant_id,
    o.table_id,
    o.session_id,
    o.client_id,
    row_number() over (partition by o.session_id order by min(o.created_at), o.client_id) as tab_number,
    greatest(s.opened_at, min(o.created_at)) as opened_at,
    case
      when s.closed_at is not null then greatest(s.closed_at, min(o.created_at))
    end as closed_at,
    s.closed_by
  from public.orders o
  join public.table_sessions s
    on s.id = o.session_id and s.restaurant_id = o.restaurant_id
  where o.source <> 'test'
    and o.client_id is not null
    and o.tab_id is null
  group by o.restaurant_id, o.table_id, o.session_id, o.client_id, s.opened_at, s.closed_at, s.closed_by
),
inserted as (
  insert into public.session_tabs (
    restaurant_id, table_id, session_id, tab_number, client_id, opened_at, closed_at, closed_by
  )
  select
    p.restaurant_id, p.table_id, p.session_id, p.tab_number, p.client_id, p.opened_at, p.closed_at, p.closed_by
  from pairs p
  returning id, session_id, client_id, restaurant_id
)
update public.orders o
set tab_id = i.id
from inserted i
where o.session_id = i.session_id
  and o.client_id = i.client_id
  and o.restaurant_id = i.restaurant_id
  and o.source <> 'test'
  and o.tab_id is null;

-- ---------------------------------------------------------------------------------------
-- 4. Atualização de order_result, create_order_core, place_order_at, create_test_order, staff_place_order
-- ---------------------------------------------------------------------------------------
create or replace function private.order_result(p_order_id uuid, p_replayed boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', true,
    'public_id', o.public_id,
    'daily_number', o.daily_number,
    'total_cents', o.total_cents,
    'table_number', t.number,
    'tab_id', o.tab_id,
    'tab_number', st.tab_number,
    'created_at', o.created_at,
    'replayed', p_replayed
  )
  from public.orders o
  join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
  left join public.session_tabs st on st.id = o.tab_id and st.restaurant_id = o.restaurant_id
  where o.id = p_order_id;
$$;

revoke all on function private.order_result(uuid, boolean) from public;

drop function private.create_order_core(
  timestamptz, uuid, uuid, public.order_source, uuid, uuid, jsonb, text, uuid, boolean);

create function private.create_order_core(
  p_now timestamptz,
  p_restaurant_id uuid,
  p_table_id uuid,
  p_source public.order_source,
  p_client_id uuid,
  p_idempotency_key uuid,
  p_items jsonb,
  p_note text,
  p_handled_by uuid,
  p_mark_seen boolean,
  p_tab_id uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_distinct_products constant integer := 15;
  c_max_quantity constant integer := 20;
  c_max_note_length constant integer := 140;
  c_test_number_base constant integer := 9000;
  c_uuid_pattern constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

  v_count integer;
  v_element jsonb;
  v_product_text text;
  v_quantity numeric;
  v_product_ids uuid[] := array[]::uuid[];
  v_quantities integer[] := array[]::integer[];
  v_note text;
  v_unavailable jsonb;
  v_total bigint;
  v_business_day date;
  v_max_number integer;
  v_daily_number integer;
  v_session_id uuid;
  v_session_opened_at timestamptz;
  v_tab_id uuid;
  v_next_tab_number integer;
  v_order_id uuid;
begin
  -- Conferência do que veio no pedido (sem tocar no banco ainda)
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'itens_formato');
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count = 0 then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'lista_vazia');
  end if;
  if v_count > c_max_distinct_products then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'muitas_bebidas');
  end if;

  for v_element in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_element) is distinct from 'object' then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'itens_formato');
    end if;

    if jsonb_typeof(v_element -> 'product_id') is distinct from 'string' then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'bebida_invalida');
    end if;
    v_product_text := v_element ->> 'product_id';
    if v_product_text !~ c_uuid_pattern then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'bebida_invalida');
    end if;

    if jsonb_typeof(v_element -> 'quantity') is distinct from 'number' then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'quantidade_invalida');
    end if;
    v_quantity := (v_element ->> 'quantity')::numeric;
    if v_quantity <> trunc(v_quantity) or v_quantity < 1 or v_quantity > c_max_quantity then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'quantidade_invalida');
    end if;

    if v_product_text::uuid = any (v_product_ids) then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'itens_repetidos');
    end if;

    v_product_ids := v_product_ids || v_product_text::uuid;
    v_quantities := v_quantities || v_quantity::integer;
  end loop;

  v_note := nullif(btrim(p_note, E' \t\r\n'), '');
  if v_note is not null and char_length(v_note) > c_max_note_length then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'observacao_longa');
  end if;

  perform 1
  from public.products p
  where p.id = any (v_product_ids) and p.restaurant_id = p_restaurant_id
  order by p.id
  for share;

  select count(*) into v_count
  from public.products p
  where p.id = any (v_product_ids) and p.restaurant_id = p_restaurant_id;
  if v_count <> cardinality(v_product_ids) then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'bebida_inexistente');
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'product_id', p.id,
             'name', p.name,
             'reason', case when p.archived_at is not null or not c.active then 'removida' else 'esgotado' end)
           order by u.ord), '[]'::jsonb)
  into v_unavailable
  from unnest(v_product_ids) with ordinality as u(id, ord)
  join public.products p on p.id = u.id and p.restaurant_id = p_restaurant_id
  join public.categories c on c.id = p.category_id and c.restaurant_id = p.restaurant_id
  where p.archived_at is not null or not p.is_available or not c.active;

  if jsonb_array_length(v_unavailable) > 0 then
    return jsonb_build_object('ok', false, 'code', 'esgotado', 'items', v_unavailable);
  end if;

  select sum(p.price_cents::bigint * u.quantity)
  into v_total
  from unnest(v_product_ids, v_quantities) as u(id, quantity)
  join public.products p on p.id = u.id and p.restaurant_id = p_restaurant_id;

  if v_total > 2147483647 then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'total_alto');
  end if;

  -- Comanda aberta da mesa
  select s.id, s.opened_at
  into v_session_id, v_session_opened_at
  from public.table_sessions s
  where s.table_id = p_table_id and s.closed_at is null
  for share;

  if not found then
    -- Se o balcão pediu uma ficha específica mas a mesa não tem comanda aberta, recusa antes de gravar
    if p_source = 'staff' and p_tab_id is not null then
      return jsonb_build_object('ok', false, 'code', 'ficha_invalida');
    end if;

    insert into public.table_sessions (restaurant_id, table_id, opened_at)
    values (p_restaurant_id, p_table_id, p_now)
    returning id, opened_at into v_session_id, v_session_opened_at;
  end if;

  -- Ficha da comanda conforme a origem
  if p_source = 'staff' and p_tab_id is not null then
    select st.id
    into v_tab_id
    from public.session_tabs st
    where st.id = p_tab_id
      and st.session_id = v_session_id
      and st.restaurant_id = p_restaurant_id
      and st.closed_at is null;

    if not found then
      return jsonb_build_object('ok', false, 'code', 'ficha_invalida');
    end if;
  elsif p_source = 'qr' and p_client_id is not null then
    select st.id
    into v_tab_id
    from public.session_tabs st
    where st.session_id = v_session_id
      and st.client_id = p_client_id
      and st.closed_at is null;

    if not found then
      select coalesce(max(st.tab_number), 0) + 1
      into v_next_tab_number
      from public.session_tabs st
      where st.session_id = v_session_id;

      insert into public.session_tabs (
        restaurant_id, table_id, session_id, tab_number, client_id, opened_at
      )
      values (
        p_restaurant_id, p_table_id, v_session_id, v_next_tab_number, p_client_id,
        greatest(p_now, v_session_opened_at)
      )
      returning id into v_tab_id;
    end if;
  else
    v_tab_id := null;
  end if;

  -- Número do dia
  v_business_day := private.business_day_of(
    p_now,
    (select r.timezone from public.restaurants r where r.id = p_restaurant_id),
    (select r.business_day_cutoff from public.restaurants r where r.id = p_restaurant_id)
  );

  if p_source = 'test' then
    select coalesce(max(o.daily_number), c_test_number_base) + 1
    into v_daily_number
    from public.orders o
    where o.restaurant_id = p_restaurant_id
      and o.business_day = v_business_day
      and o.source = 'test';
  else
    select coalesce(max(o.daily_number), 0)
    into v_max_number
    from public.orders o
    where o.restaurant_id = p_restaurant_id
      and o.business_day = v_business_day
      and o.source <> 'test';

    insert into private.order_counters as oc (restaurant_id, business_day, last_number)
    values (p_restaurant_id, v_business_day, v_max_number + 1)
    on conflict (restaurant_id, business_day)
    do update set last_number = greatest(oc.last_number, v_max_number) + 1
    returning oc.last_number into v_daily_number;
  end if;

  insert into public.orders (
    restaurant_id, daily_number, business_day, table_id, session_id, tab_id, status, source,
    client_id, idempotency_key, note, total_cents, created_at, seen_at, handled_by
  )
  values (
    p_restaurant_id, v_daily_number, v_business_day, p_table_id, v_session_id, v_tab_id, 'pending', p_source,
    p_client_id, p_idempotency_key, v_note, v_total::integer, p_now,
    case when p_mark_seen then p_now end, p_handled_by
  )
  returning id into v_order_id;

  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
  select p_restaurant_id, v_order_id, p.id, p.name, p.price_cents, u.quantity
  from unnest(v_product_ids, v_quantities) as u(id, quantity)
  join public.products p on p.id = u.id and p.restaurant_id = p_restaurant_id;

  return private.order_result(v_order_id, false);
end;
$$;

revoke all on function private.create_order_core(
  timestamptz, uuid, uuid, public.order_source, uuid, uuid, jsonb, text, uuid, boolean, uuid) from public;

create or replace function private.place_order_at(
  p_now timestamptz,
  p_token text,
  p_client_id uuid,
  p_idempotency_key uuid,
  p_items jsonb,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_pending_per_client constant integer := 3;
  c_max_orders_per_table constant integer := 6;

  v_replay jsonb;
  v_table_id uuid;
  v_restaurant_id uuid;
  v_table_active boolean;
  v_table_blocked boolean;
  v_now timestamptz;
  v_state jsonb;
  v_count integer;
begin
  if p_token is null or p_client_id is null or p_idempotency_key is null then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'parametros_ausentes');
  end if;

  v_replay := private.order_replay(p_client_id, p_idempotency_key);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_token !~ '^[A-HJ-NP-Za-km-np-z2-9]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;

  select t.restaurant_id
  into v_restaurant_id
  from public.tables t
  where t.qr_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_restaurant_id::text, 0));

  v_now := coalesce(p_now, clock_timestamp());

  v_replay := private.order_replay(p_client_id, p_idempotency_key);
  if v_replay is not null then
    return v_replay;
  end if;

  select t.id, t.active, t.ordering_blocked
  into v_table_id, v_table_active, v_table_blocked
  from public.tables t
  where t.qr_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_table_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;
  if v_table_blocked then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'bloqueada');
  end if;

  v_state := private.ordering_state(v_restaurant_id, v_now);
  if not (v_state ->> 'accepting')::boolean then
    return jsonb_build_object('ok', false, 'code', 'pedidos_fechados') || (v_state - 'accepting');
  end if;

  select count(*) into v_count
  from public.orders o
  where o.restaurant_id = v_restaurant_id
    and o.client_id = p_client_id
    and o.status = 'pending';
  if v_count >= c_max_pending_per_client then
    return jsonb_build_object('ok', false, 'code', 'muitos_pedidos', 'reason', 'aparelho');
  end if;

  select count(*) into v_count
  from public.orders o
  where o.table_id = v_table_id
    and o.source = 'qr'
    and o.created_at > v_now - interval '10 minutes';
  if v_count >= c_max_orders_per_table then
    return jsonb_build_object('ok', false, 'code', 'muitos_pedidos', 'reason', 'mesa');
  end if;

  return private.create_order_core(
    v_now, v_restaurant_id, v_table_id, 'qr', p_client_id, p_idempotency_key, p_items, p_note,
    null, false, null);
end;
$$;

revoke all on function private.place_order_at(timestamptz, text, uuid, uuid, jsonb, text) from public;

create or replace function public.create_test_order()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_table_id uuid;
  v_items jsonb;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select coalesce(jsonb_agg(jsonb_build_object('product_id', x.id, 'quantity', x.qty) order by x.rn), '[]'::jsonb)
  into v_items
  from (
    select p.id, row_number() over (order by p.is_featured desc, p.sort_order, p.name) as rn,
           case when row_number() over (order by p.is_featured desc, p.sort_order, p.name) = 1 then 2 else 1 end as qty
    from public.products p
    join public.categories c on c.id = p.category_id and c.restaurant_id = p.restaurant_id
    where p.restaurant_id = v_rid and p.is_available and p.archived_at is null and c.active
    order by p.is_featured desc, p.sort_order, p.name
    limit 2
  ) x;

  if jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('ok', false, 'code', 'sem_bebidas');
  end if;

  select t.id into v_table_id
  from public.tables t
  where t.restaurant_id = v_rid and t.is_technical;

  if not found then
    insert into public.tables (restaurant_id, area_id, number, is_technical, active, seats, x, y, w, h)
    values (v_rid, null, 0, true, false, 1, 0, 0, 1, 1)
    returning id into v_table_id;
  end if;

  return private.create_order_core(
    clock_timestamp(), v_rid, v_table_id, 'test', null, gen_random_uuid(), v_items,
    'Pedido de teste', v_uid, false, null);
end;
$$;

drop function public.staff_place_order(uuid, jsonb, text, uuid);

create function public.staff_place_order(
  p_table_id uuid,
  p_items jsonb,
  p_note text,
  p_idempotency_key uuid,
  p_tab_id uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_active boolean;
  v_existing record;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_table_id is null or p_idempotency_key is null then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'parametros_ausentes');
  end if;

  select t.active
  into v_active
  from public.tables t
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select o.id, o.restaurant_id, o.source
  into v_existing
  from public.orders o
  where o.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.restaurant_id = v_rid and v_existing.source = 'staff' then
      return private.order_result(v_existing.id, true);
    end if;
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'chave_reutilizada');
  end if;

  return private.create_order_core(
    clock_timestamp(), v_rid, p_table_id, 'staff', null, p_idempotency_key, p_items, p_note,
    v_uid, true, p_tab_id);
end;
$$;

revoke all on function public.staff_place_order(uuid, jsonb, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.staff_place_order(uuid, jsonb, text, uuid, uuid) to authenticated;

comment on function public.staff_place_order(uuid, jsonb, text, uuid, uuid) is
  'Pedido lançado pelo balcão (source staff), opcionalmente vinculado a uma ficha aberta (p_tab_id). Só funcionário ativo.';

-- ---------------------------------------------------------------------------------------
-- 5. Atualizar create_service_call
-- ---------------------------------------------------------------------------------------
create or replace function public.create_service_call(
  p_token text,
  p_client_id uuid,
  p_kind public.service_call_kind
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_table_id uuid;
  v_restaurant_id uuid;
  v_table_number integer;
  v_table_active boolean;
  v_session_id uuid;
  v_tab_id uuid;
  v_tab_number integer;
  v_call_id uuid;
  v_created_at timestamptz;
  v_existing_tab_id uuid;
  v_existing_tab_number integer;
  v_attempt integer;
begin
  if p_token is null or p_kind is null or p_client_id is null then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'parametros_ausentes');
  end if;

  if p_token !~ '^[A-HJ-NP-Za-km-np-z2-9]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;

  select t.id, t.restaurant_id, t.number, t.active
  into v_table_id, v_restaurant_id, v_table_number, v_table_active
  from public.tables t
  where t.qr_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_table_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;

  select s.id
  into v_session_id
  from public.table_sessions s
  where s.table_id = v_table_id and s.closed_at is null;

  if v_session_id is not null then
    select st.id, st.tab_number
    into v_tab_id, v_tab_number
    from public.session_tabs st
    where st.session_id = v_session_id
      and st.client_id = p_client_id
      and st.closed_at is null;
  end if;

  for v_attempt in 1 .. 3 loop
    if p_kind = 'waiter' then
      insert into public.service_calls (restaurant_id, table_id, session_id, tab_id, kind, client_id)
      values (v_restaurant_id, v_table_id, v_session_id, v_tab_id, p_kind, p_client_id)
      on conflict (table_id) where status = 'open' and kind = 'waiter' do nothing
      returning id, created_at into v_call_id, v_created_at;

      if v_call_id is not null then
        return jsonb_build_object(
          'ok', true, 'kind', p_kind, 'table_number', v_table_number,
          'tab_id', v_tab_id, 'tab_number', v_tab_number,
          'created_at', v_created_at, 'already_open', false);
      end if;

      select c.created_at, c.tab_id, st.tab_number
      into v_created_at, v_existing_tab_id, v_existing_tab_number
      from public.service_calls c
      left join public.session_tabs st on st.id = c.tab_id and st.restaurant_id = c.restaurant_id
      where c.table_id = v_table_id and c.kind = 'waiter' and c.status = 'open';

      if found then
        return jsonb_build_object(
          'ok', true, 'kind', p_kind, 'table_number', v_table_number,
          'tab_id', v_existing_tab_id, 'tab_number', v_existing_tab_number,
          'created_at', v_created_at, 'already_open', true);
      end if;
    else
      insert into public.service_calls (restaurant_id, table_id, session_id, tab_id, kind, client_id)
      values (v_restaurant_id, v_table_id, v_session_id, v_tab_id, p_kind, p_client_id)
      on conflict (table_id, (coalesce(tab_id, '00000000-0000-0000-0000-000000000000'::uuid)))
        where status = 'open' and kind = 'bill' do nothing
      returning id, created_at into v_call_id, v_created_at;

      if v_call_id is not null then
        return jsonb_build_object(
          'ok', true, 'kind', p_kind, 'table_number', v_table_number,
          'tab_id', v_tab_id, 'tab_number', v_tab_number,
          'created_at', v_created_at, 'already_open', false);
      end if;

      select c.created_at, c.tab_id, st.tab_number
      into v_created_at, v_existing_tab_id, v_existing_tab_number
      from public.service_calls c
      left join public.session_tabs st on st.id = c.tab_id and st.restaurant_id = c.restaurant_id
      where c.table_id = v_table_id
        and c.kind = 'bill'
        and c.status = 'open'
        and c.tab_id is not distinct from v_tab_id;

      if found then
        return jsonb_build_object(
          'ok', true, 'kind', p_kind, 'table_number', v_table_number,
          'tab_id', v_existing_tab_id, 'tab_number', v_existing_tab_number,
          'created_at', v_created_at, 'already_open', true);
      end if;
    end if;
  end loop;

  raise exception 'nao foi possivel registrar o chamado (mesa %, tipo %)', v_table_number, p_kind
    using errcode = '55000'; -- object_not_in_prerequisite_state
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 6. Novas RPCs de fichas
-- ---------------------------------------------------------------------------------------

-- close_table_tab(p_tab_id, p_force)
create function public.close_table_tab(p_tab_id uuid, p_force boolean default false)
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
  where st.id = p_tab_id;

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

-- rename_table_tab(p_tab_id, p_label)
create function public.rename_table_tab(p_tab_id uuid, p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_label text := nullif(btrim(p_label, E' \t\r\n'), '');
  v_tab public.session_tabs%rowtype;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_tab_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if v_label is not null and char_length(v_label) > 24 then
    return jsonb_build_object('ok', false, 'code', 'apelido_longo');
  end if;

  select st.*
  into v_tab
  from public.session_tabs st
  where st.id = p_tab_id and st.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  if v_tab.closed_at is not null then
    return jsonb_build_object('ok', false, 'code', 'ficha_fechada');
  end if;

  if v_tab.label is not distinct from v_label then
    return jsonb_build_object(
      'ok', true,
      'changed', false,
      'id', v_tab.id,
      'tab_number', v_tab.tab_number,
      'label', v_tab.label
    );
  end if;

  update public.session_tabs st
  set label = v_label
  where st.id = p_tab_id;

  return jsonb_build_object(
    'ok', true,
    'changed', true,
    'id', v_tab.id,
    'tab_number', v_tab.tab_number,
    'label', v_label
  );
end;
$$;

-- merge_table_tabs(p_source_tab_id, p_target_tab_id)
create function public.merge_table_tabs(p_source_tab_id uuid, p_target_tab_id uuid)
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

  -- Se o destino já tem chamado de conta aberto, resolve o chamado de conta aberto da origem antes de mover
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

-- create_manual_tab(p_table_id, p_label)
create function public.create_manual_tab(p_table_id uuid, p_label text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_label text := nullif(btrim(p_label, E' \t\r\n'), '');
  v_table_number integer;
  v_active boolean;
  v_now timestamptz;
  v_session_id uuid;
  v_session_opened_at timestamptz;
  v_tab_number integer;
  v_tab_id uuid;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_table_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if v_label is not null and char_length(v_label) > 24 then
    return jsonb_build_object('ok', false, 'code', 'apelido_longo');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_rid::text, 0));

  select t.number, t.active
  into v_table_number, v_active
  from public.tables t
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;

  v_now := clock_timestamp();

  select s.id, s.opened_at
  into v_session_id, v_session_opened_at
  from public.table_sessions s
  where s.table_id = p_table_id and s.closed_at is null
  for share;

  if not found then
    insert into public.table_sessions (restaurant_id, table_id, opened_at)
    values (v_rid, p_table_id, v_now)
    returning id, opened_at into v_session_id, v_session_opened_at;
  end if;

  select coalesce(max(st.tab_number), 0) + 1
  into v_tab_number
  from public.session_tabs st
  where st.session_id = v_session_id;

  insert into public.session_tabs (
    restaurant_id, table_id, session_id, tab_number, client_id, label, opened_at
  )
  values (
    v_rid, p_table_id, v_session_id, v_tab_number, null, v_label, greatest(v_now, v_session_opened_at)
  )
  returning id into v_tab_id;

  return jsonb_build_object(
    'ok', true,
    'id', v_tab_id,
    'session_id', v_session_id,
    'table_id', p_table_id,
    'table_number', v_table_number,
    'tab_number', v_tab_number,
    'label', v_label
  );
end;
$$;

-- set_client_tab_label(p_token, p_client_id, p_label)
create function public.set_client_tab_label(
  p_token text,
  p_client_id uuid,
  p_label text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_label text := nullif(btrim(p_label, E' \t\r\n'), '');
  v_table_id uuid;
  v_restaurant_id uuid;
  v_active boolean;
  v_tab public.session_tabs%rowtype;
begin
  if p_token is null or p_client_id is null then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'parametros_ausentes');
  end if;

  if v_label is not null and char_length(v_label) > 24 then
    return jsonb_build_object('ok', false, 'code', 'apelido_longo');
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

  select st.*
  into v_tab
  from public.table_sessions s
  join public.session_tabs st
    on st.session_id = s.id and st.restaurant_id = s.restaurant_id
  where s.table_id = v_table_id
    and s.restaurant_id = v_restaurant_id
    and s.closed_at is null
    and st.client_id = p_client_id
    and st.closed_at is null
  for update of st;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'ficha_nao_encontrada');
  end if;

  if v_tab.label is not distinct from v_label then
    return jsonb_build_object(
      'ok', true,
      'changed', false,
      'tab_id', v_tab.id,
      'tab_number', v_tab.tab_number,
      'label', v_tab.label
    );
  end if;

  update public.session_tabs st
  set label = v_label
  where st.id = v_tab.id;

  return jsonb_build_object(
    'ok', true,
    'changed', true,
    'tab_id', v_tab.id,
    'tab_number', v_tab.tab_number,
    'label', v_label
  );
end;
$$;

revoke all on function public.close_table_tab(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.rename_table_tab(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.merge_table_tabs(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.create_manual_tab(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.set_client_tab_label(text, uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.close_table_tab(uuid, boolean) to authenticated;
grant execute on function public.rename_table_tab(uuid, text) to authenticated;
grant execute on function public.merge_table_tabs(uuid, uuid) to authenticated;
grant execute on function public.create_manual_tab(uuid, text) to authenticated;
grant execute on function public.set_client_tab_label(text, uuid, text) to service_role;

comment on function public.close_table_tab(uuid, boolean) is
  'Fecha uma ficha aberta da comanda (recusa com pedidos_abertos se houver pedido aberto, a menos que p_force). Só funcionário ativo.';
comment on function public.rename_table_tab(uuid, text) is
  'Define ou limpa o apelido (até 24 chars) de uma ficha aberta. Só funcionário ativo.';
comment on function public.merge_table_tabs(uuid, uuid) is
  'Une duas fichas abertas da mesma comanda aberta, movendo pedidos e chamados, fechando a origem e auditando. Só funcionário ativo.';
comment on function public.create_manual_tab(uuid, text) is
  'Cria uma ficha manual (sem client_id) na mesa, abrindo comanda se necessário. Só funcionário ativo.';
comment on function public.set_client_tab_label(text, uuid, text) is
  'Define ou limpa o apelido (até 24 chars) da ficha aberta do próprio aparelho na mesa. Só service_role.';

-- ---------------------------------------------------------------------------------------
-- 7. Fechamento em cascata + gatilho Realtime de fichas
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

  -- Fecha a comanda PRIMEIRO para que o fechamento das fichas não dispare um segundo aviso Realtime
  update public.table_sessions s
  set closed_at = greatest(clock_timestamp(), s.opened_at), closed_by = v_uid
  where s.id = v_session_id
  returning s.closed_at into v_closed_at;

  update public.session_tabs st
  set closed_at = greatest(v_closed_at, st.opened_at), closed_by = v_uid
  where st.session_id = v_session_id and st.closed_at is null;

  return jsonb_build_object(
    'ok', true, 'closed', true, 'session_id', v_session_id, 'table_number', v_number,
    'orders_count', v_orders, 'total_cents', v_total, 'open_orders', v_open,
    'forced', v_open > 0);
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
            coalesce((select max(c.updated_at) from public.service_calls c where c.session_id = s.id), s.opened_at)
          ) < p_now - interval '4 hours'
    returning s.id, s.closed_at
  ),
  closed_tabs as (
    update public.session_tabs st
    set closed_at = greatest(cs.closed_at, st.opened_at)
    from closed_sessions cs
    where st.session_id = cs.id and st.closed_at is null
    returning st.id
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
  )
  select count(*) into v_count from closed_sessions;
  return v_count;
end;
$$;

revoke all on function private.close_idle_sessions(timestamptz) from public;
revoke all on function private.close_sessions_at_business_day_rollover(timestamptz) from public;

create function private.notify_balcao_session_tab()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if exists (
      select 1
      from public.table_sessions s
      where s.id = new.session_id
        and s.closed_at is null
    ) then
      perform realtime.send(
        jsonb_build_object('op', lower(tg_op)),
        'table_session_changed',
        'balcao:' || new.restaurant_id::text,
        true
      );
    end if;
  exception when others then
    raise warning 'balcao: nao foi possivel publicar o aviso de ficha (sqlstate %)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function private.notify_balcao_session_tab() from public;

create trigger notify_balcao_session_tab_insert
  after insert on public.session_tabs
  for each row execute function private.notify_balcao_session_tab();

create trigger notify_balcao_session_tab_update
  after update of closed_at, label on public.session_tabs
  for each row
  when (old.closed_at is distinct from new.closed_at or old.label is distinct from new.label)
  execute function private.notify_balcao_session_tab();
