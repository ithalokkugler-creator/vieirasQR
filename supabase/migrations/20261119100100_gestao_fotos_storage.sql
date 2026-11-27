-- VieirasQR, etapa 4, checkpoint 1 (2 de 4): fotos das bebidas no Supabase Storage (seção 13).
--
-- BALDE: "bebidas", público para LEITURA (o cardápio do cliente usa <img> direto do Storage, sem
-- passar por serviço de imagem pago) e com escrita só para a equipe. Limites no próprio balde,
-- conferidos pelo Storage antes de gravar:
--   * só image/webp (o navegador do funcionário converte e reduz a foto antes de enviar);
--   * até 512 KB por arquivo (o alvo é 25 KB na miniatura e 120 KB na cheia; a folga cobre uma foto
--     rica em detalhes sem deixar subir um arquivo gigante).
--
-- CAMINHO: <restaurant_id>/<product_id>/<nome aleatório de 32 hex>-320.webp  (miniatura)
--                                                                         -960.webp  (cheia)
-- O nome é novo a cada troca de foto, então o cache longo (cache-control) nunca mostra foto velha.
--
-- POLICIES em storage.objects (RLS já vem ligado; não se executa ENABLE ROW LEVEL SECURITY):
--   * enviar (INSERT) e substituir (UPDATE): só funcionário ATIVO do restaurante do caminho, com o
--     caminho exatamente no formato acima e a bebida existindo naquele restaurante;
--   * ler pela API (SELECT, usado por listar e apagar) e apagar (DELETE): só funcionário ativo do
--     restaurante do caminho. A leitura pública dos bytes (/object/public/...) não passa por
--     policy, é do balde público;
--   * anon não tem policy nenhuma: não envia, não lista, não apaga.
-- Funcionário de OUTRO restaurante não escreve nem apaga: a pasta é a do restaurante dele, ponto.
--
-- ORDEM: precisa que o schema storage exista (o Supabase local e o hospedado o criam antes das
-- migrações do projeto; no PGlite o shim de testes o imita).

-- ---------------------------------------------------------------------------------------
-- O balde
-- ---------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bebidas', 'bebidas', true, 524288, array['image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------------------
-- Funções de apoio das policies (schema private, fora da API)
-- ---------------------------------------------------------------------------------------

-- Restaurante da pasta de cima do caminho (nulo se o caminho não começa com um uuid e uma barra).
create function private.drink_photo_restaurant_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
      then substr(p_name, 1, 36)::uuid
  end;
$$;

-- Pode enviar/substituir este caminho? Funcionário ativo do restaurante da pasta, caminho no formato
-- certo e bebida existente naquele restaurante.
create function private.can_write_drink_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}-(320|960)\.webp$'
      then private.is_staff(substr(p_name, 1, 36)::uuid)
           and exists (
             select 1
             from public.products p
             where p.id = substr(p_name, 38, 36)::uuid
               and p.restaurant_id = substr(p_name, 1, 36)::uuid
           )
    else false
  end;
$$;

-- Pode ler (listar) e apagar este caminho? Funcionário ativo do restaurante da pasta.
create function private.can_manage_drink_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.is_staff(private.drink_photo_restaurant_id(p_name)), false);
$$;

revoke all on function private.drink_photo_restaurant_id(text) from public;
revoke all on function private.can_write_drink_photo(text) from public;
revoke all on function private.can_manage_drink_photo(text) from public;
grant execute on function private.drink_photo_restaurant_id(text) to authenticated, service_role;
grant execute on function private.can_write_drink_photo(text) to authenticated, service_role;
grant execute on function private.can_manage_drink_photo(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- Policies de storage.objects (todas "to authenticated": anon não tem nenhuma)
-- ---------------------------------------------------------------------------------------
drop policy if exists "equipe envia fotos de bebidas do proprio restaurante" on storage.objects;
create policy "equipe envia fotos de bebidas do proprio restaurante"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'bebidas'
    and (select private.can_write_drink_photo(name))
  );

drop policy if exists "equipe substitui fotos de bebidas do proprio restaurante" on storage.objects;
create policy "equipe substitui fotos de bebidas do proprio restaurante"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'bebidas'
    and (select private.can_manage_drink_photo(name))
  )
  with check (
    bucket_id = 'bebidas'
    and (select private.can_write_drink_photo(name))
  );

drop policy if exists "equipe le fotos de bebidas do proprio restaurante" on storage.objects;
create policy "equipe le fotos de bebidas do proprio restaurante"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'bebidas'
    and (select private.can_manage_drink_photo(name))
  );

drop policy if exists "equipe apaga fotos de bebidas do proprio restaurante" on storage.objects;
create policy "equipe apaga fotos de bebidas do proprio restaurante"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'bebidas'
    and (select private.can_manage_drink_photo(name))
  );
