-- VieirasQR, etapa 3, checkpoint 2: aviso em tempo real quando as CONFIGURAÇÕES do balcão mudam.
--
-- LACUNA: a migração de tempo real do CP1 (20261118100400) só avisa mudança em pedidos e chamados.
-- Quem pausa os pedidos, desliga o interruptor ou bloqueia uma mesa em UM painel não avisava os
-- OUTROS painéis abertos: eles só ficavam sabendo na rebusca de 20 s. Aqui entram os avisos que
-- faltavam, no MESMO canal privado balcao:<restaurant_id> e com o MESMO cuidado:
--   * evento "settings_changed"   payload {"scope": "restaurant" | "table", "op": "insert" | "update"}
--   * evento "table_session_changed" payload {"op": "update"}   (acréscimo: "Fechar mesa" também
--     não avisava; a abertura da comanda já vai junto do aviso do pedido que a abriu)
--   O payload NUNCA leva valor de coluna nem id de linha: é só "algo mudou, releia". O painel
--   responde com get_panel_snapshot(), exatamente como nos outros avisos.
--   * A publicação NUNCA derruba a gravação (bloco EXCEPTION WHEN OTHERS que só registra um aviso).
--   * Só funcionário ativo do restaurante do tópico recebe (a política de realtime.messages do CP1
--     vale para qualquer evento do tópico; nenhuma política nova).
--
-- O QUE DISPARA (só quando o valor MUDA de verdade, para o batimento a cada 30 s não gerar ruído):
--   restaurants: ordering_enabled, ordering_paused_until, simple_mode, warn_after_s, late_after_s,
--                require_live_panel, opening_hours, timezone, business_day_cutoff.
--                NÃO dispara por panel_last_seen_at (o batimento), nome, logo, aviso nem taxa.
--   tables:      insert (menos a mesa técnica), e mudança de ordering_blocked, active, number, seats.
--                NÃO dispara por posição, tamanho, forma nem rotação (planta).
--   table_sessions: fechamento da comanda (closed_at passa de nulo a preenchido).

create function private.notify_balcao_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_event text;
  v_payload jsonb;
begin
  begin
    if tg_table_name = 'restaurants' then
      v_restaurant := new.id;
      v_event := 'settings_changed';
      v_payload := jsonb_build_object('scope', 'restaurant', 'op', lower(tg_op));
    elsif tg_table_name = 'tables' then
      v_restaurant := new.restaurant_id;
      v_event := 'settings_changed';
      v_payload := jsonb_build_object('scope', 'table', 'op', lower(tg_op));
    else
      v_restaurant := new.restaurant_id;
      v_event := 'table_session_changed';
      v_payload := jsonb_build_object('op', lower(tg_op));
    end if;

    perform realtime.send(v_payload, v_event, 'balcao:' || v_restaurant::text, true);
  exception when others then
    -- O aviso é só um atalho: a configuração já está gravada e a rebusca a encontra.
    raise warning 'balcao: nao foi possivel publicar o aviso de configuracao (sqlstate %)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function private.notify_balcao_settings() from public;

-- restaurants ------------------------------------------------------------------------------
create trigger notify_balcao_settings_update
  after update of ordering_enabled, ordering_paused_until, simple_mode, warn_after_s, late_after_s,
                  require_live_panel, opening_hours, timezone, business_day_cutoff
  on public.restaurants
  for each row
  when (
    old.ordering_enabled is distinct from new.ordering_enabled
    or old.ordering_paused_until is distinct from new.ordering_paused_until
    or old.simple_mode is distinct from new.simple_mode
    or old.warn_after_s is distinct from new.warn_after_s
    or old.late_after_s is distinct from new.late_after_s
    or old.require_live_panel is distinct from new.require_live_panel
    or old.opening_hours is distinct from new.opening_hours
    or old.timezone is distinct from new.timezone
    or old.business_day_cutoff is distinct from new.business_day_cutoff
  )
  execute function private.notify_balcao_settings();

-- tables -----------------------------------------------------------------------------------
create trigger notify_balcao_settings_insert
  after insert on public.tables
  for each row
  when (not new.is_technical)
  execute function private.notify_balcao_settings();

create trigger notify_balcao_settings_update
  after update of ordering_blocked, active, number, seats on public.tables
  for each row
  when (
    not new.is_technical
    and (
      old.ordering_blocked is distinct from new.ordering_blocked
      or old.active is distinct from new.active
      or old.number is distinct from new.number
      or old.seats is distinct from new.seats
    )
  )
  execute function private.notify_balcao_settings();

-- table_sessions: fechamento da comanda ---------------------------------------------------
create trigger notify_balcao_session_closed
  after update of closed_at on public.table_sessions
  for each row
  when (old.closed_at is null and new.closed_at is not null)
  execute function private.notify_balcao_settings();
