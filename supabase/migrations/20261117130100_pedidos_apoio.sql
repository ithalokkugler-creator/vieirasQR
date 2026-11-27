-- VieirasQR, etapa 2, checkpoint 1 (2 de 4): funções internas (schema private) do pedido.
--
-- Ficam em private, fora da API. Só as funções SECURITY DEFINER de public (próxima migração) as
-- chamam, e elas rodam como o dono do banco, que não precisa de GRANT. Por isso aqui só há
-- REVOKE ... FROM PUBLIC, sem GRANT para ninguém.

-- ---------------------------------------------------------------------------------------
-- Horário de funcionamento: o restaurante está aberto neste instante?
-- Formato do JSON em restaurants.opening_hours: veja a migração de esquema.
-- ---------------------------------------------------------------------------------------
create function private.opening_hours_open_at(p_hours jsonb, p_tz text, p_ts timestamptz)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_day_keys constant text[] := array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  v_time time := (p_ts at time zone p_tz)::time;
  v_dow integer := extract(isodow from (p_ts at time zone p_tz))::integer; -- 1 = segunda
  v_prev_dow integer;
  v_range jsonb;
  v_open time;
  v_close time;
begin
  if p_hours is null or p_hours = '{}'::jsonb then
    return true; -- sem restrição de horário
  end if;

  v_prev_dow := case when v_dow = 1 then 7 else v_dow - 1 end;

  -- faixas que COMEÇAM hoje
  for v_range in
    select value from jsonb_array_elements(coalesce(p_hours -> v_day_keys[v_dow], '[]'::jsonb))
  loop
    v_open := (v_range ->> 'open')::time;
    v_close := (v_range ->> 'close')::time;
    if v_open < v_close then
      if v_time >= v_open and v_time < v_close then
        return true;
      end if;
    elsif v_time >= v_open then
      return true; -- passa da meia-noite: hoje vale de "open" até o fim do dia
    end if;
  end loop;

  -- faixas de ONTEM que passam da meia-noite e ainda não terminaram
  for v_range in
    select value from jsonb_array_elements(coalesce(p_hours -> v_day_keys[v_prev_dow], '[]'::jsonb))
  loop
    v_open := (v_range ->> 'open')::time;
    v_close := (v_range ->> 'close')::time;
    if v_open >= v_close and v_time < v_close then
      return true;
    end if;
  end loop;

  return false;
end;
$$;

-- Próxima abertura depois de p_ts (instante), olhando até 8 dias à frente. Nulo quando o horário
-- não restringe nada (sempre aberto) ou quando nunca abre.
create function private.opening_hours_next_open(p_hours jsonb, p_tz text, p_ts timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  v_day_keys constant text[] := array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  v_today date := (p_ts at time zone p_tz)::date;
  v_date date;
  v_range jsonb;
  v_candidate timestamptz;
  v_best timestamptz;
  v_offset integer;
begin
  if p_hours is null or p_hours = '{}'::jsonb then
    return null;
  end if;

  for v_offset in 0 .. 7 loop
    v_date := v_today + v_offset;
    for v_range in
      select value
      from jsonb_array_elements(
        coalesce(p_hours -> v_day_keys[extract(isodow from v_date)::integer], '[]'::jsonb))
    loop
      v_candidate := (v_date + (v_range ->> 'open')::time) at time zone p_tz;
      if v_candidate > p_ts and (v_best is null or v_candidate < v_best) then
        v_best := v_candidate;
      end if;
    end loop;
  end loop;

  return v_best;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Estado de aceitação de pedidos do restaurante neste instante.
-- Devolve {"accepting": true} ou {"accepting": false, "reason": ..., ...}. Motivos, na ordem em
-- que são avaliados (o primeiro que vale é o que sai):
--   desligado        ordering_enabled = false
--   pausado          ordering_paused_until no futuro (acompanha "paused_until")
--   fora_do_horario  fora de opening_hours (acompanha "next_open_at", se houver próxima abertura)
--   painel_offline   require_live_panel ligado e panel_last_seen_at nulo ou com mais de 2 min
-- Mesma função para o cardápio (get_table_by_token) e para place_order: não divergem.
-- ---------------------------------------------------------------------------------------
create function private.ordering_state(p_restaurant_id uuid, p_now timestamptz)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  r record;
begin
  select
    x.ordering_enabled, x.ordering_paused_until, x.opening_hours, x.timezone,
    x.require_live_panel, x.panel_last_seen_at
  into r
  from public.restaurants x
  where x.id = p_restaurant_id;

  if not found then
    return jsonb_build_object('accepting', false, 'reason', 'desligado');
  end if;

  if not r.ordering_enabled then
    return jsonb_build_object('accepting', false, 'reason', 'desligado');
  end if;

  if r.ordering_paused_until is not null and r.ordering_paused_until > p_now then
    return jsonb_build_object(
      'accepting', false, 'reason', 'pausado', 'paused_until', r.ordering_paused_until);
  end if;

  if not private.opening_hours_open_at(r.opening_hours, r.timezone, p_now) then
    return jsonb_build_object(
      'accepting', false, 'reason', 'fora_do_horario',
      'next_open_at', private.opening_hours_next_open(r.opening_hours, r.timezone, p_now));
  end if;

  if r.require_live_panel
     and (r.panel_last_seen_at is null or r.panel_last_seen_at < p_now - interval '2 minutes') then
    return jsonb_build_object('accepting', false, 'reason', 'painel_offline');
  end if;

  return jsonb_build_object('accepting', true);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Resultado de sucesso de place_order (o mesmo para o pedido novo e para a repetição)
-- ---------------------------------------------------------------------------------------
create function private.order_result(p_order_id uuid, p_replayed boolean)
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
    'created_at', o.created_at,
    'replayed', p_replayed
  )
  from public.orders o
  join public.tables t on t.id = o.table_id and t.restaurant_id = o.restaurant_id
  where o.id = p_order_id;
$$;

-- ---------------------------------------------------------------------------------------
-- Idempotência: já existe pedido com esta chave? Devolve o mesmo resultado (replayed = true).
-- Só vale para o mesmo aparelho (client_id): a chave é um UUID sorteado pelo celular, mas se
-- outro aparelho a apresentar, não devolvemos o pedido de outra pessoa.
-- Devolve nulo quando a chave é nova.
-- ---------------------------------------------------------------------------------------
create function private.order_replay(p_client_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_client_id uuid;
begin
  select o.id, o.client_id
  into v_order_id, v_client_id
  from public.orders o
  where o.idempotency_key = p_idempotency_key;

  if not found then
    return null;
  end if;

  if v_client_id is distinct from p_client_id then
    return jsonb_build_object('ok', false, 'code', 'pedido_invalido', 'reason', 'chave_reutilizada');
  end if;

  return private.order_result(v_order_id, true);
end;
$$;

revoke all on function private.opening_hours_open_at(jsonb, text, timestamptz) from public;
revoke all on function private.opening_hours_next_open(jsonb, text, timestamptz) from public;
revoke all on function private.ordering_state(uuid, timestamptz) from public;
revoke all on function private.order_result(uuid, boolean) from public;
revoke all on function private.order_replay(uuid, uuid) from public;
