-- VieirasQR, etapa 2, checkpoint 1 (1 de 4): mudanças de schema para o pedido do cliente.
--
--   * orders.business_day  : dia de operação do pedido (seção 12.4), preenchido pela função
--                            que cria o pedido e conferido por gatilho (nunca fica fora de sincronia
--                            com created_at). Índice único (restaurant_id, business_day, daily_number).
--   * private.order_counters: contador do "número do dia" por restaurante e dia de operação.
--   * orders.cancelled_by  : quem cancelou ('client' ou 'staff').
--   * restaurants.require_live_panel: só aceita pedidos se o painel do balcão bateu há até 2 min.
--   * restaurants.opening_hours: formato do JSON documentado e validado por CHECK.
--   * service_calls: um só chamado aberto por mesa e tipo.

-- ---------------------------------------------------------------------------------------
-- Formato de restaurants.opening_hours
--
--   null ou {}  : sempre aberto (sem restrição de horário).
--   Objeto cujas chaves são dias da semana em inglês abreviado, na ordem da semana ISO:
--   "mon", "tue", "wed", "thu", "fri", "sat", "sun". Cada valor é uma lista de faixas:
--
--     { "wed": [ { "open": "18:00", "close": "02:00" } ],
--       "fri": [ { "open": "12:00", "close": "15:00" }, { "open": "18:00", "close": "03:00" } ] }
--
--   * Horas "HH:MM" de 00:00 a 23:59, no fuso do restaurante (restaurants.timezone).
--   * A faixa vale de "open" (inclusive) até "close" (exclusive).
--   * Se "close" é menor que "open" (ou igual a "00:00"), a faixa passa da meia-noite e termina
--     no dia seguinte: a faixa de quarta 18:00-02:00 cobre quarta 18:00 até quinta 02:00, ainda
--     que quinta não tenha faixa nenhuma. "open" e "close" iguais são recusados.
--   * Havendo ao menos uma chave de dia, o dia que não aparece (ou aparece com lista vazia)
--     está FECHADO. Um objeto com todos os dias vazios fecha tudo.
--
-- A função é IMMUTABLE e só confere o formato (a leitura do relógio fica em outras funções).
-- Como um CHECK roda com a permissão de quem grava, authenticated e service_role recebem EXECUTE.
-- ---------------------------------------------------------------------------------------
create function private.valid_opening_hours(p_hours jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_day_keys constant text[] := array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  v_time_pattern constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  v_key text;
  v_ranges jsonb;
  v_range jsonb;
begin
  if p_hours is null then
    return true;
  end if;
  if jsonb_typeof(p_hours) is distinct from 'object' then
    return false;
  end if;

  for v_key, v_ranges in select key, value from jsonb_each(p_hours) loop
    if not (v_key = any (v_day_keys)) then
      return false;
    end if;
    if jsonb_typeof(v_ranges) is distinct from 'array' then
      return false;
    end if;
    for v_range in select value from jsonb_array_elements(v_ranges) loop
      if jsonb_typeof(v_range) is distinct from 'object' then
        return false;
      end if;
      if (select count(*) from jsonb_object_keys(v_range)) <> 2 then
        return false; -- exatamente "open" e "close"
      end if;
      if jsonb_typeof(v_range -> 'open') is distinct from 'string'
         or jsonb_typeof(v_range -> 'close') is distinct from 'string' then
        return false;
      end if;
      if (v_range ->> 'open') !~ v_time_pattern or (v_range ->> 'close') !~ v_time_pattern then
        return false;
      end if;
      if (v_range ->> 'open') = (v_range ->> 'close') then
        return false;
      end if;
    end loop;
  end loop;

  return true;
end;
$$;

revoke all on function private.valid_opening_hours(jsonb) from public;
grant execute on function private.valid_opening_hours(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- restaurants
-- ---------------------------------------------------------------------------------------
alter table public.restaurants
  add constraint restaurants_opening_hours_valid
  check (private.valid_opening_hours(opening_hours));

-- Seção 2.4, camada 4: sem painel vivo há mais de 2 min, o cardápio para de aceitar pedidos.
-- Nasce ligado (seguro por padrão). O seed deixa DESLIGADO neste ambiente, porque o painel que
-- grava o batimento só existe na etapa 3.
alter table public.restaurants
  add column require_live_panel boolean not null default true;

-- Só o dono altera (o gatilho staff_columns_guard já recusa o funcionário: a coluna não está na
-- lista de campos que ele pode mexer).
grant update (require_live_panel) on public.restaurants to authenticated;

-- ---------------------------------------------------------------------------------------
-- orders: quem cancelou
-- ---------------------------------------------------------------------------------------
create type public.order_cancelled_by as enum ('client', 'staff');

alter table public.orders
  add column cancelled_by public.order_cancelled_by;
alter table public.orders
  add constraint orders_cancelled_by_only_if_cancelled
  check (cancelled_by is null or status = 'cancelled');

-- ---------------------------------------------------------------------------------------
-- orders: dia de operação
-- Entra como coluna comum, é preenchida para o que já existir e só então vira NOT NULL.
-- ---------------------------------------------------------------------------------------
alter table public.orders add column business_day date;

update public.orders o
set business_day = private.business_day_of(o.created_at, r.timezone, r.business_day_cutoff)
from public.restaurants r
where r.id = o.restaurant_id;

alter table public.orders alter column business_day set not null;

-- O dia de operação é sempre derivado de created_at e do fuso/virada do restaurante: o gatilho
-- recalcula e ignora o que vier na linha. place_order já informa o mesmo valor (precisa dele para
-- escolher o número do dia), então o gatilho é a garantia, não o caminho normal.
-- SECURITY DEFINER: lê restaurants sem depender da permissão de quem grava o pedido.
create function private.orders_set_business_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select private.business_day_of(new.created_at, r.timezone, r.business_day_cutoff)
  into new.business_day
  from public.restaurants r
  where r.id = new.restaurant_id;
  return new;
end;
$$;

revoke all on function private.orders_set_business_day() from public;

create trigger set_business_day
  before insert or update of created_at on public.orders
  for each row execute function private.orders_set_business_day();

-- Um número do dia nunca se repete dentro do mesmo restaurante e dia de operação.
create unique index orders_restaurant_day_number_key
  on public.orders (restaurant_id, business_day, daily_number);

-- ---------------------------------------------------------------------------------------
-- Contador do número do dia
--
-- Por que uma tabela contador com UPSERT (e não max(daily_number) + 1):
--   * INSERT ... ON CONFLICT DO UPDATE trava a linha (restaurante, dia) até o fim da transação.
--     Dois pedidos simultâneos são enfileirados pelo próprio Postgres e recebem números
--     diferentes, sem condição de corrida e sem precisar repetir tentativa.
--   * Se o pedido falhar e a transação desfizer, o incremento desfaz junto: não há buracos.
--   * Continua certo se um dia pedidos de teste forem apagados (max() reutilizaria números).
--   * O índice único acima é a rede de proteção, caso alguém grave por fora do contador.
-- A tabela fica em private (fora da API) e ninguém, exceto o dono das funções, tem permissão.
-- ---------------------------------------------------------------------------------------
create table private.order_counters (
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  business_day date not null,
  last_number integer not null check (last_number >= 0),
  primary key (restaurant_id, business_day)
);

alter table private.order_counters enable row level security; -- sem policies: defesa em profundidade
revoke all on private.order_counters from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- service_calls: um só chamado aberto por mesa e tipo (a função create_service_call reaproveita)
-- ---------------------------------------------------------------------------------------
create unique index service_calls_one_open_per_table_kind
  on public.service_calls (table_id, kind) where status = 'open';
