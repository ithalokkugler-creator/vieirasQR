-- VieirasQR, etapa 4, checkpoint 1 (3 de 4): funções de gestão do cardápio (seção 7, G1 e G2) e do aviso.
--
-- Quem chama: a gestão, pelo servidor do site, COM A SESSÃO DO FUNCIONÁRIO (papel authenticated).
-- NÃO são executáveis por anon nem por service_role: as mudanças ficam na auditoria com o usuário
-- (auth.uid()) e a chave secret não tem usuário. Todo funcionário ATIVO edita cardápio e aviso;
-- a conferência é feita DENTRO de cada função (private.staff_restaurant_id).
--
-- CONTRATO DE RETORNO (o mesmo das etapas anteriores): jsonb.
--   Sucesso:  {"ok": true, ...}   Recusa de negócio: {"ok": false, "code": "...", ...}
--   Erro de programação ou de integridade continua sendo exceção do Postgres (HTTP 500).
--   Códigos comuns: sem_permissao (não é funcionário ativo), nao_encontrado (linha inexistente, de
--   outro restaurante ou arquivada: não se revela que existe), parametros_ausentes.
--   Sucesso de edição traz "changed": false quando nada mudou (dois painéis fazendo o mesmo).
--
-- Escritas serializadas por restaurante com um lock consultivo (private.lock_gestao): duas pessoas
-- criando bebida ao mesmo tempo recebem ordens diferentes e a verificação de nome repetido não corre.
--
-- Cache do cardápio do cliente: a invalidação (updateTag) é do servidor do site, depois da chamada.
-- Auditoria: já feita pelos gatilhos de products e categories (veja a migração de esquema).

create function private.lock_gestao(p_restaurant_id uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('vieirasqr:gestao:' || p_restaurant_id::text, 0));
$$;

revoke all on function private.lock_gestao(uuid) from public;

-- Ícones de categoria que a tela sabe desenhar (src/components/ui/icons.tsx) mais "other".
create function private.valid_category_icon(p_icon text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_icon = any (array[
    'beer', 'tap', 'cocktail', 'shot', 'wine', 'soda', 'juice', 'water', 'coffee', 'energy', 'other'
  ]);
$$;

revoke all on function private.valid_category_icon(text) from public;

-- ---------------------------------------------------------------------------------------
-- create_category(p_name, p_icon)
--   Nome de 1 a 30 caracteres, único entre as categorias não arquivadas (sem diferenciar
--   maiúsculas). Vai para o fim da lista.
--   Sucesso: {"ok": true, "id", "name", "sort_order"}
--   Recusa:  nome_vazio | nome_longo | icone_invalido | nome_repetido
-- ---------------------------------------------------------------------------------------
create function public.create_category(p_name text, p_icon text default null)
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

-- ---------------------------------------------------------------------------------------
-- update_category(p_id, p_name, p_icon): renomear (e trocar o ícone; nulo mantém o atual).
--   Sucesso: {"ok": true, "changed", "id", "name"}
--   Recusa:  nao_encontrado | nome_vazio | nome_longo | icone_invalido | nome_repetido
-- ---------------------------------------------------------------------------------------
create function public.update_category(p_id uuid, p_name text, p_icon text default null)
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

-- ---------------------------------------------------------------------------------------
-- reorder_categories(p_ids): a nova ordem, com TODAS as categorias não arquivadas, na ordem desejada.
--   Se a lista não for exatamente o conjunto atual (alguém criou, arquivou ou a tela está velha):
--   lista_desatualizada, e nada muda.
--   Sucesso: {"ok": true, "changed"}   Recusa: lista_desatualizada
-- ---------------------------------------------------------------------------------------
create function public.reorder_categories(p_ids uuid[])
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

-- ---------------------------------------------------------------------------------------
-- archive_category(p_id): "apagar" a categoria. Só se não tiver bebida (não arquivada) dentro:
--   o funcionário precisa mover ou apagar as bebidas antes. A categoria fica inativa e some do
--   cardápio e da gestão; o nome fica livre.
--   Sucesso: {"ok": true, "changed", "id", "name"}   (changed false: já estava arquivada)
--   Recusa:  nao_encontrado | categoria_com_bebidas {"products"}
-- ---------------------------------------------------------------------------------------
create function public.archive_category(p_id uuid)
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

-- ---------------------------------------------------------------------------------------
-- create_product(...): nova bebida no fim da categoria (a foto entra depois, por set_product_image).
--   Nome 1 a 40 (único na categoria, sem diferenciar maiúsculas), descrição até 80, preço de 1
--   centavo a R$ 5.000,00, crédito da foto até 200 e origem da foto um endereço http(s) de até 500.
--   Sucesso: {"ok": true, "id", "name", "sort_order"}
--   Recusa:  parametros_ausentes | nome_vazio | nome_longo | descricao_longa | preco_invalido |
--            categoria_invalida | credito_longo | origem_invalida | nome_repetido
-- ---------------------------------------------------------------------------------------
create function public.create_product(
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

-- ---------------------------------------------------------------------------------------
-- update_product(...): salva o formulário inteiro da bebida (G2). Não mexe nos arquivos da foto
--   (set_product_image). Trocar de categoria leva a bebida para o fim da nova. Última gravação vence.
--   Sucesso: {"ok": true, "changed", "id", "name"}
--   Recusa:  as de create_product, mais nao_encontrado (inexistente, de outro restaurante ou arquivada)
-- ---------------------------------------------------------------------------------------
create function public.update_product(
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

-- ---------------------------------------------------------------------------------------
-- archive_product(p_id): "apagar" a bebida. Ela some do cardápio e da gestão; pedidos e
--   estatísticas antigos continuam intactos (o pedido guarda nome e preço do momento e a linha
--   continua no banco). Os arquivos da foto ficam (a bebida não volta pela tela, mas nada se perde).
--   Sucesso: {"ok": true, "changed", "id", "name"}   (changed false: já estava arquivada)
--   Recusa:  nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.archive_product(p_id uuid)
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

-- ---------------------------------------------------------------------------------------
-- reorder_products(p_category_id, p_ids): a nova ordem das bebidas de UMA categoria, com todas as
--   bebidas não arquivadas dela. Lista que não bate com o conjunto atual: lista_desatualizada.
--   Sucesso: {"ok": true, "changed"}   Recusa: nao_encontrado (categoria) | lista_desatualizada
-- ---------------------------------------------------------------------------------------
create function public.reorder_products(p_category_id uuid, p_ids uuid[])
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

-- ---------------------------------------------------------------------------------------
-- set_product_available(p_id, p_available): o interruptor "Disponível / Esgotado" (age na hora).
--   Sucesso: {"ok": true, "changed", "id", "name", "is_available"}   Recusa: nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.set_product_available(p_id uuid, p_available boolean)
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
  if p_id is null or p_available is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select p.* into v_prod
  from public.products p
  where p.id = p_id and p.restaurant_id = v_rid and p.archived_at is null
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_prod.is_available = p_available then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'id', p_id, 'name', v_prod.name, 'is_available', p_available);
  end if;

  update public.products p set is_available = p_available where p.id = p_id;
  return jsonb_build_object(
    'ok', true, 'changed', true, 'id', p_id, 'name', v_prod.name, 'is_available', p_available);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- set_product_image(p_product_id, p_thumb_path, p_full_path): grava a foto DEPOIS do envio ao Storage.
--   Os dois caminhos juntos, no formato <restaurant_id>/<product_id>/<32 hex>-320.webp e -960.webp
--   (mesmo nome-base), com os dois arquivos já existindo no balde "bebidas". Os dois nulos tiram a foto.
--   Devolve os caminhos ANTIGOS para o servidor apagar os arquivos velhos (apagar é "no que der":
--   se falhar, sobra um arquivo solto, nunca uma foto quebrada).
--   Sucesso: {"ok": true, "changed", "id", "name", "image_thumb_path", "image_full_path",
--             "old_thumb_path", "old_full_path"}   (old_* nulos se não havia foto ou nada mudou)
--   Recusa:  nao_encontrado | arquivo_invalido | arquivo_ausente
-- ---------------------------------------------------------------------------------------
create function public.set_product_image(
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

-- ---------------------------------------------------------------------------------------
-- set_notice(p_text, p_active): aviso do topo do cardápio (G5): texto de até 80 caracteres e um
--   interruptor. Ligar exige texto. Com o interruptor desligado o texto fica guardado.
--   Sucesso: {"ok": true, "changed", "notice_text", "notice_active"}
--   Recusa:  aviso_longo | aviso_vazio | parametros_ausentes
-- ---------------------------------------------------------------------------------------
create function public.set_notice(p_text text, p_active boolean)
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

-- ---------------------------------------------------------------------------------------
-- GRANTs: só authenticated (a conferência de funcionário ativo é feita dentro de cada função).
-- ---------------------------------------------------------------------------------------
revoke all on function public.create_category(text, text) from public, anon, authenticated, service_role;
revoke all on function public.update_category(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.reorder_categories(uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.archive_category(uuid) from public, anon, authenticated, service_role;
revoke all on function public.create_product(uuid, text, text, integer, boolean, boolean, boolean, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.update_product(uuid, uuid, text, text, integer, boolean, boolean, boolean, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.archive_product(uuid) from public, anon, authenticated, service_role;
revoke all on function public.reorder_products(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.set_product_available(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.set_product_image(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.set_notice(text, boolean) from public, anon, authenticated, service_role;

grant execute on function public.create_category(text, text) to authenticated;
grant execute on function public.update_category(uuid, text, text) to authenticated;
grant execute on function public.reorder_categories(uuid[]) to authenticated;
grant execute on function public.archive_category(uuid) to authenticated;
grant execute on function public.create_product(uuid, text, text, integer, boolean, boolean, boolean, text, text)
  to authenticated;
grant execute on function public.update_product(uuid, uuid, text, text, integer, boolean, boolean, boolean, text, text)
  to authenticated;
grant execute on function public.archive_product(uuid) to authenticated;
grant execute on function public.reorder_products(uuid, uuid[]) to authenticated;
grant execute on function public.set_product_available(uuid, boolean) to authenticated;
grant execute on function public.set_product_image(uuid, text, text) to authenticated;
grant execute on function public.set_notice(text, boolean) to authenticated;

comment on function public.create_category(text, text) is
  'Cria categoria (nome de 1 a 30, único entre as não arquivadas). Só funcionário ativo.';
comment on function public.update_category(uuid, text, text) is
  'Renomeia a categoria e/ou troca o ícone. Só funcionário ativo.';
comment on function public.reorder_categories(uuid[]) is
  'Define a ordem das categorias (lista completa). Só funcionário ativo.';
comment on function public.archive_category(uuid) is
  'Arquiva categoria sem bebidas. Só funcionário ativo.';
comment on function public.create_product(uuid, text, text, integer, boolean, boolean, boolean, text, text) is
  'Cria bebida no fim da categoria. Só funcionário ativo.';
comment on function public.update_product(uuid, uuid, text, text, integer, boolean, boolean, boolean, text, text) is
  'Salva o formulário da bebida. Só funcionário ativo.';
comment on function public.archive_product(uuid) is
  'Arquiva a bebida (apagar é arquivar). Só funcionário ativo.';
comment on function public.reorder_products(uuid, uuid[]) is
  'Define a ordem das bebidas de uma categoria (lista completa). Só funcionário ativo.';
comment on function public.set_product_available(uuid, boolean) is
  'Disponível / Esgotado. Só funcionário ativo.';
comment on function public.set_product_image(uuid, text, text) is
  'Grava os caminhos da foto depois do envio ao Storage e devolve os antigos. Só funcionário ativo.';
comment on function public.set_notice(text, boolean) is
  'Aviso do topo do cardápio (até 80 caracteres) e interruptor. Só funcionário ativo.';
