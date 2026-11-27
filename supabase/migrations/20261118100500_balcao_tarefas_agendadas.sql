-- VieirasQR, etapa 3, checkpoint 1 (6 de 6): tarefas agendadas (seção 12.5).
--
-- A LÓGICA mora em funções private.* comuns, testáveis sem cron (recebem o relógio por parâmetro).
-- Só o AGENDAMENTO depende do pg_cron (Supabase Cron), e ele é tolerante: se a extensão não
-- estiver disponível (PGlite, ou um plano sem Cron), a migração só avisa e segue. Nesse caso a
-- alternativa da preparação é o Cron da Vercel chamando uma rota que execute estas mesmas funções.
--
-- Tarefas:
--   * fechar comandas sem movimento há 4 horas                     (a cada 15 min)
--   * fechar todas as comandas na virada do dia de operação         (a cada 15 min, junto)
--   * apagar pedidos de teste com mais de 1 dia                     (todo dia, 08:00 UTC)
--
-- "Sem movimento": nenhum pedido novo ou alterado na comanda (orders.updated_at) e nenhum chamado
-- criado ou resolvido (service_calls.updated_at) nas últimas 4 h; sem pedido nenhum, vale a hora
-- de abertura da comanda. Fechar a comanda não cancela nem entrega pedido aberto.
-- closed_by fica nulo: fechada pelo sistema.

-- ---------------------------------------------------------------------------------------
-- Comandas paradas
-- ---------------------------------------------------------------------------------------
create function private.close_idle_sessions(p_now timestamptz default clock_timestamp())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with closed as (
    update public.table_sessions s
    set closed_at = greatest(p_now, s.opened_at)
    where s.closed_at is null
      and greatest(
            s.opened_at,
            coalesce((select max(o.updated_at) from public.orders o where o.session_id = s.id), s.opened_at),
            coalesce((select max(c.updated_at) from public.service_calls c where c.session_id = s.id), s.opened_at)
          ) < p_now - interval '4 hours'
    returning s.id
  )
  select count(*) into v_count from closed;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Virada do dia de operação (por restaurante, no fuso e na virada dele)
-- Fecha a comanda aberta cujo dia de operação de abertura é anterior ao dia de operação de agora.
-- Rodando a cada 15 min, isso acontece até 15 min depois da virada (05:00 por padrão).
-- ---------------------------------------------------------------------------------------
create function private.close_sessions_at_business_day_rollover(p_now timestamptz default clock_timestamp())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with closed as (
    update public.table_sessions s
    set closed_at = greatest(p_now, s.opened_at)
    from public.restaurants r
    where r.id = s.restaurant_id
      and s.closed_at is null
      and private.business_day_of(s.opened_at, r.timezone, r.business_day_cutoff)
          < private.business_day_of(p_now, r.timezone, r.business_day_cutoff)
    returning s.id
  )
  select count(*) into v_count from closed;
  return v_count;
end;
$$;

-- Os dois fechamentos juntos: é o que o agendamento chama.
create function private.run_session_cleanup(p_now timestamptz default clock_timestamp())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rollover integer := private.close_sessions_at_business_day_rollover(p_now);
  v_idle integer := private.close_idle_sessions(p_now);
begin
  return jsonb_build_object('rollover', v_rollover, 'idle', v_idle);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Pedidos de teste antigos
-- Apaga os pedidos source = 'test' com mais de 1 dia (os itens vão junto, em cascata) e as
-- comandas fechadas da mesa técnica que ficaram sem pedido. Pedido de verdade nunca é tocado.
-- ---------------------------------------------------------------------------------------
create function private.delete_old_test_orders(p_now timestamptz default clock_timestamp())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with deleted as (
    delete from public.orders o
    where o.source = 'test' and o.created_at < p_now - interval '1 day'
    returning o.id
  )
  select count(*) into v_count from deleted;

  delete from public.table_sessions s
  using public.tables t
  where t.id = s.table_id and t.restaurant_id = s.restaurant_id and t.is_technical
    and s.closed_at is not null
    and not exists (select 1 from public.orders o where o.session_id = s.id);

  return v_count;
end;
$$;

revoke all on function private.close_idle_sessions(timestamptz) from public;
revoke all on function private.close_sessions_at_business_day_rollover(timestamptz) from public;
revoke all on function private.run_session_cleanup(timestamptz) from public;
revoke all on function private.delete_old_test_orders(timestamptz) from public;

-- ---------------------------------------------------------------------------------------
-- Agendamento (pg_cron). Tolerante: qualquer falha vira aviso, nunca derruba a migração.
-- cron.schedule com nome atualiza o job existente, então reaplicar é seguro.
-- ---------------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron nao esta disponivel neste banco: tarefas agendadas NAO foram criadas. '
                 'Use o Cron da Vercel chamando private.run_session_cleanup() e private.delete_old_test_orders().';
    return;
  end if;

  begin
    create extension if not exists pg_cron;

    perform cron.schedule(
      'vieirasqr-fechar-comandas', '*/15 * * * *',
      'select private.run_session_cleanup()');
    perform cron.schedule(
      'vieirasqr-apagar-pedidos-de-teste', '0 8 * * *',
      'select private.delete_old_test_orders()');
  exception when others then
    raise notice 'nao foi possivel agendar as tarefas com pg_cron (sqlstate %: %). Funcoes private.* continuam disponiveis.',
      sqlstate, sqlerrm;
  end;
end;
$$;
