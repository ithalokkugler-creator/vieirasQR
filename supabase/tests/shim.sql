-- SHIM SÓ PARA TESTES. Não vai para supabase/migrations.
--
-- Imita, num Postgres embutido (PGlite), o mínimo que o Supabase fornece e que as migrações e o seed
-- usam: papéis, schemas auth e extensions, auth.users, auth.identities, auth.uid() e auth.jwt().
-- Não reproduz GoTrue, PostgREST, Realtime nem Storage. A extensão pgcrypto é carregada pelo
-- código de teste (opção `extensions` do PGlite); a migração faz o CREATE EXTENSION.
--
-- Papéis: como no Supabase, anon/authenticated/service_role não fazem login e o PostgREST troca
-- para eles com SET ROLE. service_role tem BYPASSRLS. O usuário padrão do PGlite (postgres) é
-- superusuário, como o postgres do Supabase para fins de migração.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema if not exists extensions;
create schema if not exists auth;
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema extensions to anon, authenticated, service_role;
grant usage on schema auth to anon, authenticated, service_role;

-- Colunas de auth.users e auth.identities como no GoTrue (as que o seed e o Supabase usam).
create table auth.users (
  instance_id uuid,
  id uuid primary key,
  aud varchar(255),
  role varchar(255),
  email varchar(255),
  encrypted_password varchar(255),
  email_confirmed_at timestamptz,
  invited_at timestamptz,
  confirmation_token varchar(255),
  confirmation_sent_at timestamptz,
  recovery_token varchar(255),
  recovery_sent_at timestamptz,
  email_change_token_new varchar(255),
  email_change varchar(255),
  email_change_sent_at timestamptz,
  last_sign_in_at timestamptz,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  is_super_admin boolean,
  created_at timestamptz,
  updated_at timestamptz,
  phone text,
  phone_confirmed_at timestamptz,
  phone_change text default '',
  phone_change_token varchar(255) default '',
  phone_change_sent_at timestamptz,
  confirmed_at timestamptz generated always as (least(email_confirmed_at, phone_confirmed_at)) stored,
  email_change_token_current varchar(255) default '',
  email_change_confirm_status smallint default 0,
  banned_until timestamptz,
  reauthentication_token varchar(255) default '',
  reauthentication_sent_at timestamptz,
  is_sso_user boolean not null default false,
  deleted_at timestamptz,
  is_anonymous boolean not null default false
);
create unique index users_email_partial_key on auth.users (email) where is_sso_user = false;

create table auth.identities (
  provider_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  identity_data jsonb not null,
  provider text not null,
  last_sign_in_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  email text generated always as (lower(identity_data ->> 'email')) stored,
  id uuid not null default gen_random_uuid() primary key,
  unique (provider_id, provider)
);

-- Funções do Supabase que leem os claims do JWT, como o PostgREST os entrega
-- (set_config('request.jwt.claims', '{"sub": "...", "role": "authenticated"}', true)).
create function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create function auth.role() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

create function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

grant execute on function auth.uid(), auth.role(), auth.jwt() to anon, authenticated, service_role;

-- No Supabase, quem executa migrações é o postgres, que tem os privilégios padrão do projeto.
-- Aqui não reproduzimos os "default privileges": as migrações do projeto fazem GRANT/REVOKE
-- explícito e não dependem deles.

-- ---------------------------------------------------------------------------------------
-- Realtime (etapa 3): o mínimo do schema "realtime" do Supabase que as migrações de tempo real usam.
-- No Supabase de verdade, realtime.messages é uma tabela particionada por dia, com RLS JÁ LIGADO,
-- e quem a cria é o serviço Realtime. Aqui: tabela simples com RLS ligado (a migração NÃO liga),
-- realtime.topic() e realtime.send() com o mesmo comportamento observado no Supabase local
-- (send grava em messages, acrescenta "id" ao payload, define realtime.topic e engole erros).
-- ---------------------------------------------------------------------------------------
create schema realtime;
grant usage on schema realtime to anon, authenticated, service_role;

create table realtime.messages (
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean default false,
  updated_at timestamp not null default timezone('utc', clock_timestamp()),
  inserted_at timestamp not null default timezone('utc', clock_timestamp()),
  id uuid not null default gen_random_uuid(),
  primary key (id, inserted_at)
);
alter table realtime.messages enable row level security;
-- no Supabase: anon, authenticated e service_role têm "arw" (insert, select, update) na tabela
grant select, insert, update on realtime.messages to anon, authenticated, service_role;

create function realtime.topic() returns text
language sql stable as $$
  select nullif(current_setting('realtime.topic', true), '')::text
$$;

create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void
language plpgsql as $$
declare
  generated_id uuid;
  final_payload jsonb;
begin
  begin
    generated_id := gen_random_uuid();
    if payload ? 'id' then
      final_payload := payload;
    else
      final_payload := jsonb_set(payload, '{id}', to_jsonb(generated_id));
    end if;
    execute format('set local realtime.topic to %L', topic);
    insert into realtime.messages (id, payload, event, topic, private, extension)
    values (generated_id, final_payload, event, topic, private, 'broadcast');
  exception when others then
    raise warning 'WarnSendingBroadcastMessage: %', sqlerrm;
  end;
end;
$$;
grant execute on function realtime.topic(), realtime.send(jsonb, text, text, boolean)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- Storage (etapa 4): o mínimo do schema "storage" do Supabase que a migração das fotos usa.
-- No Supabase de verdade, quem cria buckets e objects é o serviço Storage, com RLS JÁ LIGADO em
-- storage.objects (sem policy = ninguém escreve) e os papéis anon/authenticated/service_role com
-- privilégios nas tabelas (a RLS é que filtra). Aqui só as colunas que o projeto lê ou grava; o
-- envio de arquivos de verdade (bytes, tamanho, tipo) é do servidor simulado da prévia
-- (scripts/previa/storage.mts) e do Supabase local nos testes de integração.
-- ---------------------------------------------------------------------------------------
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;

create table storage.buckets (
  id text primary key,
  name text not null unique,
  owner uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  public boolean default false,
  avif_autodetection boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  owner_id text
);
alter table storage.buckets enable row level security;

create table storage.objects (
  id uuid not null default gen_random_uuid() primary key,
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  last_accessed_at timestamptz default now(),
  metadata jsonb,
  path_tokens text[] generated always as (string_to_array(name, '/')) stored,
  version text,
  owner_id text,
  user_metadata jsonb
);
create unique index bucketid_objname on storage.objects (bucket_id, name);
alter table storage.objects enable row level security;

grant select, insert, update, delete on storage.buckets, storage.objects
  to anon, authenticated, service_role;

create function storage.foldername(name text) returns text[]
language plpgsql immutable as $$
declare
  _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end;
$$;
