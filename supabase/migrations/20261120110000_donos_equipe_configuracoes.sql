-- VieirasQR, etapa 5 (Donos), checkpoint 2: equipe (D2) e configurações (D3), seção 8 da preparação.
--
-- Quem chama: o dono, pelo servidor do site, COM A SESSÃO DO DONO (papel authenticated). Nenhuma
-- destas funções é executável por anon nem por service_role: a auditoria grava o usuário (auth.uid()) e a
-- chave secret não tem usuário. A conferência do papel é feita DENTRO de cada função (a segunda
-- barreira; a primeira é a Server Action, que já exigiu dono ativo):
--   * não é funcionário ativo ............ {"ok": false, "code": "sem_permissao"}
--   * é funcionário, mas não dono ........ {"ok": false, "code": "somente_dono"}
-- (mesmo contrato jsonb e mesmos códigos das funções da gestão e das estatísticas).
--
-- EQUIPE
--   A conta de ACESSO (auth.users) é criada pelo servidor do site com a chave secret (Auth admin): é a
--   única coisa que o banco não pode fazer sozinho. O PERFIL (profiles) nasce aqui, em
--   create_team_member, que só aceita um usuário do Auth criado há pouco (até 1 hora) e que ainda não
--   tem perfil: assim a função não serve para "adotar" uma conta qualquer.
--   Regras (cada uma tem teste em supabase/tests/equipe-configuracoes.test.ts):
--     * o dono não muda o próprio papel nem a própria situação (ativa/desativada);
--     * o restaurante nunca fica sem dono ATIVO: tirar o papel ou desativar o único dono ativo é recusado
--       (ultimo_dono). Escritas da equipe são serializadas por restaurante (lock consultivo), então dois
--       donos se rebaixando ao mesmo tempo não conseguem deixar o restaurante sem dono;
--     * só se mexe em conta do PRÓPRIO restaurante (de outro: nao_encontrado, sem revelar que existe).
--   Conta desativada: private.is_staff e private.staff_restaurant_id já exigem profiles.active, então
--   TODAS as regras (RLS, funções do balcão, da gestão, das estatísticas, canal de tempo real) a barram.
--
-- CONFIGURAÇÕES
--   update_restaurant_settings muda nome, virada do dia, limites de atenção e atraso e modo simples de uma
--   vez, validando tudo. O gatilho de aviso de configuração (20261118110000) já publica
--   "settings_changed" quando virada, limites ou modo simples mudam de verdade, e o balcão aberto se atualiza.

-- ---------------------------------------------------------------------------------------
-- Lock da equipe (serializa as escritas de perfis por restaurante)
-- ---------------------------------------------------------------------------------------
create function private.lock_equipe(p_restaurant_id uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('vieirasqr:equipe:' || p_restaurant_id::text, 0));
$$;

revoke all on function private.lock_equipe(uuid) from public;

-- ---------------------------------------------------------------------------------------
-- list_team(): as contas do restaurante, com o e-mail (que mora em auth.users).
--   Sucesso: {"ok": true, "members": [{"id", "full_name", "email", "role", "active", "is_me"}]}
--   Ordem: donos primeiro, ativas antes das desativadas, depois pelo nome.
-- ---------------------------------------------------------------------------------------
create function public.list_team()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;

  return jsonb_build_object(
    'ok', true,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'full_name', p.full_name,
        'email', u.email,
        'role', p.role,
        'active', p.active,
        'is_me', p.id = (select auth.uid())
      ) order by (p.role = 'owner') desc, p.active desc, lower(p.full_name), p.id), '[]'::jsonb)
      from public.profiles p
      left join auth.users u on u.id = p.id
      where p.restaurant_id = v_rid)
  );
end;
$$;

-- ---------------------------------------------------------------------------------------
-- get_team_member(p_id): confere que a conta é do restaurante de quem chama (o servidor usa antes de
--   gerar uma nova senha provisória, que ele grava com a chave secret).
--   Sucesso: {"ok": true, "id", "full_name", "active"}
--   Recusa:  nao_encontrado
-- ---------------------------------------------------------------------------------------
create function public.get_team_member(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_row record;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_id is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  select p.id, p.full_name, p.active into v_row
  from public.profiles p
  where p.id = p_id and p.restaurant_id = v_rid;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  return jsonb_build_object(
    'ok', true, 'id', v_row.id, 'full_name', v_row.full_name, 'active', v_row.active);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- create_team_member(p_user_id, p_full_name, p_role): cria o PERFIL de uma conta que o servidor acabou
--   de criar no Auth. Nome de 1 a 60 caracteres.
--   Sucesso: {"ok": true, "id", "full_name", "role"}
--   Recusa:  nome_vazio | nome_longo | papel_invalido | usuario_invalido
-- ---------------------------------------------------------------------------------------
create function public.create_team_member(p_user_id uuid, p_full_name text, p_role public.user_role)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_name text;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_user_id is null or p_full_name is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;
  if p_role is null then
    return jsonb_build_object('ok', false, 'code', 'papel_invalido');
  end if;
  v_name := btrim(p_full_name);
  if length(v_name) = 0 then
    return jsonb_build_object('ok', false, 'code', 'nome_vazio');
  end if;
  if length(v_name) > 60 then
    return jsonb_build_object('ok', false, 'code', 'nome_longo');
  end if;

  perform private.lock_equipe(v_rid);

  -- só um usuário do Auth criado há pouco e sem perfil ainda
  if not exists (
    select 1 from auth.users u
    where u.id = p_user_id
      and u.created_at >= now() - interval '1 hour'
      and not exists (select 1 from public.profiles p where p.id = u.id)
  ) then
    return jsonb_build_object('ok', false, 'code', 'usuario_invalido');
  end if;

  insert into public.profiles (id, restaurant_id, full_name, role, active)
  values (p_user_id, v_rid, v_name, p_role, true);

  return jsonb_build_object('ok', true, 'id', p_user_id, 'full_name', v_name, 'role', p_role);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Mudar papel ou situação: uma função de apoio só, usada pelas duas públicas abaixo.
-- ---------------------------------------------------------------------------------------
create function private.change_team_member(p_id uuid, p_role public.user_role, p_active boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_me uuid := (select auth.uid());
  v_old public.profiles;
  v_new_role public.user_role;
  v_new_active boolean;
  v_changes_role boolean;
  v_changes_active boolean;
  v_other_owners integer;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_id is null or (p_role is null and p_active is null) then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  perform private.lock_equipe(v_rid);

  select * into v_old
  from public.profiles p
  where p.id = p_id and p.restaurant_id = v_rid
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;

  v_new_role := coalesce(p_role, v_old.role);
  v_new_active := coalesce(p_active, v_old.active);
  v_changes_role := v_new_role is distinct from v_old.role;
  v_changes_active := v_new_active is distinct from v_old.active;

  if not v_changes_role and not v_changes_active then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'id', v_old.id, 'full_name', v_old.full_name,
      'role', v_old.role, 'active', v_old.active);
  end if;

  -- Tirar o dono ativo do posto (rebaixar ou desativar): o restaurante precisa de outro dono ativo.
  if v_old.role = 'owner' and v_old.active
     and ((v_changes_role and v_new_role <> 'owner') or (v_changes_active and not v_new_active)) then
    select count(*) into v_other_owners
    from public.profiles p
    where p.restaurant_id = v_rid and p.role = 'owner' and p.active and p.id <> v_old.id;
    if v_other_owners = 0 then
      return jsonb_build_object('ok', false, 'code', 'ultimo_dono');
    end if;
  end if;

  -- Ninguém muda a própria conta (o gatilho self_guard também recusaria).
  if p_id = v_me then
    return jsonb_build_object(
      'ok', false, 'code', case when v_changes_role then 'proprio_papel' else 'proprio_status' end);
  end if;

  update public.profiles p
  set role = v_new_role, active = v_new_active
  where p.id = v_old.id;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'id', v_old.id, 'full_name', v_old.full_name,
    'role', v_new_role, 'active', v_new_active);
end;
$$;

revoke all on function private.change_team_member(uuid, public.user_role, boolean) from public;

-- set_team_member_role(p_id, p_role)
--   Sucesso: {"ok": true, "changed", "id", "full_name", "role", "active"}
--   Recusa:  nao_encontrado | ultimo_dono | proprio_papel | parametros_ausentes
create function public.set_team_member_role(p_id uuid, p_role public.user_role)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return private.change_team_member(p_id, p_role, null);
end;
$$;

-- set_team_member_active(p_id, p_active)
--   Sucesso: {"ok": true, "changed", "id", "full_name", "role", "active"}
--   Recusa:  nao_encontrado | ultimo_dono | proprio_status
create function public.set_team_member_active(p_id uuid, p_active boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return private.change_team_member(p_id, null, p_active);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- update_restaurant_settings(...): nome, virada do dia, limites e modo simples (dono).
--   p_name                 1 a 60 caracteres (sem espaços nas pontas)
--   p_business_day_cutoff  "HH:MM", entre 00:00 e 12:00: a hora em que um novo dia de operação começa
--   p_warn_after_s         "atenção": de 60 s (1 min) a 3600 s (60 min)
--   p_late_after_s         "atrasado": de 60 s a 7200 s (120 min) e MAIOR que a atenção
--   p_simple_mode          um clique leva o pedido de NOVO direto para ENTREGUE
--   Sucesso: {"ok": true, "changed", "name", "business_day_cutoff", "warn_after_s", "late_after_s",
--             "simple_mode"}
--   Recusa:  nome_vazio | nome_longo | virada_invalida | atencao_invalida | atraso_invalido |
--            atraso_menor_que_atencao
-- ---------------------------------------------------------------------------------------
create function public.update_restaurant_settings(
  p_name text,
  p_business_day_cutoff text,
  p_warn_after_s integer,
  p_late_after_s integer,
  p_simple_mode boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rid uuid := private.staff_restaurant_id();
  v_name text;
  v_cutoff time;
  v_old public.restaurants;
begin
  if v_rid is null then
    return jsonb_build_object('ok', false, 'code', 'sem_permissao');
  end if;
  if not private.is_owner(v_rid) then
    return jsonb_build_object('ok', false, 'code', 'somente_dono');
  end if;
  if p_name is null or p_business_day_cutoff is null or p_warn_after_s is null
     or p_late_after_s is null or p_simple_mode is null then
    return jsonb_build_object('ok', false, 'code', 'parametros_ausentes');
  end if;

  v_name := btrim(p_name);
  if length(v_name) = 0 then
    return jsonb_build_object('ok', false, 'code', 'nome_vazio');
  end if;
  if length(v_name) > 60 then
    return jsonb_build_object('ok', false, 'code', 'nome_longo');
  end if;
  if p_business_day_cutoff !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    return jsonb_build_object('ok', false, 'code', 'virada_invalida');
  end if;
  v_cutoff := p_business_day_cutoff::time;
  if v_cutoff > time '12:00' then
    return jsonb_build_object('ok', false, 'code', 'virada_invalida');
  end if;
  if p_warn_after_s < 60 or p_warn_after_s > 3600 then
    return jsonb_build_object('ok', false, 'code', 'atencao_invalida');
  end if;
  if p_late_after_s < 60 or p_late_after_s > 7200 then
    return jsonb_build_object('ok', false, 'code', 'atraso_invalido');
  end if;
  if p_late_after_s <= p_warn_after_s then
    return jsonb_build_object('ok', false, 'code', 'atraso_menor_que_atencao');
  end if;

  select * into v_old from public.restaurants r where r.id = v_rid for update;

  if v_old.name = v_name
     and v_old.business_day_cutoff = v_cutoff
     and v_old.warn_after_s = p_warn_after_s
     and v_old.late_after_s = p_late_after_s
     and v_old.simple_mode = p_simple_mode then
    return jsonb_build_object(
      'ok', true, 'changed', false, 'name', v_old.name,
      'business_day_cutoff', to_char(v_old.business_day_cutoff, 'HH24:MI'),
      'warn_after_s', v_old.warn_after_s, 'late_after_s', v_old.late_after_s,
      'simple_mode', v_old.simple_mode);
  end if;

  -- warn e late mudam juntos: a restrição late > warn é conferida só no fim do comando
  update public.restaurants r
  set name = v_name,
      business_day_cutoff = v_cutoff,
      warn_after_s = p_warn_after_s,
      late_after_s = p_late_after_s,
      simple_mode = p_simple_mode
  where r.id = v_rid;

  return jsonb_build_object(
    'ok', true, 'changed', true, 'name', v_name,
    'business_day_cutoff', to_char(v_cutoff, 'HH24:MI'),
    'warn_after_s', p_warn_after_s, 'late_after_s', p_late_after_s,
    'simple_mode', p_simple_mode);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Permissões: só o papel authenticated executa (a conferência do dono é feita dentro de cada função).
-- ---------------------------------------------------------------------------------------
revoke all on function public.list_team() from public, anon, authenticated, service_role;
revoke all on function public.get_team_member(uuid) from public, anon, authenticated, service_role;
revoke all on function public.create_team_member(uuid, text, public.user_role)
  from public, anon, authenticated, service_role;
revoke all on function public.set_team_member_role(uuid, public.user_role)
  from public, anon, authenticated, service_role;
revoke all on function public.set_team_member_active(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.update_restaurant_settings(text, text, integer, integer, boolean)
  from public, anon, authenticated, service_role;

grant execute on function public.list_team() to authenticated;
grant execute on function public.get_team_member(uuid) to authenticated;
grant execute on function public.create_team_member(uuid, text, public.user_role) to authenticated;
grant execute on function public.set_team_member_role(uuid, public.user_role) to authenticated;
grant execute on function public.set_team_member_active(uuid, boolean) to authenticated;
grant execute on function public.update_restaurant_settings(text, text, integer, integer, boolean)
  to authenticated;
