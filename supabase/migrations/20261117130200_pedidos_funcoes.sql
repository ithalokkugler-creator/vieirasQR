-- VieirasQR, etapa 2, checkpoint 1 (3 de 4): funções do pedido do cliente (seção 12.2).
--
-- Quem chama: SÓ o servidor do site, com a chave secret (papel service_role). anon e
-- authenticated não executam nenhuma delas. Todas são SECURITY DEFINER com search_path vazio.
--
-- CONTRATO DE RETORNO (vale para todas as funções desta migração e da próxima)
--   Devolvem jsonb. Sucesso:  {"ok": true, ...campos da função}
--                    Recusa:  {"ok": false, "code": "...", "reason": "...", ...detalhes}
--   Recusa = situação esperada do negócio (mesa inválida, restaurante fechado, bebida esgotada,
--   limite atingido...). O servidor traduz "code" e "reason" em status HTTP e em texto para o
--   cliente. Por que jsonb e não RAISE EXCEPTION:
--     * o servidor não precisa interpretar mensagem de erro do Postgres (frágil e em texto);
--     * a recusa carrega dados (a lista das bebidas esgotadas, quando o restaurante abre);
--     * não se confunde com falha de verdade. Erro de programação ou de integridade (violação de
--       constraint, falta de permissão, banco fora do ar) continua sendo EXCEÇÃO e vira HTTP 500.
--   Toda recusa acontece ANTES de qualquer gravação, então devolver normalmente (e não lançar)
--   não deixa nada pela metade.
--
-- Códigos de place_order:
--   mesa_invalida     reason: nao_encontrada | inativa | bloqueada
--   pedidos_fechados  reason: desligado | pausado | fora_do_horario | painel_offline
--                     (+ paused_until em "pausado", + next_open_at em "fora_do_horario")
--   muitos_pedidos    reason: aparelho (3 pendentes por client_id) | mesa (6 em 10 min)
--   esgotado          items: [{product_id, name, reason: esgotado | removida}]
--   pedido_invalido   reason: parametros_ausentes | chave_reutilizada | itens_formato |
--                     lista_vazia | muitas_bebidas | bebida_invalida | itens_repetidos |
--                     quantidade_invalida | observacao_longa | bebida_inexistente | total_alto

-- ---------------------------------------------------------------------------------------
-- Núcleo de place_order. Recebe o relógio (p_now) para os testes poderem simular horário, dia de
-- operação e janela de 10 min; em produção p_now vem nulo e vale clock_timestamp().
-- Fica em private e SEM nenhum GRANT: ninguém da API chega aqui, só public.place_order.
-- ---------------------------------------------------------------------------------------
create function private.place_order_at(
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
  c_max_distinct_products constant integer := 15;
  c_max_quantity constant integer := 20;
  c_max_note_length constant integer := 140;
  c_uuid_pattern constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

  v_replay jsonb;
  v_table_id uuid;
  v_restaurant_id uuid;
  v_table_number integer;
  v_table_active boolean;
  v_table_blocked boolean;
  v_now timestamptz;
  v_state jsonb;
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

  -- Trava por restaurante (advisory, até o fim da transação). Serializa os pedidos do mesmo
  -- restaurante, e com isso os limites, a abertura da comanda e o número do dia ficam sem
  -- condição de corrida. Pedidos são centenas por dia e a transação dura milissegundos, então a
  -- fila é invisível. Todo o resto lê DEPOIS da trava, então enxerga o que o pedido anterior gravou.
  perform pg_advisory_xact_lock(hashtextextended('vieirasqr.place_order:' || v_restaurant_id::text, 0));

  v_now := coalesce(p_now, clock_timestamp());

  -- Quem esperou na trava pode estar repetindo um envio que o primeiro já gravou.
  v_replay := private.order_replay(p_client_id, p_idempotency_key);
  if v_replay is not null then
    return v_replay;
  end if;

  -- Relê a mesa já sob a trava (pode ter sido bloqueada ou desativada enquanto esperava).
  select t.id, t.number, t.active, t.ordering_blocked
  into v_table_id, v_table_number, v_table_active, v_table_blocked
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
  -- Pedidos lançados pelo balcão (source 'staff') não gastam a cota do cliente.
  select count(*) into v_count
  from public.orders o
  where o.table_id = v_table_id
    and o.source = 'qr'
    and o.created_at > v_now - interval '10 minutes';
  if v_count >= c_max_orders_per_table then
    return jsonb_build_object('ok', false, 'code', 'muitos_pedidos', 'reason', 'mesa');
  end if;

  -- 5. Conferência do que veio no pedido (sem tocar no banco ainda)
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
    -- preço nunca vem do celular.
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

    -- Bebida repetida na lista: recusada (não somamos em silêncio). O cardápio agrupa por bebida,
    -- então repetição indica erro do chamador, e somar poderia passar do limite de 20 sem aviso.
    if v_product_text::uuid = any (v_product_ids) then
      return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'itens_repetidos');
    end if;

    v_product_ids := v_product_ids || v_product_text::uuid;
    v_quantities := v_quantities || v_quantity::integer;
  end loop;

  -- 6. Observação: sem espaços nas pontas; vazia vira nula; até 140 caracteres.
  v_note := nullif(btrim(p_note, E' \t\r\n'), '');
  if v_note is not null and char_length(v_note) > c_max_note_length then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'observacao_longa');
  end if;

  -- 5 (cont.). As bebidas. Primeiro trava as linhas (FOR SHARE, em ordem de id para não haver
  -- impasse): um funcionário que muda preço ou marca "esgotado" nesse instante espera o fim do
  -- pedido, e o total fica igual à soma dos itens gravados.
  perform 1
  from public.products p
  where p.id = any (v_product_ids) and p.restaurant_id = v_restaurant_id
  order by p.id
  for share;

  select count(*) into v_count
  from public.products p
  where p.id = any (v_product_ids) and p.restaurant_id = v_restaurant_id;
  if v_count <> cardinality(v_product_ids) then
    -- id que não existe ou é de outro restaurante: o cardápio do cliente nunca manda isso.
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'bebida_inexistente');
  end if;

  -- Bebida fora do ar: esgotada (is_available = false) ou removida do cardápio (arquivada ou
  -- numa categoria desativada). O cliente vê as duas como "acabou de esgotar".
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'product_id', p.id,
             'name', p.name,
             'reason', case when p.archived_at is not null or not c.active then 'removida' else 'esgotado' end)
           order by u.ord), '[]'::jsonb)
  into v_unavailable
  from unnest(v_product_ids) with ordinality as u(id, ord)
  join public.products p on p.id = u.id and p.restaurant_id = v_restaurant_id
  join public.categories c on c.id = p.category_id and c.restaurant_id = p.restaurant_id
  where p.archived_at is not null or not p.is_available or not c.active;

  if jsonb_array_length(v_unavailable) > 0 then
    return jsonb_build_object('ok', false, 'code', 'esgotado', 'items', v_unavailable);
  end if;

  -- Total calculado com os preços do banco
  select sum(p.price_cents::bigint * u.quantity)
  into v_total
  from unnest(v_product_ids, v_quantities) as u(id, quantity)
  join public.products p on p.id = u.id and p.restaurant_id = v_restaurant_id;

  if v_total > 2147483647 then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'total_alto');
  end if;

  -- 7. Comanda aberta da mesa (ou abre uma). FOR SHARE impede que um "Fechar mesa" simultâneo
  -- feche a comanda entre aqui e a gravação do pedido.
  select s.id
  into v_session_id
  from public.table_sessions s
  where s.table_id = v_table_id and s.closed_at is null
  for share;

  if not found then
    insert into public.table_sessions (restaurant_id, table_id, opened_at)
    values (v_restaurant_id, v_table_id, v_now)
    returning id into v_session_id;
  end if;

  -- 8. Número do dia (contador atômico, veja a migração de esquema) e gravação
  v_business_day := private.business_day_of(
    v_now,
    (select r.timezone from public.restaurants r where r.id = v_restaurant_id),
    (select r.business_day_cutoff from public.restaurants r where r.id = v_restaurant_id)
  );

  -- Defesa: se alguém gravou pedido por fora do contador, o contador parte do maior número que existe.
  select coalesce(max(o.daily_number), 0)
  into v_max_number
  from public.orders o
  where o.restaurant_id = v_restaurant_id and o.business_day = v_business_day;

  insert into private.order_counters as oc (restaurant_id, business_day, last_number)
  values (v_restaurant_id, v_business_day, v_max_number + 1)
  on conflict (restaurant_id, business_day)
  do update set last_number = greatest(oc.last_number, v_max_number) + 1
  returning oc.last_number into v_daily_number;

  insert into public.orders (
    restaurant_id, daily_number, business_day, table_id, session_id, status, source,
    client_id, idempotency_key, note, total_cents, created_at
  )
  values (
    v_restaurant_id, v_daily_number, v_business_day, v_table_id, v_session_id, 'pending', 'qr',
    p_client_id, p_idempotency_key, v_note, v_total::integer, v_now
  )
  returning id into v_order_id;

  -- Nome e preço copiados do banco, do momento do pedido
  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
  select v_restaurant_id, v_order_id, p.id, p.name, p.price_cents, u.quantity
  from unnest(v_product_ids, v_quantities) as u(id, quantity)
  join public.products p on p.id = u.id and p.restaurant_id = v_restaurant_id;

  -- 9. Resultado
  return private.order_result(v_order_id, false);
end;
$$;

revoke all on function private.place_order_at(timestamptz, text, uuid, uuid, jsonb, text) from public;

-- ---------------------------------------------------------------------------------------
-- place_order: a porta de entrada para o servidor do site
--
--   p_items  jsonb: lista de {"product_id": "<uuid>", "quantity": 1..20}, de 1 a 15 bebidas,
--            sem bebida repetida.
--   Sucesso: {"ok": true, "public_id", "daily_number", "total_cents", "table_number",
--             "created_at", "replayed"}  (replayed = true quando é repetição do mesmo envio;
--             os demais campos são idênticos ao primeiro retorno)
-- ---------------------------------------------------------------------------------------
create function public.place_order(
  p_token text,
  p_client_id uuid,
  p_idempotency_key uuid,
  p_items jsonb,
  p_note text default null
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.place_order_at(null, p_token, p_client_id, p_idempotency_key, p_items, p_note);
$$;

revoke all on function public.place_order(text, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.place_order(text, uuid, uuid, jsonb, text) to service_role;

comment on function public.place_order(text, uuid, uuid, jsonb, text) is
  'Cria o pedido do cliente (seção 12.2). Só service_role. Devolve jsonb {ok, ...} ou {ok:false, code, reason}.';

-- ---------------------------------------------------------------------------------------
-- get_order_status: tudo que a tela de acompanhamento (C4) precisa, e nada além.
-- Quem tem o public_id (que vai no endereço) pode ler. NÃO devolve client_id, idempotency_key,
-- ids internos, observação nem quem atendeu.
--   Sucesso: {"ok": true, "public_id", "status", "daily_number", "table_number", "total_cents",
--             "created_at", "accepted_at", "delivered_at", "cancelled_at", "cancel_reason",
--             "cancelled_by", "items": [{"name", "quantity"}], "server_time"}
--   Recusa:  {"ok": false, "code": "nao_encontrado"}
-- "server_time" deixa a tela medir a espera pelo relógio do servidor (o do celular pode estar errado).
-- ---------------------------------------------------------------------------------------
create function public.get_order_status(p_public_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'ok', true,
    'public_id', o.public_id,
    'status', o.status,
    'daily_number', o.daily_number,
    'table_number', t.number,
    'total_cents', o.total_cents,
    'created_at', o.created_at,
    'accepted_at', o.accepted_at,
    'delivered_at', o.delivered_at,
    'cancelled_at', o.cancelled_at,
    'cancel_reason', o.cancel_reason,
    'cancelled_by', o.cancelled_by,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('name', i.product_name, 'quantity', i.quantity)
                       order by i.product_name)
      from public.order_items i
      where i.order_id = o.id and i.restaurant_id = o.restaurant_id
    ), '[]'::jsonb),
    'server_time', clock_timestamp()
  )
  into v_result
  from public.orders o
  join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
  where o.public_id = p_public_id;

  if v_result is null then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  return v_result;
end;
$$;

revoke all on function public.get_order_status(uuid) from public, anon, authenticated;
grant execute on function public.get_order_status(uuid) to service_role;

-- ---------------------------------------------------------------------------------------
-- cancel_order_by_client: o cliente desiste enquanto o pedido ainda está pendente.
--   Só cancela se o client_id bater E o pedido ainda estiver 'pending'. Idempotente: repetir o
--   pedido de cancelamento de um pedido já cancelado pelo próprio cliente também dá certo.
--   Sucesso: {"ok": true, "status": "cancelled", "cancelled_by": "client", "replayed": bool}
--   Recusa:  {"ok": false, "code": "nao_encontrado"}   (id inexistente OU client_id diferente:
--                                                        não revela se o pedido existe)
--            {"ok": false, "code": "nao_cancelavel", "status": "...", "cancelled_by": ...}
--                                                       (o balcão já começou, entregou ou cancelou)
-- Um UPDATE condicional faz tudo numa só instrução: se o balcão aceitar o pedido ao mesmo tempo,
-- um dos dois ganha e o outro vê 0 linhas.
-- ---------------------------------------------------------------------------------------
create function public.cancel_order_by_client(p_public_id uuid, p_client_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_status public.order_status;
  v_cancelled_by public.order_cancelled_by;
begin
  if p_public_id is null or p_client_id is null then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  update public.orders o
  set status = 'cancelled', cancelled_at = now(), cancelled_by = 'client'
  where o.public_id = p_public_id and o.client_id = p_client_id and o.status = 'pending'
  returning o.id into v_id;

  if found then
    return jsonb_build_object(
      'ok', true, 'status', 'cancelled', 'cancelled_by', 'client', 'replayed', false);
  end if;

  select o.status, o.cancelled_by
  into v_status, v_cancelled_by
  from public.orders o
  where o.public_id = p_public_id and o.client_id = p_client_id;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_status = 'cancelled' and v_cancelled_by = 'client' then
    return jsonb_build_object(
      'ok', true, 'status', 'cancelled', 'cancelled_by', 'client', 'replayed', true);
  end if;

  return jsonb_build_object(
    'ok', false, 'code', 'nao_cancelavel', 'status', v_status, 'cancelled_by', v_cancelled_by);
end;
$$;

revoke all on function public.cancel_order_by_client(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_order_by_client(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------------------
-- create_service_call: "Chamar atendente" (tipos waiter e bill)
--   * Mesa precisa existir e estar ativa. Mesa com pedidos bloqueados (ordering_blocked) PODE
--     chamar: o bloqueio é contra pedidos falsos, e quem está na mesa ainda precisa de ajuda. O
--     abuso fica contido porque só existe um chamado aberto por mesa e tipo.
--   * Já existe chamado aberto do mesmo tipo para a mesa (de qualquer aparelho)? Devolve o
--     existente em vez de criar outro (índice único parcial garante, mesmo com chamadas
--     simultâneas).
--   * Liga o chamado à comanda aberta, se houver. NÃO abre comanda só por causa de um chamado:
--     comanda é "a conta da mesa", nasce no primeiro pedido, e uma comanda sem pedido só daria
--     trabalho ao balcão para fechar.
--   Sucesso: {"ok": true, "kind", "table_number", "created_at", "already_open": bool}
--   Recusa:  {"ok": false, "code": "mesa_invalida", "reason": "nao_encontrada" | "inativa"}
-- ---------------------------------------------------------------------------------------
create function public.create_service_call(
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
  v_call_id uuid;
  v_created_at timestamptz;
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

  -- Até 3 voltas: o chamado aberto pode ser resolvido pelo balcão entre o INSERT e o SELECT.
  for v_attempt in 1 .. 3 loop
    insert into public.service_calls (restaurant_id, table_id, session_id, kind, client_id)
    values (v_restaurant_id, v_table_id, v_session_id, p_kind, p_client_id)
    on conflict (table_id, kind) where status = 'open' do nothing
    returning id, created_at into v_call_id, v_created_at;

    if v_call_id is not null then
      return jsonb_build_object(
        'ok', true, 'kind', p_kind, 'table_number', v_table_number,
        'created_at', v_created_at, 'already_open', false);
    end if;

    select c.created_at
    into v_created_at
    from public.service_calls c
    where c.table_id = v_table_id and c.kind = p_kind and c.status = 'open';

    if found then
      return jsonb_build_object(
        'ok', true, 'kind', p_kind, 'table_number', v_table_number,
        'created_at', v_created_at, 'already_open', true);
    end if;
  end loop;

  raise exception 'nao foi possivel registrar o chamado (mesa %, tipo %)', v_table_number, p_kind
    using errcode = '55000'; -- object_not_in_prerequisite_state
end;
$$;

revoke all on function public.create_service_call(text, uuid, public.service_call_kind)
  from public, anon, authenticated;
grant execute on function public.create_service_call(text, uuid, public.service_call_kind)
  to service_role;
