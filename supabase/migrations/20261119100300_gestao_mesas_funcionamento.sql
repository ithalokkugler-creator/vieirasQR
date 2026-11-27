-- VieirasQR, etapa 4, checkpoint 1 (4 de 4): funções do DONO: mesas e funcionamento (seção 7, G3 e G5).
--
-- Quem chama: a gestão, pelo servidor do site, com a sessão do dono (papel authenticated). Dentro de
-- cada função:
--   * não é funcionário ativo ................ {"ok": false, "code": "sem_permissao"}
--   * é funcionário, mas não dono ............ {"ok": false, "code": "somente_dono"}
-- Mesmo contrato jsonb das outras funções. Auditoria: gatilhos de tables e restaurants (etapa 1).
-- Avisos em tempo real ao balcão: gatilhos da migração 20261118110000 (criar mesa, ativar/desativar,
-- lugares, interruptor e horário avisam os painéis abertos).
--
-- DECISÃO (planta 2D adiada): nada de tabela nova de planta. Mesa nova entra numa posição provisória
-- (fileira de baixo da área do Salão); o editor da planta, depois, é quem a arruma.

-- ---------------------------------------------------------------------------------------
-- create_table(p_seats, p_shape): mesa nova com o PRÓXIMO NÚMERO LIVRE (o menor inteiro positivo que
--   nenhuma mesa do restaurante usa, contando as desativadas: o número impresso nunca se repete).
--   Cria a área "Salão" se o restaurante ainda não tem nenhuma. Até 200 mesas.
--   Sucesso: {"ok": true, "id", "number", "seats", "shape", "qr_token"}
--   Recusa:  lugares_invalidos (1 a 30) | limite_de_mesas
-- ---------------------------------------------------------------------------------------
create function public.create_table(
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
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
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

-- ---------------------------------------------------------------------------------------
-- update_table_seats(p_table_id, p_seats): quantos lugares a mesa tem (1 a 30).
--   Sucesso: {"ok": true, "changed", "id", "number", "seats"}   Recusa: nao_encontrado | lugares_invalidos
-- ---------------------------------------------------------------------------------------
create function public.update_table_seats(p_table_id uuid, p_seats integer)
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
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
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

-- ---------------------------------------------------------------------------------------
-- set_table_active(p_table_id, p_active): ativar ou desativar a mesa. Mesa desativada deixa de
--   aceitar pedidos pelo QR (o cliente vê "Não reconhecemos este código"). Não se desativa mesa com
--   pedido em preparo ou esperando: primeiro o balcão termina esses pedidos.
--   Sucesso: {"ok": true, "changed", "id", "number", "active"}
--   Recusa:  nao_encontrado | pedidos_abertos {"open_orders"}
-- ---------------------------------------------------------------------------------------
create function public.set_table_active(p_table_id uuid, p_active boolean)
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
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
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

-- ---------------------------------------------------------------------------------------
-- regenerate_table_token(p_table_id): "Gerar novo" QR: troca o token da mesa e INVALIDA o QR impresso
--   (a página do cliente passa a dizer "Não reconhecemos este código"). Pedidos já feitos continuam
--   ligados à mesa. Devolve o token novo para a tela mostrar o QR.
--   Sucesso: {"ok": true, "id", "number", "qr_token"}   Recusa: nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.regenerate_table_token(p_table_id uuid)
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
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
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

-- ---------------------------------------------------------------------------------------
-- set_ordering_enabled(p_enabled): o interruptor geral "Aceitar pedidos pelo celular" (dono).
--   Sucesso: {"ok": true, "changed", "ordering_enabled"}
-- ---------------------------------------------------------------------------------------
create function public.set_ordering_enabled(p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_old boolean;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_enabled is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select r.ordering_enabled into v_old from public.restaurants r where r.id = v_rid for update;
  if v_old = p_enabled then
    return jsonb_build_object('ok', true, 'changed', false, 'ordering_enabled', p_enabled);
  end if;

  update public.restaurants r set ordering_enabled = p_enabled where r.id = v_rid;
  return jsonb_build_object('ok', true, 'changed', true, 'ordering_enabled', p_enabled);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- set_opening_hours(p_hours): horário em que o cardápio aceita pedidos, por dia da semana (dono).
--   Formato de restaurants.opening_hours (veja 20261117130000): chaves mon..sun, cada uma com até 3
--   faixas {"open": "18:00", "close": "02:00"} (close menor que open passa da meia-noite).
--   Nulo ou {} = sem restrição de horário (sempre aberto). O que é guardado é a versão arrumada:
--   faixas de cada dia em ordem, dias fechados (lista vazia) sem chave.
--   Para fechar tudo existe o interruptor geral: um horário em que NENHUM dia abre é recusado.
--   Sucesso: {"ok": true, "changed", "opening_hours"}
--   Recusa:  horario_invalido | horario_sem_dias
-- ---------------------------------------------------------------------------------------
create function public.set_opening_hours(p_hours jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_days constant text[] := array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  v_rid uuid := private.staff_restaurant_id();
  v_day text;
  v_ranges jsonb;
  v_new jsonb;
  v_old jsonb;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;

  if p_hours is null or p_hours = 'null'::jsonb or p_hours = '{}'::jsonb then
    v_new := null;
  else
    if not private.valid_opening_hours(p_hours) then
      return jsonb_build_object('ok', false, 'code', 'horario_invalido');
    end if;
    v_new := '{}'::jsonb;
    foreach v_day in array c_days loop
      v_ranges := p_hours -> v_day;
      if v_ranges is null or jsonb_array_length(v_ranges) = 0 then
        continue;
      end if;
      if jsonb_array_length(v_ranges) > 3 then
        return jsonb_build_object('ok', false, 'code', 'horario_invalido');
      end if;
      v_new := v_new || jsonb_build_object(
        v_day,
        (select jsonb_agg(r order by r ->> 'open', r ->> 'close') from jsonb_array_elements(v_ranges) as r));
    end loop;
    if v_new = '{}'::jsonb then
      return jsonb_build_object('ok', false, 'code', 'horario_sem_dias');
    end if;
  end if;

  select r.opening_hours into v_old from public.restaurants r where r.id = v_rid for update;
  if v_old is not distinct from v_new then
    return jsonb_build_object('ok', true, 'changed', false, 'opening_hours', v_new);
  end if;

  update public.restaurants r set opening_hours = v_new where r.id = v_rid;
  return jsonb_build_object('ok', true, 'changed', true, 'opening_hours', v_new);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- GRANTs: só authenticated (a conferência de dono é feita dentro de cada função).
-- ---------------------------------------------------------------------------------------
revoke all on function public.create_table(integer, public.table_shape)
  from public, anon, authenticated, service_role;
revoke all on function public.update_table_seats(uuid, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.set_table_active(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.regenerate_table_token(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.set_ordering_enabled(boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.set_opening_hours(jsonb)
  from public, anon, authenticated, service_role;

grant execute on function public.create_table(integer, public.table_shape) to authenticated;
grant execute on function public.update_table_seats(uuid, integer) to authenticated;
grant execute on function public.set_table_active(uuid, boolean) to authenticated;
grant execute on function public.regenerate_table_token(uuid) to authenticated;
grant execute on function public.set_ordering_enabled(boolean) to authenticated;
grant execute on function public.set_opening_hours(jsonb) to authenticated;

comment on function public.create_table(integer, public.table_shape) is
  'Cria mesa com o próximo número livre. Só o dono.';
comment on function public.update_table_seats(uuid, integer) is
  'Muda os lugares da mesa. Só o dono.';
comment on function public.set_table_active(uuid, boolean) is
  'Ativa ou desativa a mesa (não desativa com pedido aberto). Só o dono.';
comment on function public.regenerate_table_token(uuid) is
  'Gera novo token de QR e invalida o antigo. Só o dono.';
comment on function public.set_ordering_enabled(boolean) is
  'Interruptor geral "Aceitar pedidos pelo celular". Só o dono.';
comment on function public.set_opening_hours(jsonb) is
  'Horário de funcionamento por dia da semana (nulo = sempre aberto). Só o dono.';
