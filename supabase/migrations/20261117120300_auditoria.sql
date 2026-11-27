-- VieirasQR, etapa 1, checkpoint 2 (4 de 4): auditoria por gatilho (seção 12.1, audit_log).
--
-- Um gatilho AFTER INSERT/UPDATE/DELETE grava em audit_log: usuário (auth.uid(), nulo quando é o
-- servidor), ação, entidade, id da linha e o antes/depois em jsonb. A função é SECURITY DEFINER
-- porque ninguém, nem o dono, tem permissão de escrita em audit_log pela API.
--
-- Atualização que só muda campos ignorados (updated_at, e panel_last_seen_at em restaurants, que é
-- o batimento do painel a cada 30 s) não gera registro.
-- A tela de auditoria vem na fase 2; aqui só a gravação.

create function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ignored_keys text[] := coalesce(tg_argv, array[]::text[]);
  old_row jsonb;
  new_row jsonb;
  row_restaurant_id uuid;
  row_id uuid;
begin
  if tg_op = 'INSERT' then
    new_row := to_jsonb(new);
  elsif tg_op = 'UPDATE' then
    old_row := to_jsonb(old);
    new_row := to_jsonb(new);
    if (old_row - ignored_keys) = (new_row - ignored_keys) then
      return null;
    end if;
  else
    old_row := to_jsonb(old);
  end if;

  row_id := coalesce(new_row ->> 'id', old_row ->> 'id')::uuid;
  row_restaurant_id := case
    when tg_table_name = 'restaurants' then row_id
    else coalesce(new_row ->> 'restaurant_id', old_row ->> 'restaurant_id')::uuid
  end;

  insert into public.audit_log (restaurant_id, user_id, action, entity, entity_id, before, after)
  values (row_restaurant_id, (select auth.uid()), lower(tg_op), tg_table_name, row_id, old_row, new_row);

  return null;
end;
$$;

revoke all on function private.audit_row() from public;

create trigger audit_restaurants
  after insert or update or delete on public.restaurants
  for each row execute function private.audit_row('updated_at', 'panel_last_seen_at');

create trigger audit_categories
  after insert or update or delete on public.categories
  for each row execute function private.audit_row('updated_at');

create trigger audit_products
  after insert or update or delete on public.products
  for each row execute function private.audit_row('updated_at');

create trigger audit_tables
  after insert or update or delete on public.tables
  for each row execute function private.audit_row('updated_at');

create trigger audit_floor_elements
  after insert or update or delete on public.floor_elements
  for each row execute function private.audit_row('updated_at');

create trigger audit_profiles
  after insert or update or delete on public.profiles
  for each row execute function private.audit_row('updated_at');
