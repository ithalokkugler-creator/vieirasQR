-- VieirasQR, Fase 1 (1 de 3): delegação temporária de cardápio/mesas e presença do dono no balcão.
--
-- O que muda:
--   * public.restaurants ganha 5 colunas (delegação de cardápio, delegação de mesas/QR, e papel do
--     último batimento do painel), sem GRANT UPDATE para authenticated.
--   * audit_restaurants passa a ignorar também panel_last_seen_by_role.
--   * private.can_manage_menu(rid) e private.can_manage_tables_qr(rid) verificam dono OU equipe
--     com delegação ativa e dentro do prazo.
--   * Gatilhos de guarda:
--       - products_staff_columns_guard: funcionário sem gestão de cardápio só muda is_available;
--       - restaurants_staff_columns_guard: funcionário sem gestão de cardápio não muda notice_*;
--         pausa e batimento do painel continuam liberados para a equipe (via funções / colunas permitidas).
--   * RLS de categories, products, tables e storage.objects (bucket bebidas) passa a usar os helpers
--     de delegação.
--   * RPCs de gestão do cardápio (exceto set_product_available) e mesas/QR usam os helpers e devolvem
--     "acesso_nao_liberado" quando não liberado; set_ordering_enabled e set_opening_hours seguem somente_dono.
--   * Nova RPC set_staff_delegation(p_area, p_enabled, p_duration_minutes) (dono).
--   * record_panel_heartbeat(p_as_counter default false): dono sem p_as_counter não sobrescreve o
--     batimento do balcão.
--   * notify_balcao_settings_update inclui as 4 colunas de delegação (e NÃO panel_last_seen_*).

-- ---------------------------------------------------------------------------------------
-- 1. Colunas e constraints em public.restaurants (sem GRANT UPDATE para authenticated)
-- ---------------------------------------------------------------------------------------
alter table public.restaurants
  add column staff_can_manage_menu boolean not null default false,
  add column staff_menu_access_until timestamptz,
  add column staff_can_manage_tables_qr boolean not null default false,
  add column staff_tables_qr_access_until timestamptz,
  add column panel_last_seen_by_role public.user_role;

alter table public.restaurants
  add constraint restaurants_staff_menu_until_needs_flag
    check (staff_menu_access_until is null or staff_can_manage_menu),
  add constraint restaurants_staff_tables_qr_until_needs_flag
    check (staff_tables_qr_access_until is null or staff_can_manage_tables_qr);

-- ---------------------------------------------------------------------------------------
-- 2. Trigger audit_restaurants: ignora também panel_last_seen_by_role
-- ---------------------------------------------------------------------------------------
drop trigger audit_restaurants on public.restaurants;
create trigger audit_restaurants
  after insert or update or delete on public.restaurants
  for each row execute function private.audit_row('updated_at', 'panel_last_seen_at', 'panel_last_seen_by_role');

-- ---------------------------------------------------------------------------------------
-- 3. Helpers de delegação em private
-- ---------------------------------------------------------------------------------------
create function private.can_manage_menu(rid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.restaurants r on r.id = p.restaurant_id
    where p.id = (select auth.uid())
      and p.restaurant_id = rid
      and p.active
      and (
        p.role = 'owner'
        or (
          r.staff_can_manage_menu
          and (r.staff_menu_access_until is null or r.staff_menu_access_until > clock_timestamp())
        )
      )
  );
$$;

create function private.can_manage_tables_qr(rid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.restaurants r on r.id = p.restaurant_id
    where p.id = (select auth.uid())
      and p.restaurant_id = rid
      and p.active
      and (
        p.role = 'owner'
        or (
          r.staff_can_manage_tables_qr
          and (r.staff_tables_qr_access_until is null or r.staff_tables_qr_access_until > clock_timestamp())
        )
      )
  );
$$;

revoke all on function private.can_manage_menu(uuid) from public, anon, authenticated, service_role;
revoke all on function private.can_manage_tables_qr(uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_manage_menu(uuid) to authenticated, service_role;
grant execute on function private.can_manage_tables_qr(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- 4. Triggers de guarda
-- ---------------------------------------------------------------------------------------
create function private.products_staff_columns_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and not private.can_manage_menu(old.restaurant_id) then
    if (to_jsonb(new) - array['is_available', 'updated_at'])
       is distinct from (to_jsonb(old) - array['is_available', 'updated_at']) then
      raise exception 'funcionario sem acesso ao cardapio so pode marcar bebida como esgotada/disponivel'
        using errcode = '42501'; -- insufficient_privilege
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.products_staff_columns_guard() from public;

create trigger staff_columns_guard
  before update on public.products
  for each row execute function private.products_staff_columns_guard();

-- Em restaurants: funcionário com gestão de cardápio altera aviso e pausa; sem ela, só pausa
-- (e o batimento do painel, cuja escrita por SECURITY DEFINER também passa por este gatilho).
create or replace function private.restaurants_staff_columns_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed_keys text[];
begin
  if (select auth.uid()) is not null and not private.is_owner(old.id) then
    if private.can_manage_menu(old.id) then
      allowed_keys := array[
        'notice_text', 'notice_active', 'ordering_paused_until',
        'panel_last_seen_at', 'panel_last_seen_by_role', 'updated_at'
      ];
    else
      allowed_keys := array[
        'ordering_paused_until',
        'panel_last_seen_at', 'panel_last_seen_by_role', 'updated_at'
      ];
    end if;

    if (to_jsonb(new) - allowed_keys) is distinct from (to_jsonb(old) - allowed_keys) then
      raise exception 'apenas o dono ou funcionario com acesso liberado altera este campo do restaurante'
        using errcode = '42501'; -- insufficient_privilege
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.restaurants_staff_columns_guard() from public;

-- ---------------------------------------------------------------------------------------
-- 5. RLS policies atualizadas
-- ---------------------------------------------------------------------------------------
drop policy "equipe cria categorias" on public.categories;
create policy "equipe cria categorias" on public.categories
  for insert to authenticated
  with check ((select private.can_manage_menu(restaurant_id)));

drop policy "equipe edita categorias" on public.categories;
create policy "equipe edita categorias" on public.categories
  for update to authenticated
  using ((select private.can_manage_menu(restaurant_id)))
  with check ((select private.can_manage_menu(restaurant_id)));

drop policy "equipe cria produtos" on public.products;
create policy "equipe cria produtos" on public.products
  for insert to authenticated
  with check ((select private.can_manage_menu(restaurant_id)));

drop policy "dono cria mesas" on public.tables;
create policy "dono cria mesas" on public.tables
  for insert to authenticated
  with check ((select private.can_manage_tables_qr(restaurant_id)));

drop policy "dono edita mesas" on public.tables;
create policy "dono edita mesas" on public.tables
  for update to authenticated
  using ((select private.can_manage_tables_qr(restaurant_id)))
  with check ((select private.can_manage_tables_qr(restaurant_id)));

-- ---------------------------------------------------------------------------------------
-- 6. Storage bucket "bebidas": helpers passam a exigir can_manage_menu
-- ---------------------------------------------------------------------------------------
create or replace function private.can_write_drink_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}-(320|960)\.webp$'
      then private.can_manage_menu(substr(p_name, 1, 36)::uuid)
           and exists (
             select 1
             from public.products p
             where p.id = substr(p_name, 38, 36)::uuid
               and p.restaurant_id = substr(p_name, 1, 36)::uuid
           )
    else false
  end;
$$;

create or replace function private.can_manage_drink_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.can_manage_menu(private.drink_photo_restaurant_id(p_name)), false);
$$;

revoke all on function private.can_write_drink_photo(text) from public;
revoke all on function private.can_manage_drink_photo(text) from public;
grant execute on function private.can_write_drink_photo(text) to authenticated, service_role;
grant execute on function private.can_manage_drink_photo(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- 7. RPCs de gestão atualizadas (set_product_available permanece liberada para toda equipe)
-- ---------------------------------------------------------------------------------------
create or replace function public.create_category(p_name text, p_icon text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_name text := nullif(btrim(p_name, E' \t\r\n'), '');
  v_order integer;
  v_id uuid;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if v_name is null then
    return jsonb_build_object('ok', false, 'code', 'nome_vazio');
  end if;
  if char_length(v_name) > 30 then
    return jsonb_build_object('ok', false, 'code', 'nome_longo');
  end if;
  if p_icon is not null and not private.valid_category_icon(p_icon) then
    return jsonb_build_object('ok', false, 'code', 'icone_invalido');
  end if;

  perform private.lock_gestao(v_rid);

  if exists (
    select 1 from public.categories c
    where c.restaurant_id = v_rid and c.archived_at is null and lower(c.name) = lower(v_name)
  ) then
    return jsonb_build_object('ok', false, 'code', 'nome_repetido');
  end if;

  select coalesce(max(c.sort_order), 0) + 10 into v_order
  from public.categories c
  where c.restaurant_id = v_rid and c.archived_at is null;

  insert into public.categories (restaurant_id, name, icon, sort_order)
  values (v_rid, v_name, coalesce(p_icon, 'other'), v_order)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'name', v_name, 'sort_order', v_order);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'code', 'nome_repetido');
end;
$$;

create or replace function public.update_category(p_id uuid, p_name text, p_icon text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_name text := nullif(btrim(p_name, E' \t\r\n'), '');
  v_cat public.categories%rowtype;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if v_name is null then
    return jsonb_build_object('ok', false, 'code', 'nome_vazio');
  end if;
  if char_length(v_name) > 30 then
    return jsonb_build_object('ok', false, 'code', 'nome_longo');
  end if;
  if p_icon is not null and not private.valid_category_icon(p_icon) then
    return jsonb_build_object('ok', false, 'code', 'icone_invalido');
  end if;

  perform private.lock_gestao(v_rid);

  select c.* into v_cat
  from public.categories c
  where c.id = p_id and c.restaurant_id = v_rid and c.archived_at is null
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if exists (
    select 1 from public.categories c
    where c.restaurant_id = v_rid and c.archived_at is null and c.id <> p_id
      and lower(c.name) = lower(v_name)
  ) then
    return jsonb_build_object('ok', false, 'code', 'nome_repetido');
  end if;

  if v_cat.name = v_name and (p_icon is null or v_cat.icon is not distinct from p_icon) then
    return jsonb_build_object('ok', true, 'changed', false, 'id', p_id, 'name', v_cat.name);
  end if;

  update public.categories c
  set name = v_name, icon = coalesce(p_icon, c.icon)
  where c.id = p_id;

  return jsonb_build_object('ok', true, 'changed', true, 'id', p_id, 'name', v_name);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'code', 'nome_repetido');
end;
$$;

create or replace function public.reorder_categories(p_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_current uuid[];
  v_rows integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_ids is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  perform private.lock_gestao(v_rid);

  select coalesce(array_agg(c.id), '{}') into v_current
  from public.categories c
  where c.restaurant_id = v_rid and c.archived_at is null;

  if cardinality(p_ids) <> cardinality(v_current)
     or (select count(distinct x) from unnest(p_ids) as x) <> cardinality(p_ids)
     or not (p_ids <@ v_current) then
    return jsonb_build_object('ok', false, 'code', 'lista_desatualizada');
  end if;

  update public.categories c
  set sort_order = (u.ord * 10)::integer
  from unnest(p_ids) with ordinality as u(id, ord)
  where c.id = u.id and c.restaurant_id = v_rid and c.sort_order is distinct from (u.ord * 10)::integer;
  get diagnostics v_rows = row_count;

  return jsonb_build_object('ok', true, 'changed', v_rows > 0);
end;
$$;

create or replace function public.archive_category(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_cat public.categories%rowtype;
  v_products integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  perform private.lock_gestao(v_rid);

  select c.* into v_cat
  from public.categories c
  where c.id = p_id and c.restaurant_id = v_rid
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  if v_cat.archived_at is not null then
    return jsonb_build_object('ok', true, 'changed', false, 'id', p_id, 'name', v_cat.name);
  end if;

  select count(*) into v_products
  from public.products p
  where p.category_id = p_id and p.restaurant_id = v_rid and p.archived_at is null;
  if v_products > 0 then
    return jsonb_build_object('ok', false, 'code', 'categoria_com_bebidas', 'products', v_products);
  end if;

  update public.categories c
  set active = false, archived_at = clock_timestamp()
  where c.id = p_id;

  return jsonb_build_object('ok', true, 'changed', true, 'id', p_id, 'name', v_cat.name);
end;
$$;

create or replace function public.create_product(
  p_category_id uuid,
  p_name text,
  p_description text,
  p_price_cents integer,
  p_is_alcoholic boolean default false,
  p_is_featured boolean default false,
  p_is_available boolean default true,
  p_image_credit text default null,
  p_image_source_url text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_name text := nullif(btrim(p_name, E' \t\r\n'), '');
  v_description text := nullif(btrim(p_description, E' \t\r\n'), '');
  v_credit text := nullif(btrim(p_image_credit, E' \t\r\n'), '');
  v_source text := nullif(btrim(p_image_source_url, E' \t\r\n'), '');
  v_order integer;
  v_id uuid;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_category_id is null or p_is_alcoholic is null or p_is_featured is null or p_is_available is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if v_name is null then
    return jsonb_build_object('ok', false, 'code', 'nome_vazio');
  end if;
  if char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'code', 'nome_longo');
  end if;
  if v_description is not null and char_length(v_description) > 80 then
    return jsonb_build_object('ok', false, 'code', 'descricao_longa');
  end if;
  if p_price_cents is null or p_price_cents < 1 or p_price_cents > 500000 then
    return jsonb_build_object('ok', false, 'code', 'preco_invalido');
  end if;
  if v_credit is not null and char_length(v_credit) > 200 then
    return jsonb_build_object('ok', false, 'code', 'credito_longo');
  end if;
  if v_source is not null and (char_length(v_source) > 500 or v_source !~ '^https?://[^[:space:]]+$') then
    return jsonb_build_object('ok', false, 'code', 'origem_invalida');
  end if;

  perform private.lock_gestao(v_rid);

  if not exists (
    select 1 from public.categories c
    where c.id = p_category_id and c.restaurant_id = v_rid and c.archived_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'categoria_invalida');
  end if;
  if exists (
    select 1 from public.products p
    where p.category_id = p_category_id and p.archived_at is null and lower(p.name) = lower(v_name)
  ) then
    return jsonb_build_object('ok', false, 'code', 'nome_repetido');
  end if;

  select coalesce(max(p.sort_order), 0) + 10 into v_order
  from public.products p
  where p.category_id = p_category_id and p.restaurant_id = v_rid and p.archived_at is null;

  insert into public.products (
    restaurant_id, category_id, name, description, price_cents, is_alcoholic, is_featured,
    is_available, image_credit, image_source_url, sort_order)
  values (
    v_rid, p_category_id, v_name, v_description, p_price_cents, p_is_alcoholic, p_is_featured,
    p_is_available, v_credit, v_source, v_order)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'name', v_name, 'sort_order', v_order);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'code', 'nome_repetido');
end;
$$;

create or replace function public.update_product(
  p_id uuid,
  p_category_id uuid,
  p_name text,
  p_description text,
  p_price_cents integer,
  p_is_alcoholic boolean,
  p_is_featured boolean,
  p_is_available boolean,
  p_image_credit text default null,
  p_image_source_url text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_name text := nullif(btrim(p_name, E' \t\r\n'), '');
  v_description text := nullif(btrim(p_description, E' \t\r\n'), '');
  v_credit text := nullif(btrim(p_image_credit, E' \t\r\n'), '');
  v_source text := nullif(btrim(p_image_source_url, E' \t\r\n'), '');
  v_old public.products%rowtype;
  v_order integer;
  v_changed boolean;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_id is null or p_category_id is null
     or p_is_alcoholic is null or p_is_featured is null or p_is_available is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if v_name is null then
    return jsonb_build_object('ok', false, 'code', 'nome_vazio');
  end if;
  if char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'code', 'nome_longo');
  end if;
  if v_description is not null and char_length(v_description) > 80 then
    return jsonb_build_object('ok', false, 'code', 'descricao_longa');
  end if;
  if p_price_cents is null or p_price_cents < 1 or p_price_cents > 500000 then
    return jsonb_build_object('ok', false, 'code', 'preco_invalido');
  end if;
  if v_credit is not null and char_length(v_credit) > 200 then
    return jsonb_build_object('ok', false, 'code', 'credito_longo');
  end if;
  if v_source is not null and (char_length(v_source) > 500 or v_source !~ '^https?://[^[:space:]]+$') then
    return jsonb_build_object('ok', false, 'code', 'origem_invalida');
  end if;

  perform private.lock_gestao(v_rid);

  select p.* into v_old
  from public.products p
  where p.id = p_id and p.restaurant_id = v_rid and p.archived_at is null
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if not exists (
    select 1 from public.categories c
    where c.id = p_category_id and c.restaurant_id = v_rid and c.archived_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'categoria_invalida');
  end if;
  if exists (
    select 1 from public.products p
    where p.category_id = p_category_id and p.archived_at is null and p.id <> p_id
      and lower(p.name) = lower(v_name)
  ) then
    return jsonb_build_object('ok', false, 'code', 'nome_repetido');
  end if;

  v_changed :=
    v_old.category_id <> p_category_id
    or v_old.name <> v_name
    or v_old.description is distinct from v_description
    or v_old.price_cents <> p_price_cents
    or v_old.is_alcoholic <> p_is_alcoholic
    or v_old.is_featured <> p_is_featured
    or v_old.is_available <> p_is_available
    or v_old.image_credit is distinct from v_credit
    or v_old.image_source_url is distinct from v_source;
  if not v_changed then
    return jsonb_build_object('ok', true, 'changed', false, 'id', p_id, 'name', v_old.name);
  end if;

  v_order := v_old.sort_order;
  if v_old.category_id <> p_category_id then
    select coalesce(max(p.sort_order), 0) + 10 into v_order
    from public.products p
    where p.category_id = p_category_id and p.restaurant_id = v_rid and p.archived_at is null;
  end if;

  update public.products p
  set category_id = p_category_id, name = v_name, description = v_description,
      price_cents = p_price_cents, is_alcoholic = p_is_alcoholic, is_featured = p_is_featured,
      is_available = p_is_available, image_credit = v_credit, image_source_url = v_source,
      sort_order = v_order
  where p.id = p_id;

  return jsonb_build_object('ok', true, 'changed', true, 'id', p_id, 'name', v_name);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'code', 'nome_repetido');
end;
$$;

create or replace function public.archive_product(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_prod public.products%rowtype;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select p.* into v_prod
  from public.products p
  where p.id = p_id and p.restaurant_id = v_rid
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  if v_prod.archived_at is not null then
    return jsonb_build_object('ok', true, 'changed', false, 'id', p_id, 'name', v_prod.name);
  end if;

  update public.products p set archived_at = clock_timestamp() where p.id = p_id;
  return jsonb_build_object('ok', true, 'changed', true, 'id', p_id, 'name', v_prod.name);
end;
$$;

create or replace function public.reorder_products(p_category_id uuid, p_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_current uuid[];
  v_rows integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_category_id is null or p_ids is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  perform private.lock_gestao(v_rid);

  if not exists (
    select 1 from public.categories c
    where c.id = p_category_id and c.restaurant_id = v_rid and c.archived_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  select coalesce(array_agg(p.id), '{}') into v_current
  from public.products p
  where p.category_id = p_category_id and p.restaurant_id = v_rid and p.archived_at is null;

  if cardinality(p_ids) <> cardinality(v_current)
     or (select count(distinct x) from unnest(p_ids) as x) <> cardinality(p_ids)
     or not (p_ids <@ v_current) then
    return jsonb_build_object('ok', false, 'code', 'lista_desatualizada');
  end if;

  update public.products p
  set sort_order = (u.ord * 10)::integer
  from unnest(p_ids) with ordinality as u(id, ord)
  where p.id = u.id and p.restaurant_id = v_rid and p.sort_order is distinct from (u.ord * 10)::integer;
  get diagnostics v_rows = row_count;

  return jsonb_build_object('ok', true, 'changed', v_rows > 0);
end;
$$;

create or replace function public.set_product_image(
  p_product_id uuid,
  p_thumb_path text,
  p_full_path text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_prod public.products%rowtype;
  v_prefix text;
  v_found integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_product_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  perform private.lock_gestao(v_rid);

  select p.* into v_prod
  from public.products p
  where p.id = p_product_id and p.restaurant_id = v_rid and p.archived_at is null
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if (p_thumb_path is null) <> (p_full_path is null) then
    return jsonb_build_object('ok', false, 'code', 'arquivo_invalido');
  end if;

  if p_thumb_path is not null then
    v_prefix := v_rid::text || '/' || p_product_id::text || '/';
    if p_thumb_path !~ ('^' || v_prefix || '[0-9a-f]{32}-320\.webp$')
       or p_full_path !~ ('^' || v_prefix || '[0-9a-f]{32}-960\.webp$')
       or substr(p_thumb_path, char_length(v_prefix) + 1, 32) <> substr(p_full_path, char_length(v_prefix) + 1, 32) then
      return jsonb_build_object('ok', false, 'code', 'arquivo_invalido');
    end if;

    select count(*) into v_found
    from storage.objects o
    where o.bucket_id = 'bebidas' and o.name in (p_thumb_path, p_full_path);
    if v_found <> 2 then
      return jsonb_build_object('ok', false, 'code', 'arquivo_ausente');
    end if;
  end if;

  if v_prod.image_thumb_path is not distinct from p_thumb_path
     and v_prod.image_full_path is not distinct from p_full_path then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'id', p_product_id, 'name', v_prod.name,
      'image_thumb_path', p_thumb_path, 'image_full_path', p_full_path,
      'old_thumb_path', null, 'old_full_path', null);
  end if;

  update public.products p
  set image_thumb_path = p_thumb_path, image_full_path = p_full_path
  where p.id = p_product_id;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'id', p_product_id, 'name', v_prod.name,
    'image_thumb_path', p_thumb_path, 'image_full_path', p_full_path,
    'old_thumb_path', v_prod.image_thumb_path, 'old_full_path', v_prod.image_full_path);
end;
$$;

create or replace function public.set_notice(p_text text, p_active boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_text text := nullif(btrim(p_text, E' \t\r\n'), '');
  v_old public.restaurants%rowtype;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_menu(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_active is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if v_text is not null and char_length(v_text) > 80 then
    return jsonb_build_object('ok', false, 'code', 'aviso_longo');
  end if;
  if p_active and v_text is null then
    return jsonb_build_object('ok', false, 'code', 'aviso_vazio');
  end if;

  select r.* into v_old from public.restaurants r where r.id = v_rid for update;

  if v_old.notice_text is not distinct from v_text and v_old.notice_active = p_active then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'notice_text', v_text, 'notice_active', p_active);
  end if;

  update public.restaurants r
  set notice_text = v_text, notice_active = p_active
  where r.id = v_rid;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'notice_text', v_text, 'notice_active', p_active);
end;
$$;

create or replace function public.create_table(
  p_seats integer default 4,
  p_shape public.table_shape default 'square'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_area uuid;
  v_count integer;
  v_number integer;
  v_id uuid;
  v_token text;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_tables_qr(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_seats is null or p_shape is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_seats < 1 or p_seats > 30 then
    return jsonb_build_object('ok', false, 'code', 'lugares_invalidos');
  end if;

  perform private.lock_gestao(v_rid);

  select count(*) into v_count
  from public.tables t
  where t.restaurant_id = v_rid and not t.is_technical;
  if v_count >= 200 then
    return jsonb_build_object('ok', false, 'code', 'limite_de_mesas');
  end if;

  select a.id into v_area
  from public.floor_areas a
  where a.restaurant_id = v_rid
  order by a.sort_order, a.created_at, a.id
  limit 1;
  if v_area is null then
    insert into public.floor_areas (restaurant_id, name) values (v_rid, 'Salão') returning id into v_area;
  end if;

  select min(g.n) into v_number
  from generate_series(1, v_count + 1) as g(n)
  where not exists (
    select 1 from public.tables t where t.restaurant_id = v_rid and t.number = g.n
  );

  insert into public.tables (restaurant_id, area_id, number, shape, seats, x, y, w, h)
  values (v_rid, v_area, v_number, p_shape, p_seats, 20 + (v_count % 10) * 90, 630, 60, 60)
  returning id, qr_token into v_id, v_token;

  return jsonb_build_object(
    'ok', true, 'id', v_id, 'number', v_number, 'seats', p_seats, 'shape', p_shape, 'qr_token', v_token);
end;
$$;

create or replace function public.update_table_seats(p_table_id uuid, p_seats integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_table public.tables%rowtype;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_tables_qr(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_table_id is null or p_seats is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_seats < 1 or p_seats > 30 then
    return jsonb_build_object('ok', false, 'code', 'lugares_invalidos');
  end if;

  select t.* into v_table
  from public.tables t
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_table.seats = p_seats then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'id', p_table_id, 'number', v_table.number, 'seats', p_seats);
  end if;

  update public.tables t set seats = p_seats where t.id = p_table_id;
  return jsonb_build_object(
    'ok', true, 'changed', true, 'id', p_table_id, 'number', v_table.number, 'seats', p_seats);
end;
$$;

create or replace function public.set_table_active(p_table_id uuid, p_active boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_table public.tables%rowtype;
  v_open integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_tables_qr(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_table_id is null or p_active is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select t.* into v_table
  from public.tables t
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_table.active = p_active then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'id', p_table_id, 'number', v_table.number, 'active', p_active);
  end if;

  if not p_active then
    select count(*) into v_open
    from public.orders o
    where o.table_id = p_table_id and o.status in ('pending', 'preparing');
    if v_open > 0 then
      return jsonb_build_object('ok', false, 'code', 'pedidos_abertos', 'open_orders', v_open);
    end if;
  end if;

  update public.tables t set active = p_active where t.id = p_table_id;
  return jsonb_build_object(
    'ok', true, 'changed', true, 'id', p_table_id, 'number', v_table.number, 'active', p_active);
end;
$$;

create or replace function public.regenerate_table_token(p_table_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_number integer;
  v_token text;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.can_manage_tables_qr(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'acesso_nao_liberado');
  end if;
  if p_table_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  update public.tables t
  set qr_token = private.generate_qr_token()
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical
  returning t.number, t.qr_token into v_number, v_token;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  return jsonb_build_object('ok', true, 'id', p_table_id, 'number', v_number, 'qr_token', v_token);
end;
$$;

comment on function public.create_category(text, text) is
  'Cria categoria (nome de 1 a 30, único entre as não arquivadas). Dono ou funcionário com acesso ao cardápio.';
comment on function public.update_category(uuid, text, text) is
  'Renomeia a categoria e/ou troca o ícone. Dono ou funcionário com acesso ao cardápio.';
comment on function public.reorder_categories(uuid[]) is
  'Define a ordem das categorias (lista completa). Dono ou funcionário com acesso ao cardápio.';
comment on function public.archive_category(uuid) is
  'Arquiva categoria sem bebidas. Dono ou funcionário com acesso ao cardápio.';
comment on function public.create_product(uuid, text, text, integer, boolean, boolean, boolean, text, text) is
  'Cria bebida no fim da categoria. Dono ou funcionário com acesso ao cardápio.';
comment on function public.update_product(uuid, uuid, text, text, integer, boolean, boolean, boolean, text, text) is
  'Salva o formulário da bebida. Dono ou funcionário com acesso ao cardápio.';
comment on function public.archive_product(uuid) is
  'Arquiva a bebida (apagar é arquivar). Dono ou funcionário com acesso ao cardápio.';
comment on function public.reorder_products(uuid, uuid[]) is
  'Define a ordem das bebidas de uma categoria (lista completa). Dono ou funcionário com acesso ao cardápio.';
comment on function public.set_product_image(uuid, text, text) is
  'Grava os caminhos da foto depois do envio ao Storage e devolve os antigos. Dono ou funcionário com acesso ao cardápio.';
comment on function public.set_notice(text, boolean) is
  'Aviso do topo do cardápio (até 80 caracteres) e interruptor. Dono ou funcionário com acesso ao cardápio.';
comment on function public.create_table(integer, public.table_shape) is
  'Cria mesa com o próximo número livre. Dono ou funcionário com acesso a mesas e QR.';
comment on function public.update_table_seats(uuid, integer) is
  'Muda os lugares da mesa. Dono ou funcionário com acesso a mesas e QR.';
comment on function public.set_table_active(uuid, boolean) is
  'Ativa ou desativa a mesa (não desativa com pedido aberto). Dono ou funcionário com acesso a mesas e QR.';
comment on function public.regenerate_table_token(uuid) is
  'Gera novo token de QR e invalida o antigo. Dono ou funcionário com acesso a mesas e QR.';

-- ---------------------------------------------------------------------------------------
-- 8. Nova RPC set_staff_delegation (dono libera ou revoga gestão de menu / tables_qr)
-- ---------------------------------------------------------------------------------------
create function public.set_staff_delegation(
  p_area text,
  p_enabled boolean,
  p_duration_minutes integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_until timestamptz;
  v_old record;
  v_changed boolean;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_area is null or p_enabled is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_area not in ('menu', 'tables_qr') then
    return jsonb_build_object('ok', false, 'code', 'area_invalida');
  end if;

  if p_enabled then
    if p_duration_minutes is not null and p_duration_minutes not in (60, 240) then
      return jsonb_build_object('ok', false, 'code', 'duracao_invalida');
    end if;
    v_until := case
      when p_duration_minutes is null then null
      else clock_timestamp() + make_interval(mins => p_duration_minutes)
    end;
  else
    v_until := null;
  end if;

  select r.staff_can_manage_menu,
         r.staff_menu_access_until,
         r.staff_can_manage_tables_qr,
         r.staff_tables_qr_access_until
  into v_old
  from public.restaurants r
  where r.id = v_rid
  for update;

  if p_area = 'menu' then
    v_changed := (v_old.staff_can_manage_menu is distinct from p_enabled)
              or (v_old.staff_menu_access_until is distinct from v_until);
    if v_changed then
      update public.restaurants r
      set staff_can_manage_menu = p_enabled,
          staff_menu_access_until = v_until
      where r.id = v_rid;
    end if;
  else
    v_changed := (v_old.staff_can_manage_tables_qr is distinct from p_enabled)
              or (v_old.staff_tables_qr_access_until is distinct from v_until);
    if v_changed then
      update public.restaurants r
      set staff_can_manage_tables_qr = p_enabled,
          staff_tables_qr_access_until = v_until
      where r.id = v_rid;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'changed', v_changed,
    'area', p_area,
    'enabled', p_enabled,
    'access_until', v_until
  );
end;
$$;

revoke all on function public.set_staff_delegation(text, boolean, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.set_staff_delegation(text, boolean, integer) to authenticated;

comment on function public.set_staff_delegation(text, boolean, integer) is
  'Libera ou revoga acesso temporário (ou contínuo) da equipe para cardápio ("menu") ou mesas/QR ("tables_qr"). Só o dono.';

-- ---------------------------------------------------------------------------------------
-- 9. Atualizar record_panel_heartbeat (drop assinatura antiga + nova assinatura com p_as_counter)
-- ---------------------------------------------------------------------------------------
drop function public.record_panel_heartbeat();

create function public.record_panel_heartbeat(p_as_counter boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_rid uuid;
  v_role public.user_role;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;

  select p.restaurant_id, p.role
  into v_rid, v_role
  from public.profiles p
  where p.id = v_uid and p.active;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;

  if v_role = 'owner' and not coalesce(p_as_counter, false) then
    return jsonb_build_object(
      'ok', true,
      'recorded', false,
      'reason', 'owner_not_counter',
      'server_time', v_now
    );
  end if;

  update public.restaurants r
  set panel_last_seen_at = v_now,
      panel_last_seen_by_role = v_role
  where r.id = v_rid;

  return jsonb_build_object(
    'ok', true,
    'recorded', true,
    'server_time', v_now
  );
end;
$$;

revoke all on function public.record_panel_heartbeat(boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.record_panel_heartbeat(boolean) to authenticated;

comment on function public.record_panel_heartbeat(boolean) is
  'Batimento do painel: grava panel_last_seen_at e panel_last_seen_by_role. Dono sem p_as_counter não grava.';

-- ---------------------------------------------------------------------------------------
-- 10. Trigger notify_balcao_settings_update: inclui delegação e ignora presença/batimento
-- ---------------------------------------------------------------------------------------
drop trigger notify_balcao_settings_update on public.restaurants;
create trigger notify_balcao_settings_update
  after update of ordering_enabled, ordering_paused_until, simple_mode, warn_after_s, late_after_s,
                  require_live_panel, opening_hours, timezone, business_day_cutoff,
                  staff_can_manage_menu, staff_menu_access_until,
                  staff_can_manage_tables_qr, staff_tables_qr_access_until
  on public.restaurants
  for each row
  when (
    old.ordering_enabled is distinct from new.ordering_enabled
    or old.ordering_paused_until is distinct from new.ordering_paused_until
    or old.simple_mode is distinct from new.simple_mode
    or old.warn_after_s is distinct from new.warn_after_s
    or old.late_after_s is distinct from new.late_after_s
    or old.require_live_panel is distinct from new.require_live_panel
    or old.opening_hours is distinct from new.opening_hours
    or old.timezone is distinct from new.timezone
    or old.business_day_cutoff is distinct from new.business_day_cutoff
    or old.staff_can_manage_menu is distinct from new.staff_can_manage_menu
    or old.staff_menu_access_until is distinct from new.staff_menu_access_until
    or old.staff_can_manage_tables_qr is distinct from new.staff_can_manage_tables_qr
    or old.staff_tables_qr_access_until is distinct from new.staff_tables_qr_access_until
  )
  execute function private.notify_balcao_settings();
