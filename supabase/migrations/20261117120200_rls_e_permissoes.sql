-- VieirasQR, etapa 1, checkpoint 2 (3 de 4): RLS, GRANTs e REVOKEs explícitos.
-- Regras da seção 12.3 da preparação.
--
-- Camadas (todas valem ao mesmo tempo):
--   1. GRANT/REVOKE por papel do banco (anon, authenticated, service_role), sem depender de
--      privilégios padrão do Supabase;
--   2. RLS ligado em todas as tabelas, com policies por papel do restaurante (staff/owner);
--   3. gatilhos de guarda para o que RLS e privilégio de coluna não conseguem expressar.
--
-- "Funcionário" (is_staff) significa membro ATIVO do restaurante, com papel staff OU owner: o dono
-- pode tudo que o funcionário pode. "Dono" (is_owner) é membro ativo com papel owner.
--
-- O papel service_role (servidor do site, chave secret) ignora RLS (BYPASSRLS), mas continua
-- precisando de GRANT: abaixo ele recebe tudo de forma explícita.
-- O papel anon (visitante, celular do cliente) não recebe nada: o cardápio vem do servidor do site.

-- ---------------------------------------------------------------------------------------
-- Funções de apoio das policies
-- SECURITY DEFINER lê profiles sem passar pela RLS de profiles (senão haveria recursão).
-- Ficam em private, fora da API. Policies chamam como (select private.is_staff(...)), para o
-- Postgres avaliar uma vez por consulta e não uma vez por linha.
-- ---------------------------------------------------------------------------------------
create function private.is_staff(rid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.restaurant_id = rid
      and p.active
  );
$$;

create function private.is_owner(rid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.restaurant_id = rid
      and p.active
      and p.role = 'owner'
  );
$$;

revoke all on function private.is_staff(uuid) from public;
revoke all on function private.is_owner(uuid) from public;
grant execute on function private.is_staff(uuid) to authenticated, service_role;
grant execute on function private.is_owner(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- Gatilhos de guarda
-- ---------------------------------------------------------------------------------------

-- Funcionário só altera, em restaurants, os campos de aviso e pausa.
-- Motivo da escolha (em vez de privilégio de coluna): dono e funcionário usam o mesmo papel do
-- banco (authenticated), e GRANT de coluna é por papel do banco, então não separaria os dois.
-- Uma função dedicada também serviria, mas o gatilho mantém o UPDATE direto funcionando e
-- recusa com erro claro, em vez de ignorar o campo em silêncio.
-- auth.uid() nulo = chamada interna (migração, seed, service_role): não é limitada.
create function private.restaurants_staff_columns_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed_keys constant text[] :=
    array['notice_text', 'notice_active', 'ordering_paused_until', 'updated_at'];
begin
  if (select auth.uid()) is not null and not private.is_owner(old.id) then
    if (to_jsonb(new) - allowed_keys) is distinct from (to_jsonb(old) - allowed_keys) then
      raise exception 'apenas o dono altera as configuracoes do restaurante (funcionario: aviso e pausa)'
        using errcode = '42501'; -- insufficient_privilege
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.restaurants_staff_columns_guard() from public;

create trigger staff_columns_guard
  before update on public.restaurants
  for each row execute function private.restaurants_staff_columns_guard();

-- Ninguém altera o próprio papel (nem o próprio "ativo"): evita o dono se rebaixar ou se
-- desativar sem querer e deixar o restaurante sem dono. Funcionário nem chega aqui (RLS).
create function private.profiles_self_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) = old.id
     and (new.role is distinct from old.role or new.active is distinct from old.active) then
    raise exception 'ninguem altera o proprio papel ou o proprio status'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.profiles_self_guard() from public;

create trigger self_guard
  before update on public.profiles
  for each row execute function private.profiles_self_guard();

-- ---------------------------------------------------------------------------------------
-- RLS ligado em TODAS as tabelas
-- (não usamos FORCE: o dono da tabela, que roda migrações e seed, continua passando direto)
-- ---------------------------------------------------------------------------------------
alter table public.restaurants enable row level security;
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.floor_areas enable row level security;
alter table public.floor_elements enable row level security;
alter table public.tables enable row level security;
alter table public.table_sessions enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.service_calls enable row level security;
alter table public.audit_log enable row level security;

-- ---------------------------------------------------------------------------------------
-- Policies. Todas "to authenticated": anon não tem policy nenhuma.
-- ---------------------------------------------------------------------------------------

-- restaurants: a equipe lê o próprio; o gatilho acima limita o que o funcionário altera.
-- Inserir e apagar restaurante: só service_role.
create policy "equipe le o proprio restaurante" on public.restaurants
  for select to authenticated
  using ((select private.is_staff(id)));
create policy "equipe atualiza o proprio restaurante" on public.restaurants
  for update to authenticated
  using ((select private.is_staff(id)))
  with check ((select private.is_staff(id)));

-- profiles: a equipe lê; só o dono edita. Criar e remover contas passa pelo servidor (service_role),
-- porque envolve o Auth (convite).
create policy "equipe le perfis do restaurante" on public.profiles
  for select to authenticated
  using ((select private.is_staff(restaurant_id)));
create policy "dono edita perfis do restaurante" on public.profiles
  for update to authenticated
  using ((select private.is_owner(restaurant_id)))
  with check ((select private.is_owner(restaurant_id)));

-- categories e products: a equipe lê, cria e edita. Apagar categoria: só o dono.
-- Produto não se apaga pela API: arquiva-se (archived_at).
create policy "equipe le categorias" on public.categories
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "equipe cria categorias" on public.categories
  for insert to authenticated with check ((select private.is_staff(restaurant_id)));
create policy "equipe edita categorias" on public.categories
  for update to authenticated
  using ((select private.is_staff(restaurant_id)))
  with check ((select private.is_staff(restaurant_id)));
create policy "dono apaga categorias" on public.categories
  for delete to authenticated using ((select private.is_owner(restaurant_id)));

create policy "equipe le produtos" on public.products
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "equipe cria produtos" on public.products
  for insert to authenticated with check ((select private.is_staff(restaurant_id)));
create policy "equipe edita produtos" on public.products
  for update to authenticated
  using ((select private.is_staff(restaurant_id)))
  with check ((select private.is_staff(restaurant_id)));

-- planta e mesas: a equipe lê; só o dono cria, edita e apaga.
create policy "equipe le areas" on public.floor_areas
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "dono cria areas" on public.floor_areas
  for insert to authenticated with check ((select private.is_owner(restaurant_id)));
create policy "dono edita areas" on public.floor_areas
  for update to authenticated
  using ((select private.is_owner(restaurant_id)))
  with check ((select private.is_owner(restaurant_id)));
create policy "dono apaga areas" on public.floor_areas
  for delete to authenticated using ((select private.is_owner(restaurant_id)));

create policy "equipe le elementos da planta" on public.floor_elements
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "dono cria elementos da planta" on public.floor_elements
  for insert to authenticated with check ((select private.is_owner(restaurant_id)));
create policy "dono edita elementos da planta" on public.floor_elements
  for update to authenticated
  using ((select private.is_owner(restaurant_id)))
  with check ((select private.is_owner(restaurant_id)));
create policy "dono apaga elementos da planta" on public.floor_elements
  for delete to authenticated using ((select private.is_owner(restaurant_id)));

create policy "equipe le mesas" on public.tables
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "dono cria mesas" on public.tables
  for insert to authenticated with check ((select private.is_owner(restaurant_id)));
create policy "dono edita mesas" on public.tables
  for update to authenticated
  using ((select private.is_owner(restaurant_id)))
  with check ((select private.is_owner(restaurant_id)));
create policy "dono apaga mesas" on public.tables
  for delete to authenticated using ((select private.is_owner(restaurant_id)));

-- comandas, pedidos, itens e chamados: só leitura para a equipe nesta etapa.
-- As escritas virão por funções (place_order, advance_order etc.) nas etapas seguintes.
create policy "equipe le comandas" on public.table_sessions
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "equipe le pedidos" on public.orders
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "equipe le itens dos pedidos" on public.order_items
  for select to authenticated using ((select private.is_staff(restaurant_id)));
create policy "equipe le chamados" on public.service_calls
  for select to authenticated using ((select private.is_staff(restaurant_id)));

-- auditoria: só o dono lê. Ninguém escreve pela API (só os gatilhos, que são SECURITY DEFINER).
create policy "dono le a auditoria" on public.audit_log
  for select to authenticated using ((select private.is_owner(restaurant_id)));

-- ---------------------------------------------------------------------------------------
-- GRANTs e REVOKEs explícitos
-- ---------------------------------------------------------------------------------------

-- Ponto de partida: ninguém tem nada. Depois, só o que está listado.
-- Os ALTER DEFAULT PRIVILEGES evitam que tabelas e funções criadas depois por migrações já
-- nasçam abertas para a API (o padrão do Supabase libera tudo). PUBLIC continua com EXECUTE
-- por padrão em funções novas: toda função nova precisa de REVOKE ... FROM PUBLIC explícito
-- (o teste de banco confere isso).
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all functions in schema public from public, anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;

-- service_role: servidor do site. Tudo, de forma explícita.
grant select, insert, update, delete on
  public.restaurants, public.profiles, public.categories, public.products,
  public.floor_areas, public.floor_elements, public.tables, public.table_sessions,
  public.orders, public.order_items, public.service_calls, public.audit_log
to service_role;

-- authenticated: o que a RLS acima então filtra por papel e por restaurante.
grant select on
  public.restaurants, public.profiles, public.categories, public.products,
  public.floor_areas, public.floor_elements, public.tables, public.table_sessions,
  public.orders, public.order_items, public.service_calls, public.audit_log
to authenticated;

grant update (
  name, slug, logo_path, accent_color, timezone, business_day_cutoff, ordering_enabled,
  ordering_paused_until, opening_hours, notice_text, notice_active, service_fee_percent,
  simple_mode, warn_after_s, late_after_s, panel_last_seen_at
) on public.restaurants to authenticated;

grant update (full_name, role, active) on public.profiles to authenticated;

grant insert (restaurant_id, name, icon, sort_order, active) on public.categories to authenticated;
grant update (name, icon, sort_order, active) on public.categories to authenticated;
grant delete on public.categories to authenticated;

grant insert (
  restaurant_id, category_id, name, description, price_cents, image_thumb_path, image_full_path,
  image_credit, image_source_url, is_available, is_alcoholic, is_featured, sort_order, archived_at
) on public.products to authenticated;
grant update (
  category_id, name, description, price_cents, image_thumb_path, image_full_path, image_credit,
  image_source_url, is_available, is_alcoholic, is_featured, sort_order, archived_at
) on public.products to authenticated;

grant insert (restaurant_id, name, width, height, sort_order) on public.floor_areas to authenticated;
grant update (name, width, height, sort_order) on public.floor_areas to authenticated;
grant delete on public.floor_areas to authenticated;

grant insert (restaurant_id, area_id, kind, label, x, y, w, h, rotation)
  on public.floor_elements to authenticated;
grant update (area_id, kind, label, x, y, w, h, rotation) on public.floor_elements to authenticated;
grant delete on public.floor_elements to authenticated;

-- qr_token fica de fora: nasce do valor padrão e só muda por função própria ("Gerar novo").
grant insert (restaurant_id, area_id, number, shape, seats, x, y, w, h, rotation, active, ordering_blocked)
  on public.tables to authenticated;
grant update (area_id, number, shape, seats, x, y, w, h, rotation, active, ordering_blocked)
  on public.tables to authenticated;
grant delete on public.tables to authenticated;

-- anon: nada. (O REVOKE acima já tirou tudo; as policies também não incluem anon.)

-- Funções de public que a API pode chamar
grant execute on function public.business_day(timestamptz, uuid) to authenticated, service_role;
