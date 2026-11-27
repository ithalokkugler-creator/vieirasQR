-- VieirasQR, etapa 3, checkpoint 1 (2 de 6): núcleo de criação de pedido, compartilhado.
--
-- Até aqui, place_order_at fazia tudo. Agora o miolo (conferir bebidas e observação, calcular o
-- total, abrir a comanda, dar o número do dia e gravar) vive em private.create_order_core, que
-- três portas usam:
--   * place_order_at          (cliente pelo QR, source 'qr')    : valida token, horário, pausa,
--                                                                 painel e os limites por aparelho/mesa;
--   * public.staff_place_order (balcão, source 'staff')          : sem esses limites;
--   * public.create_test_order (treino do balcão, source 'test') : sem esses limites.
-- place_order_at mantém EXATAMENTE a ordem de validação e os códigos de antes (os testes da etapa 2
-- continuam valendo); só delega o final ao núcleo.
--
-- O núcleo exige que o chamador já tenha tomado a trava por restaurante
--   pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || restaurante, 0))
-- (ela serializa números do dia, abertura de comanda e limites).
--
-- NÚMERO DO DIA DOS PEDIDOS DE TESTE: ficam numa série própria (9001, 9002...) no mesmo dia de
-- operação, para não abrir buracos na numeração dos pedidos reais (o índice único
-- restaurante+dia+número vale para todos).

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
  p_mark_seen boolean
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

    -- Só "product_id" e "quantity" contam. Qualquer outro campo (um preço, por exemplo) é ignorado:
    -- preço nunca vem de fora.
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

    -- Bebida repetida: recusada (não somamos em silêncio, para não passar de 20 sem aviso).
    if v_product_text::uuid = any (v_product_ids) then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'itens_repetidos');
    end if;

    v_product_ids := v_product_ids || v_product_text::uuid;
    v_quantities := v_quantities || v_quantity::integer;
  end loop;

  -- Observação: sem espaços nas pontas; vazia vira nula; até 140 caracteres.
  v_note := nullif(btrim(p_note, E' \t\r\n'), '');
  if v_note is not null and char_length(v_note) > c_max_note_length then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'observacao_longa');
  end if;

  -- As bebidas. Primeiro trava as linhas (FOR SHARE, em ordem de id para não haver impasse): quem
  -- muda preço ou marca "esgotado" nesse instante espera o fim do pedido, e o total fica igual à
  -- soma dos itens gravados.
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

  -- Bebida fora do ar: esgotada (is_available = false) ou removida do cardápio (arquivada ou numa
  -- categoria desativada).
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

  -- Total calculado com os preços do banco
  select sum(p.price_cents::bigint * u.quantity)
  into v_total
  from unnest(v_product_ids, v_quantities) as u(id, quantity)
  join public.products p on p.id = u.id and p.restaurant_id = p_restaurant_id;

  if v_total > 2147483647 then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'total_alto');
  end if;

  -- Comanda aberta da mesa (ou abre uma). FOR SHARE impede que um "Fechar mesa" simultâneo feche a
  -- comanda entre aqui e a gravação do pedido.
  select s.id
  into v_session_id
  from public.table_sessions s
  where s.table_id = p_table_id and s.closed_at is null
  for share;

  if not found then
    insert into public.table_sessions (restaurant_id, table_id, opened_at)
    values (p_restaurant_id, p_table_id, p_now)
    returning id into v_session_id;
  end if;

  -- Número do dia
  v_business_day := private.business_day_of(
    p_now,
    (select r.timezone from public.restaurants r where r.id = p_restaurant_id),
    (select r.business_day_cutoff from public.restaurants r where r.id = p_restaurant_id)
  );

  if p_source = 'test' then
    -- série própria dos pedidos de teste (9001, 9002...), fora do contador dos pedidos reais
    select coalesce(max(o.daily_number), c_test_number_base) + 1
    into v_daily_number
    from public.orders o
    where o.restaurant_id = p_restaurant_id
      and o.business_day = v_business_day
      and o.source = 'test';
  else
    -- Defesa: se alguém gravou pedido por fora do contador, o contador parte do maior número real.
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
    restaurant_id, daily_number, business_day, table_id, session_id, status, source,
    client_id, idempotency_key, note, total_cents, created_at, seen_at, handled_by
  )
  values (
    p_restaurant_id, v_daily_number, v_business_day, p_table_id, v_session_id, 'pending', p_source,
    p_client_id, p_idempotency_key, v_note, v_total::integer, p_now,
    case when p_mark_seen then p_now end, p_handled_by
  )
  returning id into v_order_id;

  -- Nome e preço copiados do banco, do momento do pedido
  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
  select p_restaurant_id, v_order_id, p.id, p.name, p.price_cents, u.quantity
  from unnest(v_product_ids, v_quantities) as u(id, quantity)
  join public.products p on p.id = u.id and p.restaurant_id = p_restaurant_id;

  return private.order_result(v_order_id, false);
end;
$$;

revoke all on function private.create_order_core(
  timestamptz, uuid, uuid, public.order_source, uuid, uuid, jsonb, text, uuid, boolean) from public;

-- ---------------------------------------------------------------------------------------
-- place_order_at: igual ao da etapa 2 até os limites; depois delega ao núcleo.
-- (CREATE OR REPLACE: mesma assinatura, mesmos GRANTs, nenhum.)
-- ---------------------------------------------------------------------------------------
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
  c_max_orders_per_table constant integer := 6; -- por janela de 10 min

  v_replay jsonb;
  v_table_id uuid;
  v_restaurant_id uuid;
  v_table_active boolean;
  v_table_blocked boolean;
  v_now timestamptz;
  v_state jsonb;
  v_count integer;
begin
  -- 0. Parâmetros obrigatórios
  if p_token is null or p_client_id is null or p_idempotency_key is null then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'parametros_ausentes');
  end if;

  -- 1. Chave de idempotência já usada: devolve o mesmo pedido e encerra.
  v_replay := private.order_replay(p_client_id, p_idempotency_key);
  if v_replay is not null then
    return v_replay;
  end if;

  -- 2. Mesa pelo token. Formato errado nem chega ao banco.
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

  -- Trava por restaurante (advisory, até o fim da transação).
  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_restaurant_id::text, 0));

  v_now := coalesce(p_now, clock_timestamp());

  -- Quem esperou na trava pode estar repetindo um envio que o primeiro já gravou.
  v_replay := private.order_replay(p_client_id, p_idempotency_key);
  if v_replay is not null then
    return v_replay;
  end if;

  -- Relê a mesa já sob a trava (pode ter sido bloqueada ou desativada enquanto esperava).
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

  -- 3. O restaurante aceita pedidos agora?
  v_state := private.ordering_state(v_restaurant_id, v_now);
  if not (v_state ->> 'accepting')::boolean then
    return jsonb_build_object('ok', false, 'code', 'pedidos_fechados') || (v_state - 'accepting');
  end if;

  -- 4. Limites contra abuso (seção 11.6)
  select count(*) into v_count
  from public.orders o
  where o.restaurant_id = v_restaurant_id
    and o.client_id = p_client_id
    and o.status = 'pending';
  if v_count >= c_max_pending_per_client then
    return jsonb_build_object('ok', false, 'code', 'muitos_pedidos', 'reason', 'aparelho');
  end if;

  -- Conta todo pedido do QR da mesa na janela (inclusive os cancelados: o trote conta).
  -- Pedidos do balcão (source 'staff') e de teste não gastam a cota do cliente.
  select count(*) into v_count
  from public.orders o
  where o.table_id = v_table_id
    and o.source = 'qr'
    and o.created_at > v_now - interval '10 minutes';
  if v_count >= c_max_orders_per_table then
    return jsonb_build_object('ok', false, 'code', 'muitos_pedidos', 'reason', 'mesa');
  end if;

  -- 5 a 9. Bebidas, observação, comanda, número do dia e gravação
  return private.create_order_core(
    v_now, v_restaurant_id, v_table_id, 'qr', p_client_id, p_idempotency_key, p_items, p_note,
    null, false);
end;
$$;

revoke all on function private.place_order_at(timestamptz, text, uuid, uuid, jsonb, text) from public;
