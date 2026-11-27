import type { Session } from "./db";

/** Ids fixos do seed.sql */
export const VIEIRAS_ID = "11111111-1111-4111-8111-111111111111";
export const DONO_ID = "a0000000-0000-4000-8000-000000000001";
export const BALCAO_ID = "a0000000-0000-4000-8000-000000000002";

/** Segundo restaurante, criado pelos testes (não existe no seed) */
export const OUTRO_ID = "22222222-2222-4222-8222-222222222222";
export const OUTRO_DONO_ID = "b0000000-0000-4000-8000-000000000001";
export const OUTRO_FUNC_ID = "b0000000-0000-4000-8000-000000000002";

/**
 * Cria o "Outro Bar": restaurante, dono e funcionário (auth + profiles), categoria, bebida,
 * área, mesa, comanda aberta e um pedido. Serve para provar o isolamento entre restaurantes.
 * Usa o superusuário (admin); confirma os dados.
 */
export async function createSecondRestaurant(admin: Session): Promise<void> {
  await admin.exec(`
    insert into public.restaurants (id, name, slug) values ('${OUTRO_ID}', 'Outro Bar', 'outro-bar');

    insert into auth.users (id, aud, role, email) values
      ('${OUTRO_DONO_ID}', 'authenticated', 'authenticated', 'dono@outro.test'),
      ('${OUTRO_FUNC_ID}', 'authenticated', 'authenticated', 'balcao@outro.test');

    insert into public.profiles (id, restaurant_id, full_name, role) values
      ('${OUTRO_DONO_ID}', '${OUTRO_ID}', 'Dono do Outro Bar', 'owner'),
      ('${OUTRO_FUNC_ID}', '${OUTRO_ID}', 'Balcão do Outro Bar', 'staff');

    insert into public.categories (id, restaurant_id, name)
      values ('c0000000-0000-4000-8000-000000000001', '${OUTRO_ID}', 'Cervejas');
    insert into public.products (id, restaurant_id, category_id, name, price_cents)
      values ('d0000000-0000-4000-8000-000000000001', '${OUTRO_ID}',
              'c0000000-0000-4000-8000-000000000001', 'Cerveja do Outro Bar', 1000);
    insert into public.floor_areas (id, restaurant_id, name)
      values ('e0000000-0000-4000-8000-000000000001', '${OUTRO_ID}', 'Salão');
    insert into public.tables (id, restaurant_id, area_id, number, x, y, w, h)
      values ('f0000000-0000-4000-8000-000000000001', '${OUTRO_ID}',
              'e0000000-0000-4000-8000-000000000001', 1, 10, 10, 80, 80);
    insert into public.table_sessions (id, restaurant_id, table_id)
      values ('f1000000-0000-4000-8000-000000000001', '${OUTRO_ID}',
              'f0000000-0000-4000-8000-000000000001');
    insert into public.orders (restaurant_id, daily_number, table_id, session_id, idempotency_key, total_cents)
      values ('${OUTRO_ID}', 1, 'f0000000-0000-4000-8000-000000000001',
              'f1000000-0000-4000-8000-000000000001', gen_random_uuid(), 1000);

    -- a auditoria registrou esta carga; começamos o histórico limpo, como o seed
    delete from public.audit_log;
  `);
}

/** Abre uma comanda e grava um pedido (com um item) numa mesa do Vieiras. Devolve os ids. */
export async function createVieirasOrder(
  admin: Session,
  tableNumber = 1,
): Promise<{ tableId: string; sessionId: string; orderId: string; productId: string }> {
  const table = await admin.first<{ id: string }>(
    "select id from public.tables where restaurant_id = $1 and number = $2",
    [VIEIRAS_ID, tableNumber],
  );
  const product = await admin.first<{ id: string; price_cents: number }>(
    "select id, price_cents from public.products where restaurant_id = $1 and name = 'Brahma 600 ml'",
    [VIEIRAS_ID],
  );
  const session = await admin.first<{ id: string }>(
    "insert into public.table_sessions (restaurant_id, table_id) values ($1, $2) returning id",
    [VIEIRAS_ID, table!.id],
  );
  const order = await admin.first<{ id: string }>(
    `insert into public.orders (restaurant_id, daily_number, table_id, session_id, idempotency_key, total_cents)
     values ($1, 1, $2, $3, gen_random_uuid(), $4) returning id`,
    [VIEIRAS_ID, table!.id, session!.id, product!.price_cents * 2],
  );
  await admin.exec(`
    insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
    values ('${VIEIRAS_ID}', '${order!.id}', '${product!.id}', 'Brahma 600 ml', ${product!.price_cents}, 2)
  `);
  return { tableId: table!.id, sessionId: session!.id, orderId: order!.id, productId: product!.id };
}
