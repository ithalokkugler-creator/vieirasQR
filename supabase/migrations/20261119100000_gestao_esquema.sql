-- VieirasQR, etapa 4, checkpoint 1 (1 de 4): esquema de apoio à gestão (cardápio, mesas e avisos).
--
-- O que muda:
--   * categories.archived_at: "apagar categoria" é arquivar, como nas bebidas. Categoria arquivada
--     fica inativa (CHECK), então get_menu já a esconde; o nome dela fica livre para ser usado de novo
--     (o índice único de nome passa a valer só para as não arquivadas).
--   * Limites de tamanho no banco (nome da bebida 40, descrição 80, categoria 30, aviso 80, créditos da
--     foto). As funções de gestão conferem antes e respondem com frase simples; os CHECKs valem para
--     qualquer outro caminho de escrita (UPDATE direto pela RLS da equipe, por exemplo).
--   * products.image_*_path só aponta para a pasta da própria bebida do próprio restaurante, e as duas
--     versões (miniatura e cheia) andam juntas.
--   * Uma bebida não se repete (mesmo nome, ignorando maiúsculas) dentro da mesma categoria.
--   * Aviso em tempo real para o balcão quando uma bebida muda de "Disponível/Esgotado", é arquivada
--     ou é renomeada (a lista "Esgotados" do painel muda; antes só a rebusca de 20 s cobria isso).
--
-- Auditoria: NÃO há nada novo aqui. Os gatilhos da etapa 1 (private.audit_row) já gravam em audit_log
-- toda mudança em products, categories, tables e restaurants, com o usuário (auth.uid()) mesmo
-- quando a escrita passa por uma função SECURITY DEFINER. As funções de gestão herdam isso.

-- ---------------------------------------------------------------------------------------
-- Categorias: arquivar em vez de apagar
-- ---------------------------------------------------------------------------------------
alter table public.categories add column archived_at timestamptz;

alter table public.categories
  add constraint categories_archived_is_inactive check (archived_at is null or not active);

-- O nome continua único (sem diferenciar maiúsculas) entre as categorias NÃO arquivadas.
drop index public.categories_restaurant_name_key;
create unique index categories_restaurant_name_key
  on public.categories (restaurant_id, lower(name))
  where archived_at is null;

alter table public.categories
  add constraint categories_name_max_length check (char_length(name) <= 30);

-- ---------------------------------------------------------------------------------------
-- Bebidas: limites e foto
-- ---------------------------------------------------------------------------------------
alter table public.products
  add constraint products_name_max_length check (char_length(name) <= 40),
  add constraint products_description_max_length
    check (description is null or char_length(description) <= 80),
  add constraint products_image_credit_max_length
    check (image_credit is null or char_length(image_credit) <= 200),
  add constraint products_image_source_url_valid
    check (image_source_url is null
           or (char_length(image_source_url) <= 500 and image_source_url ~ '^https?://[^[:space:]]+$'));

-- As fotos moram em <restaurant_id>/<product_id>/<nome>-320.webp (miniatura) e -960.webp (cheia).
-- O banco só aceita caminhos dentro da pasta da própria bebida, e os dois juntos (ou nenhum).
alter table public.products
  add constraint products_image_paths_in_own_folder
  check (
    (image_thumb_path is null) = (image_full_path is null)
    and (image_thumb_path is null
         or (image_thumb_path like restaurant_id::text || '/' || id::text || '/%'
             and image_full_path like restaurant_id::text || '/' || id::text || '/%'
             and char_length(image_thumb_path) <= 200
             and char_length(image_full_path) <= 200))
  );

create unique index products_category_name_key
  on public.products (category_id, lower(name))
  where archived_at is null;

-- ---------------------------------------------------------------------------------------
-- Aviso do topo do cardápio: até 80 caracteres (seção 7, G5). O CHECK antigo (280) continua e
-- este, mais apertado, é o que vale.
-- ---------------------------------------------------------------------------------------
alter table public.restaurants
  add constraint restaurants_notice_text_max_80
  check (notice_text is null or char_length(notice_text) <= 80);

-- ---------------------------------------------------------------------------------------
-- Aviso em tempo real: a lista "Esgotados" do painel do balcão mudou
--   evento "settings_changed"   payload {"scope": "menu", "op": "update"}
-- Mesmo canal privado, mesmo cuidado dos avisos de configuração (20261118110000): o payload nunca leva
-- valor de coluna nem id de linha; a publicação nunca derruba a gravação; só funcionário ativo do
-- restaurante do tópico recebe (política de realtime.messages do CP1 do balcão).
-- ---------------------------------------------------------------------------------------
create function private.notify_balcao_menu()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(
      jsonb_build_object('scope', 'menu', 'op', lower(tg_op)),
      'settings_changed',
      'balcao:' || new.restaurant_id::text,
      true);
  exception when others then
    raise warning 'balcao: nao foi possivel publicar o aviso do cardapio (sqlstate %)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function private.notify_balcao_menu() from public;

create trigger notify_balcao_menu_update
  after update of is_available, archived_at, name on public.products
  for each row
  when (
    old.is_available is distinct from new.is_available
    or old.archived_at is distinct from new.archived_at
    or old.name is distinct from new.name
  )
  execute function private.notify_balcao_menu();
