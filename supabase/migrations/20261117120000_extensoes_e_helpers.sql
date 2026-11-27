-- VieirasQR, etapa 1, checkpoint 2 (1 de 4): extensões e funções de apoio.
--
-- Convenção do projeto:
--   * public  : tabelas e as poucas funções que a API pode chamar.
--   * private : funções internas (apoio de RLS, gatilhos). Este schema NÃO está na lista
--               `schemas` do config.toml, então a API (PostgREST) não enxerga nada dele.
--   * Toda função leva `set search_path = ''` e usa nomes completos (public.x, auth.x, extensions.x).

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;

-- As funções de private são chamadas por policies e por valores padrão de coluna, que rodam
-- com a permissão de quem faz a consulta. Por isso authenticated e service_role precisam
-- de USAGE no schema. anon não recebe nada.
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- updated_at automático (usado nas tabelas que têm edição)
-- ---------------------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public;

-- ---------------------------------------------------------------------------------------
-- restaurant_id nunca muda depois que a linha existe (ninguém "move" dado para outro restaurante)
-- ---------------------------------------------------------------------------------------
create function private.forbid_restaurant_id_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.restaurant_id is distinct from old.restaurant_id then
    raise exception 'restaurant_id nao pode ser alterado (%.%)', tg_table_schema, tg_table_name
      using errcode = '23514'; -- check_violation
  end if;
  return new;
end;
$$;

revoke all on function private.forbid_restaurant_id_change() from public;

-- ---------------------------------------------------------------------------------------
-- Token do QR code: 12 caracteres aleatórios, sem caracteres que se confundem.
--
-- Alfabeto (56 símbolos): maiúsculas sem I e O, minúsculas sem l e o, dígitos de 2 a 9
-- (sem 0 e 1). 56^12 dá cerca de 69 bits de entropia.
-- Usa sorteio com rejeição (bytes >= 224 são descartados) para não haver viés de módulo.
-- A unicidade é garantida pelo índice único em tables.qr_token.
-- ---------------------------------------------------------------------------------------
create function private.generate_qr_token()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  alphabet_size constant int := length(alphabet);
  accept_below constant int := 256 - (256 % alphabet_size);
  token text := '';
  random_bytes bytea;
  byte_value int;
  i int;
begin
  while length(token) < 12 loop
    random_bytes := extensions.gen_random_bytes(32);
    for i in 0 .. 31 loop
      byte_value := get_byte(random_bytes, i);
      if byte_value < accept_below then
        token := token || substr(alphabet, (byte_value % alphabet_size) + 1, 1);
        exit when length(token) = 12;
      end if;
    end loop;
  end loop;
  return token;
end;
$$;

revoke all on function private.generate_qr_token() from public;
grant execute on function private.generate_qr_token() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- Dia de operação (preparação, 12.4): data(created_at no fuso do restaurante - virada).
-- Versão pura; a versão por restaurante está em public.business_day (migração de tabelas).
-- ---------------------------------------------------------------------------------------
create function private.business_day_of(
  ts timestamptz,
  tz text,
  cutoff time
)
returns date
language sql
stable
set search_path = ''
as $$
  select ((ts at time zone tz) - cutoff::interval)::date;
$$;

revoke all on function private.business_day_of(timestamptz, text, time) from public;
grant execute on function private.business_day_of(timestamptz, text, time) to authenticated, service_role;
