-- VieirasQR, etapa 3, checkpoint 1 (3 de 6): funções da equipe do balcão (seção 12.2 e S0 a S3).
--
-- Quem chama: o painel, pelo servidor do site, COM A SESSÃO DO FUNCIONÁRIO (papel authenticated).
-- NÃO são executáveis por anon nem por service_role. Motivo: todas gravam "quem fez"
-- (handled_by, resolved_by, closed_by) a partir de auth.uid(), e a chave secret não tem usuário.
-- Os testes de banco agem como o funcionário, igual ao painel.
--
-- Todas são SECURITY DEFINER com search_path vazio e conferem DENTRO delas que quem chamou é
-- funcionário ATIVO do restaurante do pedido, da mesa ou do chamado (private.staff_restaurant_id,
-- a mesma regra de private.is_staff). Linha de outro restaurante é tratada como inexistente
-- ("nao_encontrado"): não se revela que ela existe.
--
-- CONTRATO DE RETORNO (o mesmo das funções do cliente): jsonb.
--   Sucesso:  {"ok": true, ...}   Recusa de negócio: {"ok": false, "code": "...", ...}
--   Erro de programação ou de integridade continua sendo exceção do Postgres (HTTP 500).
--   Códigos comuns: sem_permissao (não é funcionário ativo), nao_encontrado, parametros_ausentes.
--
-- IDEMPOTÊNCIA / DOIS PAINÉIS: toda mudança de estado trava a linha (FOR UPDATE) e confere o
-- estado atual. Quem chega depois enxerga o estado já mudado e NÃO repete o efeito: devolve
-- {"ok": true, "changed": false, "status": <estado atual>}.
--
-- Todas as mudanças em orders e service_calls são publicadas no canal do balcão pelos gatilhos
-- da migração de tempo real.

-- ---------------------------------------------------------------------------------------
-- advance_order(p_public_id, p_expected_status)
--   pending -> preparing (accepted_at; seen_at se ainda nulo) e preparing -> delivered
--   (delivered_at). Com restaurants.simple_mode ligado, pending -> delivered direto (accepted_at
--   e delivered_at no mesmo instante).
--
--   p_expected_status (ACRÉSCIMO à assinatura da preparação): o estado que a tela mostrava quando
--   o funcionário clicou. Sem ele, dois cliques no mesmo "Começar preparo" levariam o pedido de
--   pending a preparing e, no segundo clique, de preparing a delivered (entrega falsa). Com ele, o
--   segundo clique vê que o estado já não é o esperado e não faz nada. Nulo = avança de qualquer
--   estado aberto (uso por testes e scripts).
--
--   Sucesso:  {"ok": true, "changed": true,  "public_id", "from_status", "status", "seen_at",
--              "accepted_at", "delivered_at"}
--             {"ok": true, "changed": false, "public_id", "status"}   (o estado já era outro)
--   Recusa:   nao_encontrado | estado_invalido {"status"}  (entregue ou cancelado não avançam)
-- ---------------------------------------------------------------------------------------
create function public.advance_order(
  p_public_id uuid,
  p_expected_status public.order_status default null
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
  v_now timestamptz := clock_timestamp();
  v_order public.orders%rowtype;
  v_simple boolean;
  v_from public.order_status;
  v_to public.order_status;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_public_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select o.*
  into v_order
  from public.orders o
  where o.public_id = p_public_id and o.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if p_expected_status is not null and v_order.status <> p_expected_status then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'public_id', p_public_id, 'status', v_order.status);
  end if;

  if v_order.status not in ('pending', 'preparing') then
    return jsonb_build_object(
      'ok', false, 'code', 'estado_invalido', 'status', v_order.status);
  end if;

  v_from := v_order.status;
  if v_order.status = 'pending' then
    select r.simple_mode into v_simple from public.restaurants r where r.id = v_rid;
    v_to := case when v_simple then 'delivered' else 'preparing' end;
  else
    v_to := 'delivered';
  end if;

  update public.orders o
  set status = v_to,
      seen_at = coalesce(o.seen_at, v_now),
      accepted_at = case when v_to in ('preparing', 'delivered') then coalesce(o.accepted_at, v_now) else o.accepted_at end,
      delivered_at = case when v_to = 'delivered' then v_now else o.delivered_at end,
      handled_by = v_uid
  where o.id = v_order.id
  returning o.* into v_order;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'public_id', p_public_id,
    'from_status', v_from,
    'status', v_order.status, 'seen_at', v_order.seen_at,
    'accepted_at', v_order.accepted_at, 'delivered_at', v_order.delivered_at);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- mark_order_seen(p_public_id): alguém abriu o pedido; o som de "pedido novo" para de repetir.
--   Só grava seen_at se ainda for nulo (o primeiro que viu vale). Não muda estado nem handled_by.
--   Sucesso: {"ok": true, "changed": bool, "public_id", "seen_at"}   Recusa: nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.mark_order_seen(p_public_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_seen timestamptz;
  v_changed boolean := false;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_public_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  update public.orders o
  set seen_at = clock_timestamp()
  where o.public_id = p_public_id and o.restaurant_id = v_rid and o.seen_at is null
  returning o.seen_at into v_seen;
  v_changed := found;

  if not v_changed then
    select o.seen_at into v_seen
    from public.orders o
    where o.public_id = p_public_id and o.restaurant_id = v_rid;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
    end if;
  end if;

  return jsonb_build_object('ok', true, 'changed', v_changed, 'public_id', p_public_id, 'seen_at', v_seen);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- staff_cancel_order(p_public_id, p_reason, p_note)
--   Recusa um pedido pending ou preparing. cancelled_by = 'staff'.
--   p_reason (lista fechada): 'esgotou' | 'mesa_vazia_ou_engano' | 'outro'.
--   p_note: texto livre curto (até 80 caracteres), só vale com 'outro'.
--   O cliente lê cancel_reason na tela de acompanhamento ("Não conseguimos atender este pedido:
--   [motivo]"), então o que se grava é o TEXTO: 'Bebida acabou', 'Mesa vazia ou engano', ou a
--   nota digitada (nulo se 'outro' sem nota, e a tela mostra a frase sem motivo).
--   Sucesso:  {"ok": true, "changed": true, "public_id", "status": "cancelled", "cancel_reason"}
--             {"ok": true, "changed": false, ...}  (já estava cancelado: dois painéis)
--   Recusa:   motivo_invalido | texto_longo | nao_encontrado | nao_cancelavel {"status"} (entregue)
-- ---------------------------------------------------------------------------------------
create function public.staff_cancel_order(
  p_public_id uuid,
  p_reason text,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_note_length constant integer := 80;
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_now timestamptz := clock_timestamp();
  v_order public.orders%rowtype;
  v_text text;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_public_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_reason is null or p_reason not in ('esgotou', 'mesa_vazia_ou_engano', 'outro') then
    return jsonb_build_object('ok', false, 'code', 'motivo_invalido');
  end if;

  v_text := case p_reason
    when 'esgotou' then 'Bebida acabou'
    when 'mesa_vazia_ou_engano' then 'Mesa vazia ou engano'
    else nullif(btrim(p_note, E' \t\r\n'), '')
  end;
  if v_text is not null and char_length(v_text) > c_max_note_length then
    return jsonb_build_object('ok', false, 'code', 'texto_longo');
  end if;

  select o.*
  into v_order
  from public.orders o
  where o.public_id = p_public_id and o.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_order.status = 'cancelled' then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'public_id', p_public_id, 'status', 'cancelled',
      'cancel_reason', v_order.cancel_reason);
  end if;
  if v_order.status not in ('pending', 'preparing') then
    return jsonb_build_object('ok', false, 'code', 'nao_cancelavel', 'status', v_order.status);
  end if;

  update public.orders o
  set status = 'cancelled',
      cancelled_at = v_now,
      cancelled_by = 'staff',
      cancel_reason = v_text,
      seen_at = coalesce(o.seen_at, v_now),
      handled_by = v_uid
  where o.id = v_order.id;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'public_id', p_public_id, 'status', 'cancelled',
    'cancel_reason', v_text);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- undo_delivery(p_public_id): delivered -> preparing, até 5 minutos depois da entrega.
--   Limpa delivered_at (a restrição do banco exige) e mantém accepted_at.
--   Sucesso:  {"ok": true, "changed": true, "public_id", "status": "preparing"}
--             {"ok": true, "changed": false, ...}  (já estava em preparo: dois painéis)
--   Recusa:   nao_encontrado | prazo_expirado {"delivered_at"} | estado_invalido {"status"}
-- ---------------------------------------------------------------------------------------
create function public.undo_delivery(p_public_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_uid uuid := (select auth.uid());
  v_order public.orders%rowtype;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_public_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select o.*
  into v_order
  from public.orders o
  where o.public_id = p_public_id and o.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_order.status = 'preparing' then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'public_id', p_public_id, 'status', 'preparing');
  end if;
  if v_order.status <> 'delivered' then
    return jsonb_build_object('ok', false, 'code', 'estado_invalido', 'status', v_order.status);
  end if;
  if clock_timestamp() - v_order.delivered_at > interval '5 minutes' then
    return jsonb_build_object(
      'ok', false, 'code', 'prazo_expirado', 'delivered_at', v_order.delivered_at);
  end if;

  update public.orders o
  set status = 'preparing', delivered_at = null, handled_by = v_uid
  where o.id = v_order.id;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'public_id', p_public_id, 'status', 'preparing');
end;
$$;

-- ---------------------------------------------------------------------------------------
-- resolve_service_call(p_call_id): chamado de atendente ou de conta, open -> done.
--   Sucesso:  {"ok": true, "changed": bool, "id", "status": "done", "resolved_at"}
--   Recusa:   nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.resolve_service_call(p_call_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_call public.service_calls%rowtype;
  v_changed boolean := false;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_call_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select c.*
  into v_call
  from public.service_calls c
  where c.id = p_call_id and c.restaurant_id = v_rid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  if v_call.status = 'open' then
    update public.service_calls c
    set status = 'done', resolved_at = clock_timestamp(), resolved_by = (select auth.uid())
    where c.id = v_call.id
    returning c.* into v_call;
    v_changed := true;
  end if;

  return jsonb_build_object(
    'ok', true, 'changed', v_changed, 'id', v_call.id, 'status', v_call.status,
    'resolved_at', v_call.resolved_at);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- close_table_session(p_table_id, p_force): "Fechar mesa" (o cliente pagou).
--   Fecha a comanda aberta da mesa (closed_at, closed_by).
--
--   DECISÃO sobre pedido ainda aberto (pending ou preparing) na comanda: RECUSA por padrão, com
--   o código "pedidos_abertos" e a contagem; com p_force = true fecha mesmo assim.
--   Motivo: fechar a mesa com bebida ainda por entregar quase sempre é engano (clicou na mesa
--   errada), e o pedido seguiria na fila sem comanda aberta. A tela pergunta "Há 1 pedido em
--   aberto. Fechar a mesa assim mesmo?"; só então manda p_force = true. Os pedidos abertos
--   continuam na fila normalmente (fechar a comanda não os cancela nem os entrega).
--   Mesma trava por restaurante do place_order: um pedido que chega junto ou entra antes (e é
--   contado) ou depois (e abre uma comanda nova).
--
--   Sucesso:  {"ok": true, "closed": true, "session_id", "table_number", "orders_count",
--              "total_cents", "open_orders", "forced"}
--             {"ok": true, "closed": false, "reason": "sem_comanda_aberta"}  (outro painel já fechou)
--   Recusa:   nao_encontrado | pedidos_abertos {"open_orders"}
--   total_cents: soma dos pedidos não cancelados da comanda (estimado, não é documento fiscal).
-- ---------------------------------------------------------------------------------------
create function public.close_table_session(p_table_id uuid, p_force boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_number integer;
  v_session_id uuid;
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
  set closed_at = greatest(clock_timestamp(), s.opened_at), closed_by = (select auth.uid())
  where s.id = v_session_id;

  return jsonb_build_object(
    'ok', true, 'closed', true, 'session_id', v_session_id, 'table_number', v_number,
    'orders_count', v_orders, 'total_cents', v_total, 'open_orders', v_open,
    'forced', v_open > 0);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- set_table_ordering_blocked(p_table_id, p_blocked): bloquear/liberar pedidos pelo QR da mesa.
--   Sucesso: {"ok": true, "table_id", "table_number", "ordering_blocked"}   Recusa: nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.set_table_ordering_blocked(p_table_id uuid, p_blocked boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_number integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_table_id is null or p_blocked is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  update public.tables t
  set ordering_blocked = p_blocked
  where t.id = p_table_id and t.restaurant_id = v_rid and not t.is_technical
  returning t.number into v_number;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  return jsonb_build_object(
    'ok', true, 'table_id', p_table_id, 'table_number', v_number, 'ordering_blocked', p_blocked);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- set_ordering_paused(p_minutes): "Pausar pedidos pelo celular" por 10, 20 ou 30 minutos; 0 retoma.
--   Sucesso: {"ok": true, "paused_until": <instante ou null>}   Recusa: minutos_invalidos
-- ---------------------------------------------------------------------------------------
create function public.set_ordering_paused(p_minutes integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_until timestamptz;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if p_minutes is null or p_minutes not in (0, 10, 20, 30) then
    return jsonb_build_object('ok', false, 'code', 'minutos_invalidos');
  end if;

  v_until := case when p_minutes = 0 then null else clock_timestamp() + make_interval(mins => p_minutes) end;

  update public.restaurants r
  set ordering_paused_until = v_until
  where r.id = v_rid;

  return jsonb_build_object('ok', true, 'paused_until', v_until);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- staff_place_order(p_table_id, p_items, p_note, p_idempotency_key): "Lançar pedido" (S2).
--   O funcionário registra o que o cliente pediu de boca. Usa o MESMO núcleo do place_order
--   (bebidas existentes, disponíveis, 1 a 20 unidades, até 15 bebidas, observação até 140,
--   total pelos preços do banco, comanda, número do dia), mas:
--     * source = 'staff', client_id nulo, handled_by = quem lançou;
--     * NÃO aplica os limites por aparelho e por mesa, nem horário, pausa, painel vivo ou mesa
--       bloqueada (o balcão sabe o que faz: mesa bloqueada contra o QR continua aceitando o garçom);
--     * a mesa precisa existir no restaurante, estar ativa e não ser a técnica;
--     * entra como 'pending' e a fila o mostra normalmente, mas com seen_at já preenchido: quem
--       lançou obviamente viu, e o som de "pedido novo" não deve tocar para um pedido que o próprio
--       balcão acabou de digitar.
--   Idempotente pela chave (repetir devolve o mesmo pedido, replayed = true).
--   Sucesso:  {"ok": true, "public_id", "daily_number", "total_cents", "table_number",
--              "created_at", "replayed"}
--   Recusa:   mesa_invalida {"reason": "nao_encontrada" | "inativa"} | os códigos de pedido do
--             cliente: pedido_invalido, esgotado | parametros_ausentes | chave_reutilizada
-- ---------------------------------------------------------------------------------------
create function public.staff_place_order(
  p_table_id uuid,
  p_items jsonb,
  p_note text,
  p_idempotency_key uuid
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

  -- Repetição do mesmo lançamento: devolve o mesmo pedido. Chave de outro restaurante ou de um
  -- pedido que não foi lançado pelo balcão não é devolvida.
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
    v_uid, true);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- create_test_order(): "Pedido de teste" (S0). Treino e conferência do som no começo do turno.
--   Cria um pedido source = 'test' na mesa técnica "Mesa 0" (criada na primeira vez, veja a
--   migração de esquema) com até duas bebidas disponíveis do cardápio. Entra pending e NÃO vem
--   com seen_at: precisa tocar o som, que é o objetivo. Não conta nas estatísticas, não gasta
--   número do dia dos pedidos reais (série 9001...) e é apagado após 1 dia.
--   Sucesso:  {"ok": true, "public_id", "daily_number", "total_cents", "table_number": 0, ...}
--   Recusa:   sem_bebidas (nenhuma bebida disponível no cardápio)
-- ---------------------------------------------------------------------------------------
create function public.create_test_order()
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

  -- mesa técnica: uma por restaurante, criada na primeira vez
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
    'Pedido de teste', v_uid, false);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- record_panel_heartbeat(): "o painel está vivo" (camada 4 da seção 2.4), chamado a cada 30 s.
--   Grava restaurants.panel_last_seen_at = agora, do restaurante de quem chama. Uma só linha,
--   sem auditoria (a auditoria ignora esta coluna) e sem Realtime.
--   Sucesso: {"ok": true, "server_time"}
-- ---------------------------------------------------------------------------------------
create function public.record_panel_heartbeat()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_now timestamptz := clock_timestamp();
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;

  update public.restaurants r
  set panel_last_seen_at = v_now
  where r.id = v_rid;

  return jsonb_build_object('ok', true, 'server_time', v_now);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- GRANTs: só authenticated (a conferência de funcionário ativo é feita dentro de cada função).
-- ---------------------------------------------------------------------------------------
revoke all on function public.advance_order(uuid, public.order_status)
  from public, anon, authenticated, service_role;
revoke all on function public.mark_order_seen(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.staff_cancel_order(uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.undo_delivery(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.resolve_service_call(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.close_table_session(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.set_table_ordering_blocked(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.set_ordering_paused(integer)
  from public, anon, authenticated, service_role;
revoke all on function public.staff_place_order(uuid, jsonb, text, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.create_test_order()
  from public, anon, authenticated, service_role;
revoke all on function public.record_panel_heartbeat()
  from public, anon, authenticated, service_role;

grant execute on function public.advance_order(uuid, public.order_status) to authenticated;
grant execute on function public.mark_order_seen(uuid) to authenticated;
grant execute on function public.staff_cancel_order(uuid, text, text) to authenticated;
grant execute on function public.undo_delivery(uuid) to authenticated;
grant execute on function public.resolve_service_call(uuid) to authenticated;
grant execute on function public.close_table_session(uuid, boolean) to authenticated;
grant execute on function public.set_table_ordering_blocked(uuid, boolean) to authenticated;
grant execute on function public.set_ordering_paused(integer) to authenticated;
grant execute on function public.staff_place_order(uuid, jsonb, text, uuid) to authenticated;
grant execute on function public.create_test_order() to authenticated;
grant execute on function public.record_panel_heartbeat() to authenticated;

comment on function public.advance_order(uuid, public.order_status) is
  'Avança o pedido (pending->preparing->delivered; modo simples: pending->delivered). Só funcionário ativo. p_expected_status evita o efeito duplo de dois cliques.';
comment on function public.mark_order_seen(uuid) is
  'Grava seen_at (para o som de pedido novo). Só funcionário ativo.';
comment on function public.staff_cancel_order(uuid, text, text) is
  'Recusa pedido pending/preparing com motivo de lista fechada (esgotou, mesa_vazia_ou_engano, outro). Só funcionário ativo.';
comment on function public.undo_delivery(uuid) is
  'Desfaz a entrega (delivered->preparing) até 5 min depois. Só funcionário ativo.';
comment on function public.resolve_service_call(uuid) is
  'Marca o chamado como atendido (open->done). Só funcionário ativo.';
comment on function public.close_table_session(uuid, boolean) is
  'Fecha a comanda aberta da mesa. Recusa com pedidos_abertos se houver pedido pending/preparing, a menos que p_force. Só funcionário ativo.';
comment on function public.set_table_ordering_blocked(uuid, boolean) is
  'Bloqueia ou libera pedidos pelo QR de uma mesa. Só funcionário ativo.';
comment on function public.set_ordering_paused(integer) is
  'Pausa os pedidos pelo celular por 10, 20 ou 30 minutos (0 retoma). Só funcionário ativo.';
comment on function public.staff_place_order(uuid, jsonb, text, uuid) is
  'Pedido lançado pelo balcão (source staff), mesmas validações do place_order, sem limites do cliente. Só funcionário ativo.';
comment on function public.create_test_order() is
  'Pedido de teste na Mesa 0 (mesa técnica), source test, fora das estatísticas. Só funcionário ativo.';
comment on function public.record_panel_heartbeat() is
  'Batimento do painel: grava restaurants.panel_last_seen_at. Só funcionário ativo.';
