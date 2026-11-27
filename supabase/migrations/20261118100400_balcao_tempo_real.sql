-- VieirasQR, etapa 3, checkpoint 1 (5 de 6): aviso em tempo real para o balcão (seção 11.4).
--
-- DESENHO
--   * Canal PRIVADO por restaurante: tópico  balcao:<restaurant_id>.
--   * Gatilhos AFTER em orders (insert; update de status ou seen_at) e em service_calls (insert;
--     update de status) publicam um aviso no canal com realtime.send (Broadcast a partir do banco).
--   * A mensagem carrega o MÍNIMO e nunca dado do cliente:
--       evento "order_changed"        payload {"op": "insert"|"update", "public_id": "<uuid>"}
--       evento "service_call_changed" payload {"op": "insert"|"update", "id": "<uuid>"}
--     (o Realtime acrescenta um "id" aleatório da mensagem quando o payload não tem "id".)
--     Ao receber, o painel não confia no conteúdo: refaz a leitura com get_panel_snapshot().
--     Por isso mensagem repetida, fora de ordem ou perdida é inofensiva (as camadas 2 e 3 da
--     seção 2.4 cobrem a perdida).
--   * Por que realtime.send e NÃO realtime.broadcast_changes: broadcast_changes manda a LINHA
--     inteira (new e old) como payload, o que levaria client_id, observação e totais para o canal.
--     realtime.send manda só o que montamos aqui.
--   * A publicação NUNCA derruba a gravação: o corpo do gatilho fica num bloco com EXCEPTION
--     WHEN OTHERS que só registra um aviso (sem dado do pedido). Cobre o caso documentado de a
--     publicação falhar quando nenhum cliente se conectou no dia (partição do dia ausente), e
--     qualquer outra falha (schema realtime fora do ar, política, disco).
--   * Segurança do canal: política de SELECT em realtime.messages, só para funcionário ATIVO do
--     restaurante do tópico. Não há política de INSERT: nenhum cliente consegue publicar, só o
--     banco (gatilhos, que rodam como dono). Não há política para anon.
--     NÃO se executa ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY: já vem ligado
--     (a tentativa dá erro 42501 de "must be owner").
--   * Versão mínima do cliente: @supabase/supabase-js 2.43 ou mais novo para canal privado
--     (config.private + realtime.setAuth()); o projeto usa 2.119.0.
--
-- ORDEM: esta migração precisa que o schema realtime exista (o Supabase local e o hospedado o
-- criam antes das migrações do projeto; no PGlite o shim de testes o imita).

-- ---------------------------------------------------------------------------------------
-- Gatilho que publica
-- ---------------------------------------------------------------------------------------
create function private.notify_balcao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_table_name = 'orders' then
      perform realtime.send(
        jsonb_build_object('op', lower(tg_op), 'public_id', new.public_id),
        'order_changed',
        'balcao:' || new.restaurant_id::text,
        true);
    else
      perform realtime.send(
        jsonb_build_object('op', lower(tg_op), 'id', new.id),
        'service_call_changed',
        'balcao:' || new.restaurant_id::text,
        true);
    end if;
  exception when others then
    -- O aviso é só um atalho: o pedido já está gravado e a rebusca o encontra.
    raise warning 'balcao: nao foi possivel publicar o aviso em tempo real (sqlstate %)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function private.notify_balcao() from public;

create trigger notify_balcao_insert
  after insert on public.orders
  for each row execute function private.notify_balcao();

create trigger notify_balcao_update
  after update of status, seen_at on public.orders
  for each row
  when (old.status is distinct from new.status or old.seen_at is distinct from new.seen_at)
  execute function private.notify_balcao();

create trigger notify_balcao_insert
  after insert on public.service_calls
  for each row execute function private.notify_balcao();

create trigger notify_balcao_update
  after update of status on public.service_calls
  for each row
  when (old.status is distinct from new.status)
  execute function private.notify_balcao();

-- ---------------------------------------------------------------------------------------
-- Quem pode RECEBER no tópico balcao:<restaurant_id>
-- O tópico é validado por expressão regular ANTES do cast para uuid (CASE garante a ordem), então
-- um tópico malformado devolve falso em vez de erro.
-- ---------------------------------------------------------------------------------------
create function private.can_receive_balcao(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_topic ~ '^balcao:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_staff(substr(p_topic, 8)::uuid)
    else false
  end;
$$;

revoke all on function private.can_receive_balcao(text) from public;
grant execute on function private.can_receive_balcao(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- Política de leitura (receber) em realtime.messages
-- realtime.topic() é o tópico que o cliente está assinando; realtime.messages.extension separa
-- broadcast de presence (só broadcast é permitido).
-- ---------------------------------------------------------------------------------------
drop policy if exists "equipe recebe os avisos do balcao do proprio restaurante" on realtime.messages;
create policy "equipe recebe os avisos do balcao do proprio restaurante"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select private.can_receive_balcao((select realtime.topic())))
  );
