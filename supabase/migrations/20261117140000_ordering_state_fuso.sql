-- VieirasQR, etapa 2, checkpoint 2: o estado "fora_do_horario" passa a informar o fuso do restaurante.
--
-- Motivo: a mensagem para o cliente ("Pedidos pelo celular abrem às 18h") precisa da hora de
-- next_open_at NO FUSO DO RESTAURANTE, e o servidor do site não conhece esse fuso. Em vez de uma
-- consulta extra, o próprio estado devolve "timezone" (só no caso fora_do_horario).
-- place_order e get_table_by_token repassam o estado como veio, então ganham o campo sem mudar.
--
-- CREATE OR REPLACE mantém os GRANTs/REVOKEs da função (nenhum: só as funções SECURITY DEFINER
-- de public a chamam). A assinatura e o resto do comportamento são os mesmos da migração
-- 20261117130100.
create or replace function private.ordering_state(p_restaurant_id uuid, p_now timestamptz)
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
      'next_open_at', private.opening_hours_next_open(r.opening_hours, r.timezone, p_now),
      'timezone', r.timezone);
  end if;

  if r.require_live_panel
     and (r.panel_last_seen_at is null or r.panel_last_seen_at < p_now - interval '2 minutes') then
    return jsonb_build_object('accepting', false, 'reason', 'painel_offline');
  end if;

  return jsonb_build_object('accepting', true);
end;
$$;

revoke all on function private.ordering_state(uuid, timestamptz) from public;
