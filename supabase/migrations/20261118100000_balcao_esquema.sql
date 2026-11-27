-- VieirasQR, etapa 3, checkpoint 1 (1 de 6): esquema de apoio ao painel do balcão.
--
--   * Mesa técnica ("Mesa 0"): tables.is_technical. É onde moram os pedidos de teste (S0).
--   * private.staff_restaurant_id(): de qual restaurante é o funcionário logado (nulo se não for
--     funcionário ativo). Base das funções do balcão.
--   * O gatilho de guarda de restaurants passa a deixar o funcionário gravar o batimento do painel
--     (panel_last_seen_at), que a função record_panel_heartbeat grava a cada 30 s.
--
-- DECISÃO: pedido de teste e "Mesa 0".
--   Opções avaliadas:
--     (a) usar uma mesa real qualquer: o pedido de teste apareceria na comanda e na planta de uma
--         mesa de verdade, e poderia atrapalhar o cliente sentado nela;
--     (b) mesa técnica de número 0, inativa, criada sob demanda por create_test_order.   <- escolhida
--   A mesa técnica é uma linha de tables com is_technical = true, number = 0, active = false e sem
--   área da planta (area_id nulo). Garantias:
--     * "inativa" => get_table_by_token e place_order a tratam como mesa inexistente para o cliente;
--       o token dela nunca é impresso nem listado;
--     * número 0 só existe para a mesa técnica, e mesa comum continua com número > 0 (CHECKs);
--     * is_technical não tem GRANT de INSERT/UPDATE: nem o dono cria ou altera mesa técnica pela API;
--     * criada sob demanda (e não só pelo seed) porque restaurantes novos também precisam dela;
--     * o painel não a lista em "Mesas" (filtra is_technical), mas o PEDIDO de teste aparece na fila
--       com "Mesa 0", como na preparação;
--     * pedidos de teste têm source = 'test', não entram em estatísticas e são apagados após 1 dia.

alter table public.tables add column is_technical boolean not null default false;

-- a mesa técnica não pertence a nenhuma área da planta
alter table public.tables alter column area_id drop not null;

alter table public.tables drop constraint tables_number_check;
alter table public.tables add constraint tables_number_matches_kind
  check ((is_technical and number = 0) or (not is_technical and number > 0));
alter table public.tables add constraint tables_area_required_unless_technical
  check (is_technical or area_id is not null);
alter table public.tables add constraint tables_technical_never_active
  check (not is_technical or not active);

comment on column public.tables.is_technical is
  'Mesa técnica (Mesa 0) dos pedidos de teste. Inativa, sem área, número 0. Só as funções do banco a criam.';

-- ---------------------------------------------------------------------------------------
-- Restaurante do funcionário logado
-- Mesma regra de private.is_staff (perfil ativo), mas devolvendo o restaurante. Nulo: sem login,
-- sem perfil ou perfil desativado.
-- ---------------------------------------------------------------------------------------
create function private.staff_restaurant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.restaurant_id
  from public.profiles p
  where p.id = (select auth.uid())
    and p.active;
$$;

revoke all on function private.staff_restaurant_id() from public;
grant execute on function private.staff_restaurant_id() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- Guarda de restaurants: o funcionário também pode gravar o batimento do painel.
-- (CREATE OR REPLACE: mesma função da migração de RLS, com panel_last_seen_at na lista.)
-- ---------------------------------------------------------------------------------------
create or replace function private.restaurants_staff_columns_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed_keys constant text[] :=
    array['notice_text', 'notice_active', 'ordering_paused_until', 'panel_last_seen_at', 'updated_at'];
begin
  if (select auth.uid()) is not null and not private.is_owner(old.id) then
    if (to_jsonb(new) - allowed_keys) is distinct from (to_jsonb(old) - allowed_keys) then
      raise exception 'apenas o dono altera as configuracoes do restaurante (funcionario: aviso, pausa e batimento do painel)'
        using errcode = '42501'; -- insufficient_privilege
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.restaurants_staff_columns_guard() from public;
