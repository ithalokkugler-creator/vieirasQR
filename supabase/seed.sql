-- VieirasQR: dados de exemplo para o ambiente LOCAL (supabase db reset).
-- Roda como o papel postgres, depois das migrações. NÃO use em produção.
--
-- Conteúdo: restaurante "Vieiras", categorias e bebidas do Apêndice B da preparação (preço no
-- meio da faixa estimada, arredondado para R$ 0,50, sem foto), a planta do salão (1000 x 700) com
-- balcão, entrada, banheiros, cozinha e 14 mesas, e duas contas de teste.
--
-- CONTAS DE TESTE LOCAIS (só existem no banco local, nunca em produção):
--   dono     dono@vieiras.test     senha: sXr4SKNC8vekEK63
--   balcão   balcao@vieiras.test   senha: N4m7Ug7vAf8vepQ5
-- (as mesmas informações estão no README, seção "Contas de teste locais")

-- ---------------------------------------------------------------------------------------
-- Restaurante
-- ---------------------------------------------------------------------------------------
-- require_live_panel fica no padrão do banco (true): o pedido do cliente só entra com o painel do
-- balcão vivo nos últimos 2 min (batimento a cada 30 s, gravado pelo painel da etapa 3). Quem testa
-- sem o painel (testes automatizados) grava um batimento recente antes de pedir.
-- opening_hours fica nulo: sempre aberto no ambiente local.
insert into public.restaurants
  (id, name, slug, timezone, business_day_cutoff, service_fee_percent)
values
  ('11111111-1111-4111-8111-111111111111', 'Vieiras', 'vieiras', 'America/Sao_Paulo', '05:00', 10);

-- ---------------------------------------------------------------------------------------
-- Categorias
-- ---------------------------------------------------------------------------------------
insert into public.categories (restaurant_id, name, icon, sort_order)
select r.id, v.name, v.icon, v.sort_order
from public.restaurants r
cross join (values
  ('Cervejas',      'beer',    10),
  ('Chopes',        'tap',     20),
  ('Drinks',        'cocktail', 30),
  ('Doses',         'shot',    40),
  ('Vinhos',        'wine',    50),
  ('Refrigerantes', 'soda',    60),
  ('Sucos',         'juice',   70),
  ('Águas',         'water',   80),
  ('Cafés',         'coffee',  90),
  ('Energéticos',   'energy', 100),
  ('Outros',        'other',  110)
) as v(name, icon, sort_order)
where r.slug = 'vieiras';

-- ---------------------------------------------------------------------------------------
-- Bebidas (Apêndice B). Preço = meio da faixa estimada, arredondado para R$ 0,50.
-- Sem foto: image_*_path ficam nulos. image_credit e image_source_url ficam nulos também; o
-- cadastro de fotos é da etapa 4.
-- ---------------------------------------------------------------------------------------
insert into public.products
  (restaurant_id, category_id, name, description, price_cents, is_alcoholic, is_featured, sort_order)
select r.id, c.id, v.name, v.description, v.price_cents, v.is_alcoholic, v.is_featured, v.sort_order
from public.restaurants r
cross join (values
  ('Cervejas', 'Brahma 600 ml',                    'Garrafa de 600 ml, bem gelada',        1400, true,  true,  10),
  ('Cervejas', 'Antarctica Original 600 ml',       'Garrafa de 600 ml, bem gelada',        1500, true,  false, 20),
  ('Cervejas', 'Heineken long neck',               '330 ml, bem gelada',                   1350, true,  true,  30),
  ('Cervejas', 'Skol lata 269 ml',                 'Lata de 269 ml',                        750, true,  false, 40),
  ('Cervejas', 'Heineken 0.0 lata 350 ml',         'Sem álcool, lata de 350 ml',           1100, false, false, 50),
  ('Chopes',   'Chope 300 ml',                     'Copo de 300 ml, tirado na hora',       1150, true,  true,  10),
  ('Chopes',   'Chope 500 ml',                     'Caneca de 500 ml, tirado na hora',     1700, true,  false, 20),
  ('Drinks',   'Caipirinha de limão',              'Cachaça, limão, açúcar e gelo',        2250, true,  true,  10),
  ('Drinks',   'Caipivodka',                       'Vodka, limão, açúcar e gelo',          2500, true,  false, 20),
  ('Drinks',   'Gin tônica',                       'Gin, água tônica e gelo',              3000, true,  false, 30),
  ('Doses',    'Cachaça',                          'Dose de cachaça',                       900, true,  false, 10),
  ('Doses',    'Vodka',                            'Dose de vodka',                        1400, true,  false, 20),
  ('Doses',    'Whisky nacional',                  'Dose de whisky nacional',              1600, true,  false, 30),
  ('Vinhos',   'Vinho tinto, taça',                'Taça de vinho tinto',                  2650, true,  false, 10),
  ('Vinhos',   'Vinho branco, taça',               'Taça de vinho branco',                 2650, true,  false, 20),
  ('Refrigerantes', 'Coca-Cola lata 350 ml',       'Lata de 350 ml',                        750, false, false, 10),
  ('Refrigerantes', 'Coca-Cola 2 L',               'Garrafa de 2 litros',                  1700, false, false, 20),
  ('Refrigerantes', 'Guaraná Antarctica lata',     'Lata de 350 ml',                        750, false, false, 30),
  ('Sucos',    'Suco de laranja natural',          'Feito na hora',                        1200, false, false, 10),
  ('Águas',    'Água sem gás',                     'Garrafa de 500 ml',                     550, false, false, 10),
  ('Águas',    'Água com gás',                     'Garrafa de 500 ml',                     650, false, false, 20),
  ('Cafés',    'Café espresso',                    'Xícara pequena',                        700, false, false, 10),
  ('Energéticos', 'Red Bull 250 ml',               'Lata de 250 ml',                       1700, false, false, 10),
  ('Outros',   'Água de coco ou chá gelado',       'Pergunte ao atendente qual tem hoje',  1100, false, false, 10)
) as v(category, name, description, price_cents, is_alcoholic, is_featured, sort_order)
join public.categories c on c.restaurant_id = r.id and c.name = v.category
where r.slug = 'vieiras';

-- ---------------------------------------------------------------------------------------
-- Planta: uma área "Salão" de 1000 x 700
--
--   y=40    [ BALCÃO (60..360) ]                          [ COZINHA (700..940) ]
--   y=190   (1) (2) (3) (4)                    (5)
--   y=340   [ 6 ] [ 7 ]  (8)   (9)                         [ BANHEIROS ]
--   y=450                                       (10)         (860..960, 300..460)
--   y=490   (11) [ 12 ]  (13)
--   y=520                          [ 14 ]
--   y=630                       [ ENTRADA ]
-- ---------------------------------------------------------------------------------------
insert into public.floor_areas (restaurant_id, name, width, height, sort_order)
select id, 'Salão', 1000, 700, 0 from public.restaurants where slug = 'vieiras';

insert into public.floor_elements (restaurant_id, area_id, kind, label, x, y, w, h)
select a.restaurant_id, a.id, v.kind::public.floor_element_kind, v.label, v.x, v.y, v.w, v.h
from public.floor_areas a
cross join (values
  ('counter',  'Balcão',    60,  40, 300,  70),
  ('kitchen',  'Cozinha',  700,  40, 240, 110),
  ('restroom', 'Banheiros', 860, 300, 100, 160),
  ('entrance', 'Entrada',  440, 630, 120,  50)
) as v(kind, label, x, y, w, h)
where a.name = 'Salão';

insert into public.tables (restaurant_id, area_id, number, shape, seats, x, y, w, h)
select a.restaurant_id, a.id, v.number, v.shape::public.table_shape, v.seats, v.x, v.y, v.w, v.h
from public.floor_areas a
cross join (values
  ( 1, 'round',   2,  80, 190,  80, 80),
  ( 2, 'round',   2, 230, 190,  80, 80),
  ( 3, 'round',   2, 380, 190,  80, 80),
  ( 4, 'square',  4, 530, 190,  80, 80),
  ( 5, 'square',  4, 700, 230,  80, 80),
  ( 6, 'rect',    6,  80, 340, 140, 80),
  ( 7, 'rect',    6, 290, 340, 140, 80),
  ( 8, 'square',  4, 500, 340,  80, 80),
  ( 9, 'square',  4, 650, 340,  80, 80),
  (10, 'round',   2, 760, 450,  80, 80),
  (11, 'round',   2,  80, 490,  80, 80),
  (12, 'rect',    6, 230, 490, 140, 80),
  (13, 'square',  4, 430, 490,  80, 80),
  (14, 'rect',    6, 580, 520, 140, 80)
) as v(number, shape, seats, x, y, w, h)
where a.name = 'Salão';

-- ---------------------------------------------------------------------------------------
-- Contas de teste: auth.users + auth.identities (provider email) + profiles
-- Padrão dos seeds locais do Supabase. Os campos de token ficam '' (e não nulos), como o GoTrue espera.
-- ---------------------------------------------------------------------------------------
create temporary table seed_usuarios (
  id uuid,
  email text,
  senha text,
  nome text,
  papel public.user_role
);

insert into seed_usuarios (id, email, senha, nome, papel) values
  ('a0000000-0000-4000-8000-000000000001', 'dono@vieiras.test',   'sXr4SKNC8vekEK63', 'Dono Vieiras',    'owner'),
  ('a0000000-0000-4000-8000-000000000002', 'balcao@vieiras.test', 'N4m7Ug7vAf8vepQ5', 'Balcão',          'staff');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt(u.senha, extensions.gen_salt('bf')), now(),
  '{"provider": "email", "providers": ["email"]}'::jsonb,
  jsonb_build_object('full_name', u.nome), now(), now(),
  '', '', '', '', '', '', '', ''
from seed_usuarios u;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(), u.id, u.id::text, 'email',
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true, 'phone_verified', false),
  now(), now(), now()
from seed_usuarios u;

insert into public.profiles (id, restaurant_id, full_name, role, active)
select u.id, r.id, u.nome, u.papel, true
from seed_usuarios u
cross join public.restaurants r
where r.slug = 'vieiras';

drop table seed_usuarios;

-- A auditoria registra a carga inicial como se fosse edição. Começamos o histórico limpo.
delete from public.audit_log;
