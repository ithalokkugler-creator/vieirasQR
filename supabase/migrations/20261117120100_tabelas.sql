-- VieirasQR, etapa 1, checkpoint 2 (2 de 4): tabelas, domínios fechados, integridade e índices.
-- Modelo da seção 12.1 da preparação.
--
-- Decisões:
--   * Domínios fechados (papel, estado do pedido, origem, tipo de chamado, forma da mesa, tipo de
--     elemento da planta) são ENUMs do Postgres. Motivo: o `supabase gen types` os transforma em
--     uniões de strings no TypeScript, e o banco recusa qualquer valor fora da lista. O custo
--     (remover valor de enum é difícil) é aceitável: estados mudam raramente, e acrescentar
--     valor é simples (ALTER TYPE ... ADD VALUE).
--   * Dinheiro sempre em centavos inteiros, com CHECK >= 0.
--   * Integridade entre restaurantes por FKs compostas (id, restaurant_id): uma bebida não
--     aponta para categoria de outro restaurante, uma mesa não aponta para área de outro, etc.
--   * Todas as tabelas, exceto restaurants, têm restaurant_id. Os ids são uuid gerados pelo banco
--     (profiles.id é a exceção: é o id do usuário do Auth).
--   * Permissões e RLS ficam na migração seguinte; nenhuma tabela é usada antes disso.

-- ---------------------------------------------------------------------------------------
-- Domínios fechados
-- ---------------------------------------------------------------------------------------
create type public.user_role as enum ('owner', 'staff');
create type public.order_status as enum ('pending', 'preparing', 'delivered', 'cancelled');
create type public.order_source as enum ('qr', 'staff', 'test');
create type public.service_call_kind as enum ('waiter', 'bill');
create type public.service_call_status as enum ('open', 'done');
create type public.table_shape as enum ('round', 'square', 'rect');
create type public.floor_element_kind as enum
  ('counter', 'entrance', 'restroom', 'kitchen', 'wall', 'label');

-- ---------------------------------------------------------------------------------------
-- restaurants: uma linha hoje; todas as outras tabelas apontam para ela
-- ---------------------------------------------------------------------------------------
create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  logo_path text,
  accent_color text check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  timezone text not null default 'America/Sao_Paulo'
    check (timezone(timezone, now()) is not null),
  business_day_cutoff time not null default '05:00',
  ordering_enabled boolean not null default true,
  ordering_paused_until timestamptz,
  opening_hours jsonb check (opening_hours is null or jsonb_typeof(opening_hours) = 'object'),
  notice_text text check (notice_text is null or length(notice_text) <= 280),
  notice_active boolean not null default false,
  service_fee_percent numeric(5, 2) not null default 0
    check (service_fee_percent >= 0 and service_fee_percent <= 100),
  simple_mode boolean not null default false,
  warn_after_s integer not null default 180 check (warn_after_s > 0),
  late_after_s integer not null default 360 check (late_after_s > 0),
  panel_last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint restaurants_late_after_gt_warn check (late_after_s > warn_after_s)
);

-- Dia de operação de um instante, no fuso e com a virada do restaurante (12.4).
-- Security invoker de propósito: quem não enxerga o restaurante (RLS) recebe null.
create function public.business_day(ts timestamptz, restaurant_id uuid)
returns date
language sql
stable
set search_path = ''
as $$
  select private.business_day_of(ts, r.timezone, r.business_day_cutoff)
  from public.restaurants r
  where r.id = business_day.restaurant_id;
$$;

-- ---------------------------------------------------------------------------------------
-- profiles: um por usuário do Auth
-- ---------------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  full_name text not null check (length(btrim(full_name)) > 0),
  role public.user_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id)
);
create index profiles_restaurant_id_idx on public.profiles (restaurant_id);

-- ---------------------------------------------------------------------------------------
-- cardápio
-- ---------------------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  name text not null check (length(btrim(name)) > 0),
  icon text,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id)
);
create unique index categories_restaurant_name_key on public.categories (restaurant_id, lower(name));

create table public.products (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  category_id uuid not null,
  name text not null check (length(btrim(name)) > 0),
  description text,
  price_cents integer not null check (price_cents >= 0),
  image_thumb_path text,
  image_full_path text,
  image_credit text,
  image_source_url text,
  is_available boolean not null default true,
  is_alcoholic boolean not null default false,
  is_featured boolean not null default false,
  sort_order integer not null default 0,
  archived_at timestamptz, -- apagar é arquivar
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id),
  foreign key (category_id, restaurant_id)
    references public.categories (id, restaurant_id) on delete restrict
);
create index products_restaurant_category_idx on public.products (restaurant_id, category_id, sort_order);

-- ---------------------------------------------------------------------------------------
-- planta do salão
-- ---------------------------------------------------------------------------------------
create table public.floor_areas (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  name text not null check (length(btrim(name)) > 0),
  width integer not null default 1000 check (width > 0),
  height integer not null default 700 check (height > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id)
);

create table public.floor_elements (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  area_id uuid not null,
  kind public.floor_element_kind not null,
  label text,
  x integer not null check (x >= 0),
  y integer not null check (y >= 0),
  w integer not null check (w > 0),
  h integer not null check (h > 0),
  rotation integer not null default 0 check (rotation >= 0 and rotation < 360),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id),
  foreign key (area_id, restaurant_id)
    references public.floor_areas (id, restaurant_id) on delete cascade
);
create index floor_elements_area_idx on public.floor_elements (area_id);

create table public.tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  area_id uuid not null,
  number integer not null check (number > 0),
  qr_token text not null unique default private.generate_qr_token()
    check (qr_token ~ '^[A-HJ-NP-Za-km-np-z2-9]{12}$'),
  shape public.table_shape not null default 'square',
  seats integer not null default 4 check (seats > 0),
  x integer not null check (x >= 0),
  y integer not null check (y >= 0),
  w integer not null check (w > 0),
  h integer not null check (h > 0),
  rotation integer not null default 0 check (rotation >= 0 and rotation < 360),
  active boolean not null default true,
  ordering_blocked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, number),
  unique (id, restaurant_id),
  foreign key (area_id, restaurant_id)
    references public.floor_areas (id, restaurant_id) on delete restrict
);
create index tables_area_idx on public.tables (area_id);

-- ---------------------------------------------------------------------------------------
-- comanda (sessão da mesa)
-- ---------------------------------------------------------------------------------------
create table public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  table_id uuid not null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint table_sessions_closed_after_opened check (closed_at is null or closed_at >= opened_at),
  constraint table_sessions_closed_by_needs_closed_at check (closed_by is null or closed_at is not null),
  unique (id, restaurant_id),
  unique (id, table_id, restaurant_id),
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  foreign key (closed_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict
);
-- Uma só comanda aberta por mesa.
create unique index table_sessions_one_open_per_table
  on public.table_sessions (table_id) where closed_at is null;
create index table_sessions_restaurant_opened_idx on public.table_sessions (restaurant_id, opened_at);

-- ---------------------------------------------------------------------------------------
-- pedidos
-- ---------------------------------------------------------------------------------------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  public_id uuid not null unique default gen_random_uuid(), -- vai no endereço do acompanhamento
  daily_number integer not null check (daily_number > 0),
  table_id uuid not null,
  session_id uuid not null,
  status public.order_status not null default 'pending',
  source public.order_source not null default 'qr',
  client_id uuid, -- aparelho do cliente; vazio nos pedidos lançados pelo balcão
  idempotency_key uuid not null unique,
  note text check (note is null or length(note) <= 140),
  total_cents integer not null check (total_cents >= 0),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  accepted_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  handled_by uuid,
  updated_at timestamptz not null default now(),
  constraint orders_delivered_at_matches_status check ((status = 'delivered') = (delivered_at is not null)),
  constraint orders_cancelled_at_matches_status check ((status = 'cancelled') = (cancelled_at is not null)),
  constraint orders_cancel_reason_only_if_cancelled check (cancel_reason is null or status = 'cancelled'),
  unique (id, restaurant_id),
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  -- a comanda precisa ser da mesma mesa e do mesmo restaurante
  foreign key (session_id, table_id, restaurant_id)
    references public.table_sessions (id, table_id, restaurant_id) on delete restrict,
  foreign key (handled_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict
);
create index orders_restaurant_status_idx on public.orders (restaurant_id, status);
create index orders_restaurant_created_idx on public.orders (restaurant_id, created_at);
create index orders_table_created_idx on public.orders (table_id, created_at);
create index orders_session_idx on public.orders (session_id);
create index orders_client_idx on public.orders (client_id, status) where client_id is not null;

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  order_id uuid not null,
  product_id uuid not null,
  product_name text not null check (length(btrim(product_name)) > 0), -- cópia do momento do pedido
  unit_price_cents integer not null check (unit_price_cents >= 0), -- cópia do momento do pedido
  quantity integer not null check (quantity between 1 and 20),
  note text check (note is null or length(note) <= 140),
  created_at timestamptz not null default now(),
  unique (id, restaurant_id),
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete cascade,
  foreign key (product_id, restaurant_id)
    references public.products (id, restaurant_id) on delete restrict
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_product_idx on public.order_items (product_id);

create table public.service_calls (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  table_id uuid not null,
  session_id uuid, -- a mesa pode chamar antes de existir comanda
  kind public.service_call_kind not null,
  status public.service_call_status not null default 'open',
  client_id uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  updated_at timestamptz not null default now(),
  constraint service_calls_resolved_at_matches_status check ((status = 'done') = (resolved_at is not null)),
  constraint service_calls_resolved_by_needs_resolved_at check (resolved_by is null or resolved_at is not null),
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  foreign key (session_id, table_id, restaurant_id)
    references public.table_sessions (id, table_id, restaurant_id) on delete restrict,
  foreign key (resolved_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict
);
create index service_calls_open_idx on public.service_calls (restaurant_id, created_at) where status = 'open';
create index service_calls_table_idx on public.service_calls (table_id);

-- ---------------------------------------------------------------------------------------
-- auditoria (só anexa; gravada por gatilho, veja a migração de auditoria)
-- user_id não tem FK de propósito: o histórico sobrevive à exclusão do usuário.
-- ---------------------------------------------------------------------------------------
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  user_id uuid,
  action text not null check (action in ('insert', 'update', 'delete')),
  entity text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_restaurant_created_idx on public.audit_log (restaurant_id, created_at desc);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);

-- ---------------------------------------------------------------------------------------
-- Gatilhos: updated_at nas tabelas editáveis e restaurant_id imutável
-- ---------------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'restaurants', 'profiles', 'categories', 'products', 'floor_areas', 'floor_elements',
    'tables', 'table_sessions', 'orders', 'service_calls'
  ] loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function private.set_updated_at()', t);
  end loop;

  foreach t in array array[
    'profiles', 'categories', 'products', 'floor_areas', 'floor_elements', 'tables',
    'table_sessions', 'orders', 'order_items', 'service_calls', 'audit_log'
  ] loop
    execute format(
      'create trigger forbid_restaurant_id_change before update of restaurant_id on public.%I
         for each row execute function private.forbid_restaurant_id_change()', t);
  end loop;
end;
$$;
