-- VieirasQR, etapa 2, checkpoint 1 (4 de 4): leitura do cardápio público pelo servidor do site.
--
-- DECISÃO: duas funções, porque as duas metades têm "prazos de validade" diferentes.
--
--   get_table_by_token(token)   VIVO, uma consulta por visita, nunca em cache. Diz de qual mesa e
--                               restaurante é o token e se o restaurante aceita pedidos AGORA
--                               (interruptor, pausa, horário, batimento do painel dos últimos
--                               2 min). Esse estado muda com o relógio sem ninguém editar nada,
--                               então não dá para invalidar cache por etiqueta.
--   get_menu(restaurant_id)     CACHEÁVEL. Nome, aviso, taxa de serviço, categorias e bebidas.
--                               Só muda quando alguém na equipe edita (e a ação de servidor
--                               correspondente chama updateTag da etiqueta do restaurante). A
--                               próxima etapa envolve esta chamada em 'use cache' + cacheTag.
--
-- Uma terceira função só para o estado de aceitação ("get_ordering_status") NÃO foi criada: o
-- estado já vem em get_table_by_token, que é a consulta que a página faz de qualquer jeito. Menos
-- uma ida ao banco por visita e menos uma função exposta. A regra mora em
-- private.ordering_state, a mesma que place_order usa, então cardápio e pedido não divergem.
--
-- Contrato de retorno e de erro: o mesmo da migração anterior ({"ok": true, ...} ou
-- {"ok": false, "code": ...}). Só service_role executa.

-- ---------------------------------------------------------------------------------------
-- get_table_by_token
--   Sucesso: {"ok": true, "restaurant_id", "restaurant_name", "table_number",
--             "ordering": {"accepting": true}
--                       | {"accepting": false, "reason": "desligado" | "pausado" |
--                          "fora_do_horario" | "painel_offline" | "mesa_bloqueada",
--                          "paused_until"?, "next_open_at"?}}
--   Recusa:  {"ok": false, "code": "mesa_invalida", "reason": "nao_encontrada" | "inativa"}
--
--   Mesa bloqueada para pedidos ainda mostra o cardápio, com ordering.reason = "mesa_bloqueada"
--   (a tela trata como "peça direto com o atendente"). A recusa de verdade fica com place_order,
--   que responde mesa_invalida/bloqueada. Quando o restaurante está fechado E a mesa bloqueada,
--   vale o motivo do restaurante.
-- ---------------------------------------------------------------------------------------
create function public.get_table_by_token(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_restaurant_name text;
  v_table_number integer;
  v_active boolean;
  v_blocked boolean;
  v_state jsonb;
begin
  if p_token is null or p_token !~ '^[A-HJ-NP-Za-km-np-z2-9]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;

  select t.restaurant_id, r.name, t.number, t.active, t.ordering_blocked
  into v_restaurant_id, v_restaurant_name, v_table_number, v_active, v_blocked
  from public.tables t
  join public.restaurants r on r.id = t.restaurant_id
  where t.qr_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'nao_encontrada');
  end if;
  if not v_active then
    return jsonb_build_object('ok', false, 'code', 'mesa_invalida', 'reason', 'inativa');
  end if;

  v_state := private.ordering_state(v_restaurant_id, clock_timestamp());
  if v_blocked and (v_state ->> 'accepting')::boolean then
    v_state := jsonb_build_object('accepting', false, 'reason', 'mesa_bloqueada');
  end if;

  return jsonb_build_object(
    'ok', true,
    'restaurant_id', v_restaurant_id,
    'restaurant_name', v_restaurant_name,
    'table_number', v_table_number,
    'ordering', v_state
  );
end;
$$;

revoke all on function public.get_table_by_token(text) from public, anon, authenticated;
grant execute on function public.get_table_by_token(text) to service_role;

-- ---------------------------------------------------------------------------------------
-- get_menu
--   Só dados que o cliente pode ver: nada de horário, pausa, batimento do painel, e-mail ou
--   ids que não sejam os da própria bebida e categoria.
--   Categorias: só as ativas que tenham ao menos uma bebida não arquivada, por sort_order e nome.
--   Bebidas: não arquivadas, INCLUSIVE as esgotadas (is_available = false), por sort_order e nome.
--   Aviso ("notice"): só aparece com notice_active ligado e texto não vazio; senão é nulo.
--   Sucesso: {"ok": true,
--             "restaurant": {"id", "name", "logo_path", "accent_color", "notice",
--                            "service_fee_percent"},
--             "categories": [{"id", "name", "icon", "sort_order",
--                             "products": [{"id", "name", "description", "price_cents",
--                                           "image_thumb_path", "image_full_path",
--                                           "image_credit", "image_source_url",
--                                           "is_available", "is_alcoholic", "is_featured",
--                                           "sort_order"}]}]}
--   Recusa:  {"ok": false, "code": "nao_encontrado"}
-- ---------------------------------------------------------------------------------------
create function public.get_menu(p_restaurant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'ok', true,
    'restaurant', jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'logo_path', r.logo_path,
      'accent_color', r.accent_color,
      'notice', case
        when r.notice_active and btrim(coalesce(r.notice_text, '')) <> '' then r.notice_text
        else null
      end,
      'service_fee_percent', r.service_fee_percent
    ),
    'categories', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'icon', c.icon,
          'sort_order', c.sort_order,
          'products', (
            select jsonb_agg(
              jsonb_build_object(
                'id', p.id,
                'name', p.name,
                'description', p.description,
                'price_cents', p.price_cents,
                'image_thumb_path', p.image_thumb_path,
                'image_full_path', p.image_full_path,
                'image_credit', p.image_credit,
                'image_source_url', p.image_source_url,
                'is_available', p.is_available,
                'is_alcoholic', p.is_alcoholic,
                'is_featured', p.is_featured,
                'sort_order', p.sort_order
              )
              order by p.sort_order, p.name, p.id
            )
            from public.products p
            where p.category_id = c.id and p.restaurant_id = c.restaurant_id and p.archived_at is null
          )
        )
        order by c.sort_order, c.name, c.id
      )
      from public.categories c
      where c.restaurant_id = r.id
        and c.active
        and exists (
          select 1 from public.products p
          where p.category_id = c.id and p.restaurant_id = c.restaurant_id and p.archived_at is null
        )
    ), '[]'::jsonb)
  )
  into v_result
  from public.restaurants r
  where r.id = p_restaurant_id;

  if v_result is null then
    return jsonb_build_object('ok', false, 'code', 'nao_encontrado');
  end if;
  return v_result;
end;
$$;

revoke all on function public.get_menu(uuid) from public, anon, authenticated;
grant execute on function public.get_menu(uuid) to service_role;
