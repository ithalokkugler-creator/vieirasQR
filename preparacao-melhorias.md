# Preparação de Melhorias: VieirasQR (Ciclo 2)

Documento de planejamento técnico e de produto para evoluir o **VieirasQR** preservando a segurança em camadas, a compatibilidade com a prévia local sem Docker (`scripts/previa/`), o orçamento de JavaScript do cliente (≤ 30 KB gzip) e a suíte completa de testes.

- **Status:** Planejamento revisado e fechado com todas as decisões do dono — **nenhuma alteração de código foi aplicada ainda**.
- **Base analisada:** Next.js `16.4.6` (`cacheComponents`, `proxy.ts`), React `19.3`, Supabase (Postgres, Auth, Realtime, Storage) + PGlite na prévia local.
- **Escopo:** Requisitos **1 a 7**, decisões aprovadas pelo dono (incluindo botão de atendimento do dono no balcão e **Fichas por celular na mesma mesa** integradas ao cliente, ao balcão, às estatísticas `/dono` e ao CSV).

---

## Sumário

1. [Decisões fechadas e mapa das melhorias](#1-decisões-fechadas-e-mapa-das-melhorias)
2. [Diagnóstico do sistema atual (onde nasce cada comportamento)](#2-diagnóstico-do-sistema-atual-onde-nasce-cada-comportamento)
3. [Projeto detalhado por melhoria](#3-projeto-detalhado-por-melhoria)
   - [3.1 Permissões do cardápio e delegação temporária (Requisitos 1 e 4)](#31-permissões-do-cardápio-e-delegação-temporária-requisitos-1-e-4)
   - [3.2 Redesign do HUD do balcão (Requisito 2)](#32-redesign-do-hud-do-balcão-requisito-2)
   - [3.3 Dono independente do turno + botão "Atender como balcão" (Requisito 3)](#33-dono-independente-do-turno--botão-atender-como-balcão-requisito-3)
   - [3.4 Simplificação da tela pós-pedido do cliente (Requisito 6)](#34-simplificação-da-tela-pós-pedido-do-cliente-requisito-6)
   - [3.5 Fichas por celular na mesma mesa, Comanda do cliente, Item faltando e Edição pela equipe (Requisito 7 + Estatísticas)](#35-fichas-por-celular-na-mesma-mesa-comanda-do-cliente-item-faltando-e-edição-pela-equipe-requisito-7--estatísticas)
   - [3.6 Análise de frontend e melhorias de qualidade de vida — QoL (Requisito 5)](#36-análise-de-frontend-e-melhorias-de-qualidade-de-vida--qol-requisito-5)
4. [Plano de migrações SQL e compatibilidade com a prévia local](#4-plano-de-migrações-sql-e-compatibilidade-com-a-prévia-local)
5. [Roteiro de implementação em fases](#5-roteiro-de-implementação-em-fases)
6. [Impacto na suíte de testes e novos cenários](#6-impacto-na-suíte-de-testes-e-novos-cenários)

---

## 1. Decisões fechadas e mapa das melhorias

### Decisões confirmadas pelo dono

1. **Botão "Esgotados" no balcão:** permanece sempre liberado para funcionários (`staff`) marcarem/desmarcarem disponibilidade de bebidas na hora; a aba **Cardápio** e todas as modificações estruturais (criar/editar/ordenar/arquivar bebidas e categorias, preços, fotos e aviso) ficam bloqueadas por padrão para `staff`.
2. **Delegação temporária pelo dono:** tanto **Cardápio** quanto **Mesas e QR** podem ser liberados para o balcão com opções de prazo (`1 h`, `4 h`, `Até eu desligar`) e revogação imediata.
3. **Dono no balcão:** o dono entra direto em todas as telas **sem** tela S0 ("Iniciar turno") e **sem** deixar o balcão online para os clientes por estar apenas conectado/vendo o sistema; caso o dono queira de fato assumir o atendimento do balcão naquele aparelho, existe um botão explícito **"Atender como balcão neste aparelho"** (com opção **"Parar de atender"**).
4. **Layout do HUD:** confirmado em `[ 11:31 ] | [ Esgotados 0 ] [ Pausar ] [ Som* ] | [ ● Conectado ] [ ☀ ] [ Sair ]`.
5. **Fichas por celular na mesma mesa:** dentro de uma mesma mesa (`table_sessions`), pedidos vindos de celulares diferentes são separados automaticamente em **fichas individuais (`Ficha 1`, `Ficha 2`, ...)**, permitindo:
   - o cliente ver **sua própria ficha** (e opcionalmente o total da mesa);
   - o balcão enxergar em cada pedido, chamado, alerta de falta e na comanda da mesa qual ficha pediu, fechar uma ficha individualmente ou a mesa toda, renomear ou juntar fichas;
   - o dono ver métricas por ficha nas **Estatísticas (`/dono`)** e na **planilha CSV (`/dono/exportar`)**.

### Mapa geral de impacto

| #     | Melhoria                                                                                    | Camadas impactadas                                                                                                                                             | Mudança central                                                                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1** | Cardápio bloqueado para funcionários                                                        | Banco (RLS, triggers, RPCs, Storage), `proxy.ts`, Server Actions, Nav                                                                                          | Bloqueio estrutural por padrão para `staff`, mantendo folha `Esgotados` (`is_available`) liberada                                                                                                                                          |
| **2** | HUD com horário à esquerda e "Conectado" à direita                                          | `BarraBalcao`, `PanelHeader`, testes de layout 1280/1366 px                                                                                                    | Relógio ancorado à esquerda do bloco de utilidades e `● Conectado` à direita                                                                                                                                                               |
| **3** | Dono fora do turno + botão de atender o balcão                                              | `record_panel_heartbeat`, `get_panel_snapshot`, `PainelProvider`, `CascaBalcao`, `TelaTurno`, `/entrar`                                                        | Dono entra direto sem S0 e sem heartbeat automático; botão explícito ativa modo balcão (`p_as_counter = true`)                                                                                                                             |
| **4** | Liberação temporária de Cardápio e Mesas/QR                                                 | `restaurants` (flags + expiração), helpers SQL, `proxy.ts`, `BarraBalcao`, `/dono/equipe`                                                                      | Controles de prazo (`1 h`, `4 h`, `Até eu desligar`) + revogação com efeito instantâneo via Realtime                                                                                                                                       |
| **5** | Melhorias de QoL no frontend (equipe e cliente)                                             | Balcão (`TelaPedidos`, `DetalhePedido`, `TelaMesas`, `TelaHistorico`, `BarraBalcao`), Dono e Cliente                                                           | Pacote priorizado (esgotar ao recusar, desfazer no toast, filtros de mesas, chips de observação, repetir pedido etc.)                                                                                                                      |
| **6** | Tela pós-pedido simples ("Pedido enviado")                                                  | `ConferirPedido`, `/m/[token]/acompanhar/[id]`, remoção de `FaixaAndamento` e polling                                                                          | Check grande animado + frase + botão grande **"FAZER OUTRO PEDIDO"**; fim da timeline, do polling e do cancelamento pelo cliente                                                                                                           |
| **7** | Fichas por celular + Comanda do cliente + Item faltando + Edição pela equipe + Estatísticas | Novas tabelas `session_tabs` e `missing_item_reports`, RPCs cliente/equipe/stats, `/api/comanda`, `/api/comanda/faltando`, UI Cliente + Balcão + `/dono` + CSV | Comandas individuais (`Ficha 1`, `Ficha 2`...) por celular na mesma mesa, leitura no topo do cardápio, reporte granular por bebida/quantidade, alerta urgente no balcão, edição auditada pela equipe e métricas por ficha nas estatísticas |

### Princípios arquiteturais preservados do VieirasQR

1. **Defesa em profundidade em 3 camadas:** toda restrição vale simultaneamente no **Proxy** (`src/proxy.ts`), na **Página / Server Action / Route Handler** e no **Postgres** (RLS, `SECURITY DEFINER`, triggers e Storage policies).
2. **Cliente sem login (`anon` zero):** o celular do cliente continua sem cadastro nem sessão Supabase; todas as leituras/escritas passam por rotas `/api/*` com `service_role` e RPCs `SECURITY DEFINER` validadas por `qr_token` + `client_id`.
3. **Privacidade / LGPD:** nenhum `client_id` bruto (UUID do aparelho) é exposto no painel do balcão, em telas públicas ou na planilha CSV — a interface e o CSV usam apenas `Ficha 1`, `Ficha 2` (e apelido opcional da sessão).
4. **Realtime como aviso, snapshot como verdade:** o canal privado `balcao:<restaurant_id>` continua mandando payloads mínimos; qualquer mudança dispara rebusca de `get_panel_snapshot()`.
5. **Paridade total com `npm run previa`:** toda consulta nova usa RPC ou `SELECT` plano sem recursos embutidos (`tabela(col)`), garantindo funcionamento idêntico no PostgREST simulado (`scripts/previa/postgrest.mts`) e no PGlite.
6. **Orçamento de JS do cliente:** manter a meta de **≤ 30 KB gzip** de código próprio nas rotas `/m/[token]` (`npm run medir:cliente`).

---

## 2. Diagnóstico do sistema atual (onde nasce cada comportamento)

1. **Cardápio liberado para todo `staff`:**
   - **Banco:** `20261117120200_rls_e_permissoes.sql` dá `INSERT`/`UPDATE` em `categories` e `products` para `private.is_staff(...)`; `20261119100200_gestao_cardapio.sql` confere apenas `private.staff_restaurant_id()` em todas as 11 RPCs; `20261119100100_gestao_fotos_storage.sql` usa `private.is_staff(...)` no bucket `bebidas`.
   - **App:** `src/lib/auth/routes.ts` só inclui `["/dono", "/gestao/mesas", "/gestao/funcionamento"]` em `OWNER_ONLY_PREFIXES`; `src/lib/painel-nav.ts` exibe `"Cardápio"` fixo em `BARRA_ITEMS`; `src/app/(painel)/(equipe)/gestao/actions.ts` exige apenas `requireStaff()`.

2. **HUD com horário solto entre botões:**
   - Em `src/components/balcao/barra-balcao.tsx` (linhas 116–130), o bloco direito (`ml-auto`) renderiza: `BotaoEsgotados` → `BotaoPausa` → `BotaoSom` → `IndicadorDeConexao` → `HoraAgora` → `SeletorTema` → `Olá, nome` → `SignOutButton`.

3. **Dono preso na S0 ("Iniciar turno") e enviando heartbeat:**
   - `src/app/(painel)/(equipe)/layout.tsx` envolve `/balcao/*` e `/gestao/*` em `<PainelProvider>` + `<CascaBalcao>`.
   - `AcoesProvider` (`src/components/balcao/painel-contexto.tsx`, linha 159) inicia `liberado = false` para todos, inclusive `owner`.
   - Se o dono escolhe "Só editar o cardápio", `CascaBalcao` (linha 40) bloqueia `/balcao*` com `<SoComTurno />`. Se ele inicia o turno para olhar o salão, `record_panel_heartbeat()` (`20261118100200_balcao_funcoes.sql`, linha 638) grava `panel_last_seen_at` para `owner`, enganando `private.ordering_state()` e fazendo clientes acharem que o balcão está online.

4. **Tela de acompanhamento complexa + polling constante:**
   - `ConferirPedido` redireciona para `/m/[token]/acompanhar/[id]`, que faz polling a cada 5 s (`GET /api/pedidos/[id]`), mostra timeline de 3 passos, demora de 4 min e botão "Cancelar pedido".
   - `FaixaAndamento` faz polling a cada 10 s no topo do cardápio.

5. **Comanda única por mesa sem separação por celular, sem reporte de falta e sem edição de itens:**
   - `public.orders` já armazena `client_id uuid` (UUID do aparelho gerado em `src/lib/pedidos/client-id.ts`), mas nenhuma tabela ou consulta agrupa pedidos/chamados em fichas por celular dentro de `table_sessions`.
   - `public.service_calls` só tem `('waiter', 'bill')` com índice único `(table_id, kind) where status = 'open'`.
   - `public.stats_report` (`20261120100000_donos_estatisticas.sql`) só calcula ticket por pedido e por comanda de mesa (`session_id`), sem noção de fichas por celular nem métricas de itens faltando.
   - A equipe não tem função para editar/estornar itens individuais de um pedido na comanda/histórico.

---

## 3. Projeto detalhado por melhoria

### 3.1 Permissões do cardápio e delegação temporária (Requisitos 1 e 4)

#### Matriz de permissões alvo

| Funcionalidade / Rota                                                                                                                                       | Dono (`owner`) | Funcionário padrão (`staff`)          | Funcionário com delegação ativa                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------- | -------------------------------------------------- |
| Balcão (`/balcao`, `/balcao/mesas`, `/balcao/historico`)                                                                                                    | Sempre         | Sempre                                | Sempre                                             |
| Marcar bebida **Disponível / Esgotado** (folha `Esgotados` no HUD)                                                                                          | Sempre         | **Sempre** (operação de turno)        | Sempre                                             |
| **Cardápio** (`/gestao/cardapio`, `/gestao/cardapio/imprimir`, criar/editar/ordenar/arquivar bebidas e categorias, preços, fotos no Storage, aviso do topo) | Sempre         | **Bloqueado (403 + oculto na barra)** | **Liberado** enquanto `can_manage_menu` ativo      |
| **Mesas e QR** (`/gestao/mesas`, `/gestao/mesas/qr`, criar mesa, lugares, ativar/desativar, gerar novo QR, imprimir QRs)                                    | Sempre         | **Bloqueado (403 + oculto na barra)** | **Liberado** enquanto `can_manage_tables_qr` ativo |
| **Funcionamento** (`/gestao/funcionamento`: interruptor geral + horários)                                                                                   | Sempre         | **Sempre bloqueado**                  | **Sempre bloqueado**                               |
| **Área do dono** (`/dono`, `/dono/equipe`, `/dono/configuracoes`, `/dono/exportar`)                                                                         | Sempre         | **Sempre bloqueado**                  | **Sempre bloqueado**                               |

#### Modelo de dados (colunas em `public.restaurants`)

Booleano + prazo opcional (avaliado em tempo real contra `clock_timestamp()`, sem depender de `pg_cron` — mesmo padrão de `ordering_paused_until`):

```sql
alter table public.restaurants
  add column staff_can_manage_menu boolean not null default false,
  add column staff_menu_access_until timestamptz,
  add column staff_can_manage_tables_qr boolean not null default false,
  add column staff_tables_qr_access_until timestamptz;

alter table public.restaurants
  add constraint restaurants_staff_menu_until_needs_flag
    check (staff_menu_access_until is null or staff_can_manage_menu),
  add constraint restaurants_staff_tables_qr_until_needs_flag
    check (staff_tables_qr_access_until is null or staff_can_manage_tables_qr);
```

- **Bloqueado (padrão):** `flag = false`, `until = null`.
- **Liberado por tempo (`60 min` / `240 min`):** `flag = true`, `until = clock_timestamp() + make_interval(mins => ...)`. Expira automaticamente!
- **Liberado até desligar:** `flag = true`, `until = null`.

#### Helpers SQL centrais (schema `private`, `SECURITY DEFINER`, `set search_path = ''`)

```sql
create function private.can_manage_menu(rid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.restaurants r on r.id = p.restaurant_id
    where p.id = (select auth.uid())
      and p.restaurant_id = rid
      and p.active
      and (
        p.role = 'owner'
        or (
          r.staff_can_manage_menu
          and (r.staff_menu_access_until is null or r.staff_menu_access_until > clock_timestamp())
        )
      )
  );
$$;

create function private.can_manage_tables_qr(rid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.restaurants r on r.id = p.restaurant_id
    where p.id = (select auth.uid())
      and p.restaurant_id = rid
      and p.active
      and (
        p.role = 'owner'
        or (
          r.staff_can_manage_tables_qr
          and (r.staff_tables_qr_access_until is null or r.staff_tables_qr_access_until > clock_timestamp())
        )
      )
  );
$$;
```

#### Proteção nas 3 camadas

1. **Postgres (RLS + triggers + RPCs + Storage):**
   - `categories`: `INSERT`/`UPDATE` exigem `(select private.can_manage_menu(restaurant_id))` (`DELETE` continua `is_owner`).
   - `products`: `INSERT` exige `(select private.can_manage_menu(restaurant_id))`; `UPDATE` ganha trigger **`private.products_staff_columns_guard()`** que bloqueia (`42501`) qualquer coluna fora de `['is_available', 'updated_at']` quando `auth.uid() is not null and not private.can_manage_menu(old.restaurant_id)`.
   - `storage.objects` (bucket `bebidas`): `private.can_write_drink_photo` e `private.can_manage_drink_photo` trocam `private.is_staff(...)` por `private.can_manage_menu(...)`.
   - `tables`: `INSERT`/`UPDATE` exigem `(select private.can_manage_tables_qr(restaurant_id))` (`DELETE` continua `is_owner`).
   - `restaurants_staff_columns_guard()`: nunca permite `staff` alterar as 4 colunas de delegação; condiciona `notice_text`/`notice_active` a `private.can_manage_menu(old.id)`.
   - **RPCs de cardápio (`20261119100200`):** todas exceto `set_product_available` exigem `private.can_manage_menu(v_rid)` (recusa: `{"ok": false, "code": "acesso_nao_liberado"}`). `set_product_available` continua exigindo só `private.staff_restaurant_id()`.
   - **RPCs de mesas/QR (`20261119100300`):** `create_table`, `update_table_seats`, `set_table_active`, `regenerate_table_token` exigem `private.can_manage_tables_qr(v_rid)`. (`set_ordering_enabled` e `set_opening_hours` continuam estritamente `is_owner`.)
   - **Nova RPC exclusiva do dono:** `public.set_staff_delegation(p_area text, p_enabled boolean, p_duration_minutes integer default null)` (`p_area in ('menu', 'tables_qr')`, `p_duration_minutes in (null, 60, 240)`). Registrada automaticamente em `audit_log` via trigger `audit_restaurants`.
   - **Realtime:** incluir as 4 colunas em `notify_balcao_settings_update` (`settings_changed`) e retornar bloco `permissions` em `get_panel_snapshot()`.

2. **Proxy + Sessão + Server Actions (`src/proxy.ts`, `routes.ts`, `session.ts`, `gestao/actions.ts`):**
   - Dividir rotas em `STRICT_OWNER_PREFIXES` (`/dono`, `/gestao/funcionamento`), `MENU_PREFIXES` (`/gestao/cardapio`) e `TABLES_QR_PREFIXES` (`/gestao/mesas`).
   - No `proxy.ts`, quando `staff` acessa rota delegável, conferir a flag + prazo em `restaurants` (consulta plana compatível com `postgrest.mts`) e devolver `403` se bloqueado/expirado.
   - Em `session-state.ts` / `session.ts`, carregar as 4 colunas em `SessionRestaurant` (zero query adicional!) e expor `requireMenuAccess()` e `requireTablesQrAccess()`.
   - Em `gestao/actions.ts`, substituir `dono?: boolean` por `escopo: "staff" | "menu" | "tables_qr" | "owner"`.

3. **UI de controle do dono e barra dinâmica do funcionário:**
   - Em **`/dono/equipe`** (com atalho cruzado em `/dono/configuracoes`), seção **"Permissões temporárias do balcão"** com 2 cartões independentes (_Edição do cardápio_ e _Mesas e QR codes_):
     - Bloqueado → botões `Liberar 1 h` · `Liberar 4 h` · `Liberar até eu desligar`.
     - Liberado → selo com horário de expiração (_"Liberado até 16:30"_ ou _"Liberado até você desligar"_) + botão `Bloquear agora`.
   - Em **`BarraBalcao`**: abas `Cardápio` e `Mesas e QR` aparecem/desaparecem **em tempo real** para o `staff` via `snapshot.permissions`. Se o acesso expirar ou for revogado com a tela aberta, a página trava os botões e mostra aviso com atalho "Voltar aos pedidos".

---

### 3.2 Redesign do HUD do balcão (Requisito 2)

#### Layout confirmado (`src/components/balcao/barra-balcao.tsx`)

```text
[ Restaurante (2xl) ]  [ Pedidos ] [ Mesas ] [ Cardápio* ] [ Histórico ] [ Mais ▾ ]  ···  [ 11:31 ] | [ Esgotados 0 ] [ Pausar ] [ Som* ] | [ ● Conectado ] [ ☀ ] [ Sair ]
```

- **Relógio (`HoraAgora`) à esquerda do bloco de utilidades:** em pílula limpa (`inline-flex min-h-btn items-center rounded-control bg-surface-2 px-2.5 text-item font-bold text-fg tabular-nums`) seguida de separador vertical sutil (`hidden sm:block h-6 w-px bg-line`).
- **Controles operacionais no centro do bloco:** `BotaoEsgotados`, `BotaoPausa`, `BotaoSom` (este último exibido apenas quando o turno/modo balcão está ativo neste aparelho).
- **`IndicadorDeConexao` ("● Conectado") à direita:** separado por divisor sutil antes de `SeletorTema` e `SignOutButton`.
- **Garantia de 1 única linha em 1280×720 e 1366×768:** validada no pior caso (dono + pedidos novos + pausado + som ativo/silenciado + `Mais ▾`) e coberta pelos testes visuais E2E.
- **Alinhamento em `/dono/*` (`PanelHeader`):** incluir `SeletorTema` + selo discreto de status do balcão físico (`Balcão online` / `Balcão offline`), mantendo consistência visual com a `BarraBalcao`.

---

### 3.3 Dono independente do turno + botão "Atender como balcão" (Requisito 3)

#### Máquina de estados do Dono vs Funcionário

```mermaid
flowchart LR
    subgraph Funcionario["Funcionário (staff)"]
        F1["Acessa /balcao ou /gestao"] --> S0["Tela S0: Iniciar turno"]
        S0 -->|"Iniciar turno"| FT["Turno ativo: Som + WakeLock + Heartbeat (balcão ONLINE)"]
        S0 -->|"Só editar cardápio (só se liberado)"| FE["Modo edição (sem heartbeat)"]
    end

    subgraph Dono["Dono (owner)"]
        D1["Acessa qualquer rota (/dono, /balcao, /gestao/*)"] --> D2["Entra DIRETO (sem S0)"]
        D2 --> D3["Modo Gestão & Acompanhamento: vê e opera tudo ao vivo · ZERO heartbeat · ZERO som"]
        D3 -->|"Clique explícito: Atender como balcão"| D4["Modo Balcão (owner): Som + WakeLock + Heartbeat (p_as_counter=true)"]
        D4 -->|"Clique: Parar de atender"| D3
    end
```

#### Detalhes técnicos por camada

1. **Banco de dados:**
   - **Nova coluna auxiliar em `public.restaurants`:** `panel_last_seen_by_role public.user_role` (ignorada em `audit_restaurants` junto de `panel_last_seen_at`, para o sistema saber se quem mantém o balcão online é `staff` ou o `owner` em modo balcão explícito).
   - **Atualização de `public.record_panel_heartbeat(p_as_counter boolean default false)`:**
     - Busca `role` e `restaurant_id` em `public.profiles` onde `id = auth.uid() and active`.
     - Se `role = 'staff'`: grava `panel_last_seen_at = v_now, panel_last_seen_by_role = 'staff'` e retorna `{"ok": true, "recorded": true, "server_time": v_now}`.
     - Se `role = 'owner'` e `coalesce(p_as_counter, false) = false`: **NÃO altera `panel_last_seen_at`** e retorna `{"ok": true, "recorded": false, "reason": "owner_not_counter", "server_time": v_now}`.
     - Se `role = 'owner'` e `p_as_counter = true`: grava `panel_last_seen_at = v_now, panel_last_seen_by_role = 'owner'` e retorna `{"ok": true, "recorded": true, "server_time": v_now}`.
     - **Garantia:** mesmo se um bug no frontend disparar heartbeat padrão para o dono, o banco **recusa silenciosamente gravar presença** sem `p_as_counter = true`!
   - **Atualização de `public.get_panel_snapshot()`:**
     - Inclui em `restaurant`:
       - `panel_last_seen_at`
       - `panel_last_seen_by_role`
       - `panel_online`: `r.panel_last_seen_at is not null and r.panel_last_seen_at >= v_now - interval '2 minutes'`
       - `require_live_panel`

2. **Frontend (`PainelProvider`, `CascaBalcao`, `TelaTurno`, `Faixas`, `ResumoDoTurno`):**
   - Para `owner`:
     - `liberado` já inicia `true` — nunca cai na S0 (`TelaTurno`) nem em `<SoComTurno />`.
     - Conexão Realtime + rebusca funcionam normalmente em modo observação/operação, com `turnoIniciado = false` (sem heartbeat, sem áudio, sem WakeLock).
     - Todas as ações do balcão (avançar pedido, recusar, fechar mesa/ficha, lançar pedido, pausar, esgotados, resolver chamados/faltas) continuam 100% funcionais para o dono.
     - **Botão explícito `"Atender como balcão neste aparelho"`:**
       - Aparece no `ResumoDoTurno` (em `/balcao`) **e** na faixa informativa quando `panel_online === false` (_"Balcão físico offline — clientes não podem pedir pelo celular agora."_ + botão **`Atender como balcão`**).
       - Ao clicar, abre folha curta de confirmação (`FolhaAssumirBalcao`): explica que este aparelho passará a ligar o alerta sonoro e liberar o cardápio para pedidos pelo celular, com botão **`Confirmar e ligar som`**.
       - Dentro do clique de confirmação (gesto do usuário exigido pelo navegador!): desbloqueia Web Audio + toca bipe de conferência + ativa WakeLock + liga o batimento enviando `record_panel_heartbeat(p_as_counter => true)`.
       - Enquanto ativo: aparece o botão `Som` no HUD e uma faixa compacta em destaque positivo (`bg-primary-soft text-on-primary-soft`): **`Você está atendendo como balcão neste aparelho`** + botão **`Parar de atender`** (que desliga som, WakeLock e heartbeat sem deslogar nem mandar para S0!).
   - Para `staff`:
     - Mantém tela S0 (`TelaTurno`) obrigatória ao abrir o turno.
     - Na S0, o botão secundário `"Só editar o cardápio (sem receber pedidos)"` **só aparece** se `snapshot?.permissions.can_manage_menu` for `true`.
   - **Login normal (`/entrar` em `src/app/entrar/actions.ts`):**
     - Sem `?next=...`: `owner` vai para `"/dono"`, `staff` vai para `"/balcao"`.

---

### 3.4 Simplificação da tela pós-pedido do cliente (Requisito 6)

#### O que muda

- **Substituição completa da C4 (`src/components/cliente/acompanhar-pedido.tsx`):**
  - Remove a linha do tempo de 3 passos (`Enviado → Preparando → Entregue`), remove `createPoller` (zero polling de 5 s!), remove aviso de demora de 4 min e remove o botão `"Cancelar pedido"`.
  - Renderiza uma tela limpa, centralizada e de resposta imediata:
    1. Círculo verde grande (`size-24`, `bg-primary text-on-primary`) com check animado (`animate-draw-check`).
    2. Título: **"Pedido enviado!"**
    3. Mensagem principal: **"Já estamos enviando para a sua mesa."**
    4. Metadado discreto: `Mesa {table_number} · Ficha {tab_number} · Pedido nº {daily_number}` (e aviso curto apenas se houve mudança de preço no instante do envio).
    5. Botão grande primário (`size="xl"`, `fullWidth`): **"FAZER OUTRO PEDIDO"** → `Link href="/m/${token}"`.
    6. Atalhos secundários discretos abaixo: **"Ver minha comanda"** e **"Chamar atendente"`.
- **Remoção de `FaixaAndamento` em `CardapioView`:**
  - Elimina o polling de 10 s no topo do cardápio; no lugar entra o acesso à **Minha comanda** (Requisito 7).
- **Cancelamento pelo cliente desativado:**
  - Rota `POST /api/pedidos/[id]/cancelar` desativada (retorna `410 Gone` ou removida) e RPC `cancel_order_by_client` revogada de `service_role` — garantindo também na API que o cliente nunca modifica o histórico.
- **Compatibilidade com Voltar e F5:**
  - `ConferirPedido` continua navegando via `router.replace('/m/${token}/acompanhar/${result.publicId}')` (que agora renderiza a tela simples, sem expor `status` interno de cozinha), então **F5** mantém o check na tela e **Voltar** do celular retorna direto ao cardápio `/m/[token]`.

---

### 3.5 Fichas por celular na mesma mesa, Comanda do cliente, Item faltando e Edição pela equipe (Requisito 7 + Estatísticas)

Esta é a peça central do ciclo. Abaixo está o desenho completo para que **fichas por celular dentro da mesma mesa** funcionem de forma natural, segura, resiliente a limitações de navegador e plenamente integradas ao **Cliente**, ao **Balcão**, às **Estatísticas (`/dono`)** e ao **CSV**.

---

#### Parte A — Arquitetura de "Fichas por Celular" (`public.session_tabs`)

##### Como funciona na prática

Imagine 3 amigos na **Mesa 12**:

- **Celular A** escaneia o QR e pede 2 Heineken → o banco cria automaticamente a **`Ficha 1`** dentro da comanda aberta da Mesa 12.
- **Celular B** escaneia o mesmo QR da Mesa 12 e pede 1 Caipirinha → o banco cria automaticamente a **`Ficha 2`** dentro da mesma comanda aberta da Mesa 12.
- **Celular A** pede mais 2 Heineken → cai automaticamente na **`Ficha 1`** (mesmo `client_id` + comanda aberta).
- **Garçom** lança 1 Água pelo balcão → pode escolher lançar na `Ficha 1`, na `Ficha 2`, criar uma `+ Nova ficha` manual (para um amigo sem celular!) ou deixar em `Mesa geral (Balcão)`.
- **Celular B** termina mais cedo e pede a conta → o balcão vê **`MESA 12 · Ficha 2 · QUERO A CONTA`**, confere o subtotal exclusivo da Ficha 2 e clica **"Fechar Ficha 2"** — a Mesa 12 e a Ficha 1 continuam abertas normalmente!
- Se todos pagarem juntos no final, o balcão vê o **Total geral da Mesa 12** e clica **"Fechar mesa inteira"** (que encerra todas as fichas abertas de uma vez).

##### Modelagem SQL (`public.session_tabs`)

```sql
create table public.session_tabs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  table_id uuid not null,
  session_id uuid not null,
  tab_number integer not null check (tab_number > 0),
  client_id uuid, -- aparelho que originou a ficha (nulo para fichas criadas manualmente pelo balcão)
  label text check (label is null or (char_length(btrim(label)) between 1 and 24)),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint session_tabs_closed_after_opened check (closed_at is null or closed_at >= opened_at),
  constraint session_tabs_closed_by_needs_closed_at check (closed_by is null or closed_at is not null),
  unique (id, restaurant_id),
  unique (id, session_id, restaurant_id),
  unique (session_id, tab_number),
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  foreign key (session_id, table_id, restaurant_id)
    references public.table_sessions (id, table_id, restaurant_id) on delete restrict,
  foreign key (closed_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict
);

-- Um mesmo aparelho tem no máximo UMA ficha aberta por comanda da mesa.
-- Se a ficha dele foi fechada/paga e ele pedir de novo depois, abre uma nova ficha limpa.
create unique index session_tabs_one_open_per_client
  on public.session_tabs (session_id, client_id)
  where closed_at is null and client_id is not null;

create index session_tabs_session_idx on public.session_tabs (session_id, tab_number);
create index session_tabs_restaurant_opened_idx on public.session_tabs (restaurant_id, opened_at);
```

##### Vínculo nas tabelas existentes (`orders`, `service_calls`, `missing_item_reports`)

```sql
-- Em public.orders:
alter table public.orders add column tab_id uuid;
alter table public.orders
  add constraint orders_tab_fk
  foreign key (tab_id, session_id, restaurant_id)
  references public.session_tabs (id, session_id, restaurant_id) on delete restrict;
create index orders_tab_idx on public.orders (tab_id) where tab_id is not null;

-- Em public.service_calls:
alter table public.service_calls add column tab_id uuid;
alter table public.service_calls
  add constraint service_calls_tab_fk
  foreign key (tab_id, session_id, restaurant_id)
  references public.session_tabs (id, session_id, restaurant_id) on delete restrict;
```

- **Resolução automática dentro de `private.create_order_core` (já sob `pg_advisory_xact_lock` do restaurante!):**
  - Quando `p_source = 'qr'` e `p_client_id is not null`:
    1. Procura ficha aberta (`closed_at is null`) em `session_tabs` para `(v_session_id, p_client_id)`.
    2. Se não existir, calcula `coalesce(max(tab_number), 0) + 1` naquela `v_session_id` e insere a nova ficha (`Ficha 1`, `Ficha 2`, ...).
    3. Grava `orders.tab_id = v_tab_id`.
  - Quando `p_source = 'staff'`: aceita `p_tab_id uuid default null` (se informado, valida que pertence à `v_session_id` aberta e está aberta; se `null`, entra como lançamento geral da mesa/balcão).
  - Quando `p_source = 'test'`: `tab_id = null` (não cria ficha em pedidos de teste).
- **Chamados (`create_service_call`):**
  - Se a mesa tem comanda aberta e o `p_client_id` tem ficha aberta nessa comanda, vincula `service_calls.tab_id = v_tab_id`!
  - Além disso, para **`kind = 'bill'` ("Quero a conta")**, permite 1 chamado de conta aberto **por ficha** (não bloqueia a Ficha 2 de pedir a conta só porque a Ficha 1 já pediu!). Para `kind = 'waiter'`, mantém 1 aberto por mesa (evita spam de vários amigos chamando o mesmo garçom).
    - Índice único ajustado:
      - `(table_id) where status = 'open' and kind = 'waiter'`
      - `(table_id, coalesce(tab_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'open' and kind = 'bill'`
- **Backfill de dados existentes:**
  - A migração cria automaticamente `session_tabs` retroativos para pedidos históricos existentes (`source <> 'test'` agrupados por `(session_id, client_id)` quando `client_id is not null`) e preenche `orders.tab_id`, garantindo que estatísticas passadas e os 30 dias de exemplo já funcionem sem inconsistência!

##### Blindando a identificação do celular (sem login e sem quebrar UX)

Como o cliente não faz login, o `client_id` vive no aparelho. Para que a separação de fichas funcione impecavelmente no mundo real (iPhone, Android, leitores de QR, aba anônima), aplicamos **4 camadas de robustez**:

1. **Persistência dupla no cliente (`src/lib/pedidos/client-id.ts`):**
   - Além de `localStorage` (`vieirasqr:client-id`), espelhar o UUID num cookie first-party leve via `document.cookie` (`vieirasqr_cid=<uuid>; Path=/m; Max-Age=2592000; SameSite=Lax`).
   - **Zero impacto no cache SSR:** o servidor de `/m/[token]` **nunca** lê esse cookie; apenas o JS no navegador lê `localStorage` → fallback cookie → fallback `sessionStorage` → gera novo UUID. Isso melhora a sobrevivência do ID em diferentes webviews móveis.
2. **Identificação humana visível na tela do cliente:**
   - No topo da folha `Minha comanda` e na tela `"Pedido enviado!"`, mostrar em destaque: **`Mesa 12 · Ficha 2`** (com cor neutra/selo claro). Na hora de pagar no caixa, basta falar _"Mesa 12, Ficha 2"_.
3. **Apelido opcional (zero fricção):**
   - **Nunca** pedir nome antes de fazer pedido!
   - Dentro da folha `Minha comanda` (ou pelo próprio funcionário na `Comanda` do balcão), oferecer um botão discreto opcional: `"Colocar nome na ficha"` (ex.: _"João"_ — máx. 24 caracteres), via `POST /api/comanda/apelido` (ou `staff_rename_tab` no balcão). Se ninguém preencher, fica `Ficha 1`, `Ficha 2` naturalmente.
4. **Salvaguarda operacional no balcão — "Juntar fichas" (`staff_merge_tabs`):**
   - Caso uma mesma pessoa abra o QR primeiro no leitor embutido (gerando `Ficha 2`) e depois no Safari normal (gerando `Ficha 3`), o funcionário consegue clicar em **`Juntar fichas`** dentro da `Comanda` da Mesa 12 → transfere atomicamente todos os pedidos, chamados e alertas da ficha origem para a ficha destino (encerrando a ficha origem e gravando em `audit_log`), sem perder nenhum item nem duplicar total!

---

#### Parte B — Comanda/Histórico do Cliente no Topo do Cardápio (Somente Leitura)

1. **Ponto de entrada no começo da página (`/m/[token]`):**
   - Logo abaixo do cabeçalho `TopoMesa` (antes da faixa de categorias), substituir o botão solitário de largura total por um par limpo em grade (`grid grid-cols-2 gap-2`):
     - **`[ 📋 Minha comanda ]`** (se houver itens na ficha ou mesa, exibe selo/resumo compacto: `Minha comanda · R$ 54,00`)
     - **`[ 🔔 Chamar atendente ]`**
   - Tocar em **`Minha comanda`** abre uma **Folha (`Sheet`)** sem sair do cardápio e sem perder a rolagem.
   - A folha carrega sob demanda via **`GET /api/comanda?token=<token>&client_id=<uuid>`** (`cache: "no-store"`, sem polling contínuo — tem botão discreto `"Atualizar"` no topo da folha e também busca uma única vez na abertura do cardápio para preencher o resumo do botão!).
2. **Conteúdo da folha `Minha comanda`:**
   - **Cabeçalho:** `MESA 12 · Ficha 2` (se o aparelho já pediu nesta comanda) + botão opcional discreto `"Adicionar nome"` (apelido) + `"Atualizar"`.
   - **Alternador de visão (quando há outras fichas ou lançamentos do balcão na mesma mesa):**
     - **`Sua ficha (R$ 54,00)`** _(padrão)_: mostra apenas os pedidos da ficha aberta deste celular.
     - **`Toda a mesa (R$ 132,00)`**: mostra um resumo agrupado por ficha (`Ficha 1 · R$ 78,00`, `Ficha 2 (você) · R$ 54,00`, `Lançados pelo atendente · R$ 12,00`) — somente leitura, ideal quando a mesa decide rachar ou conferir a conta total!
   - **Cartão de cada pedido (mais recente primeiro):**
     - `Pedido nº 27 · 21:42` + subtotal do pedido (`R$ 78,00`).
     - Se cancelado pelo balcão: riscado com selo **`Cancelado (não entra na conta)`** + motivo.
     - **NÃO expõe** `pending` / `preparing` / `delivered` (respeitando o Requisito 6: cliente não fica vigiando etapas internas do balcão).
     - Lista de bebidas: `4× Heineken 600 ml · R$ 72,00`, `1× Água com gás · R$ 6,00`.
     - Se alguma bebida tem reporte de falta aberto: selo laranja/vermelho claro na linha **`Balcão avisado · 1× faltando`**.
     - Rodapé de cada pedido não cancelado:
       - **`⚠️ Faltou alguma bebida?`** (abre o seletor granular abaixo)
       - **`Pedir de novo`** (joga os itens ainda disponíveis no carrinho e leva para conferir — nunca envia sozinho!)
   - **Rodapé fixo da folha:** Total estimado da ficha (`R$ 54,00 · pagamento no caixa ou com o atendente`) + aviso discreto: _"Para cancelar ou alterar um pedido já enviado, fale com o atendente."_

---

#### Parte C — Sinalização Granular de Item Faltando ("faltou 1 das 4 bebidas")

##### Fluxo UX de 2 toques no celular

```text
┌────────────────────────────────────────────────────────┐
│  Pedido nº 27 · 21:42                        R$ 78,00  │
│  • 4× Heineken 600 ml                        R$ 72,00  │
│  • 1× Água com gás                            R$ 6,00  │
│                                                        │
│  [ ⚠️ Faltou alguma bebida? ]       [ Pedir de novo ]  │
└────────────────────────────────────────────────────────┘
                        │ (toque)
                        ▼
┌────────────────────────────────────────────────────────┐
│  O que faltou no Pedido nº 27?                         │
│  [ Marcar pedido inteiro ]                             │
│                                                        │
│  [✓] Heineken 600 ml                                   │
│      Quantas faltaram?   [ − ]  1  [ + ]   (de 4)      │
│                                                        │
│  [ ] Água com gás                                      │
│                                                        │
│  O que aconteceu?                                      │
│  (•) Ainda não chegou   ( ) Veio errado                │
│                                                        │
│  [         AVISAR O BALCÃO (1 bebida)         ]        │
└────────────────────────────────────────────────────────┘
```

- Se a bebida tem `quantity === 1`, basta marcar a caixa (sem stepper desnecessário).
- Se a bebida tem `quantity > 1`, ao marcar aparece o stepper `Quantas faltaram? [ - 1 + ] (de 4)` já iniciando em `1`.
- Se o pedido foi enviado há menos de 2 minutos (`server_time - created_at < 120s`), exibe um aviso suave acima do formulário (_"Este pedido foi enviado há menos de 2 min — as bebidas podem já estar a caminho."_), ainda permitindo avisar caso parte do pedido já tenha chegado.
- Após o envio, o item fica marcado com **`Balcão avisado · 1× faltando`** e bloqueado contra reenvio duplicado até ser resolvido pelo balcão.

##### Modelagem SQL (`public.missing_item_reports`)

```sql
create type public.missing_item_reason as enum ('missing', 'wrong_item');
create type public.missing_item_status as enum ('open', 'resolved');

create table public.missing_item_reports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete restrict,
  table_id uuid not null,
  session_id uuid not null,
  tab_id uuid,
  order_id uuid not null,
  order_item_id uuid not null,
  missing_quantity integer not null check (missing_quantity between 1 and 20),
  reason public.missing_item_reason not null default 'missing',
  note text check (note is null or char_length(note) <= 100),
  status public.missing_item_status not null default 'open',
  client_id uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  updated_at timestamptz not null default now(),
  constraint missing_item_reports_resolved_at_matches_status
    check ((status = 'resolved') = (resolved_at is not null)),
  constraint missing_item_reports_resolved_by_needs_resolved_at
    check (resolved_by is null or resolved_at is not null),
  foreign key (table_id, restaurant_id)
    references public.tables (id, restaurant_id) on delete restrict,
  foreign key (session_id, table_id, restaurant_id)
    references public.table_sessions (id, table_id, restaurant_id) on delete restrict,
  foreign key (tab_id, session_id, restaurant_id)
    references public.session_tabs (id, session_id, restaurant_id) on delete restrict,
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete cascade,
  foreign key (order_item_id, restaurant_id)
    references public.order_items (id, restaurant_id) on delete cascade,
  foreign key (resolved_by, restaurant_id)
    references public.profiles (id, restaurant_id) on delete restrict
);

-- Anti-duplicidade atômica: no máximo 1 alerta aberto por item de pedido
create unique index missing_item_reports_one_open_per_item
  on public.missing_item_reports (order_item_id)
  where status = 'open';

create index missing_item_reports_open_idx
  on public.missing_item_reports (restaurant_id, created_at)
  where status = 'open';
create index missing_item_reports_session_idx
  on public.missing_item_reports (session_id);
create index missing_item_reports_restaurant_created_idx
  on public.missing_item_reports (restaurant_id, created_at);
```

- **RLS + Realtime:** RLS ligada (`anon`: nada; `authenticated`: `SELECT` para `is_staff`; escritas apenas por RPC). Trigger `notify_balcao_missing_item` publica evento `"missing_item_changed"` no canal privado `balcao:<restaurant_id>`.
- **RPC do cliente (`service_role`):** `public.report_missing_items(p_token, p_client_id, p_order_public_id, p_items, p_reason, p_note)` via **`POST /api/comanda/faltando`** — valida mesa ativa, comanda aberta, ficha aberta (se o pedido pertencer a uma ficha, ela não pode já estar fechada!), pedido não cancelado, `missing_quantity <= order_item.quantity`, limite de 10 avisos por mesa em 10 min e `on conflict do nothing` idempotente.
- **RPC da equipe (`authenticated`):** `public.resolve_missing_item_report(p_report_id)` via `resolverFaltaItemAction`.

---

#### Parte D — Como Fichas, Alertas de Falta e Edição de Histórico funcionam no Balcão

1. **Fila de pedidos (`TelaPedidos`, `CartaoFila`, `DetalhePedido`, `CartaoChamado`, `CartaoFaltaItem`):**
   - **Bloco prioritário no topo da fila:** **`ITENS FALTANDO (N)`**, exibindo `CartaoFaltaItem` com destaque vermelho (`bg-danger text-on-danger`):
     - **`MESA 12 · Ficha 2 · FALTOU BEBIDA`** _(ou `VEIO ERRADO`)_
     - **`1× Heineken 600 ml`** _(de 4 pedidas · Pedido nº 27 · há 1 min)_
     - Botões: **`Resolvido`** (1 clique) e **`Abrir mesa`**.
   - **Chamados (`CartaoChamado`):** se `tab_number` estiver preenchido, mostra **`MESA 12 · Ficha 2 · QUERO A CONTA`** (com apelido se houver!).
   - **Pedidos (`CartaoFila` e `DetalhePedido`):** mostram o selo da ficha logo ao lado da mesa (`MESA 12 · Ficha 2`, ou `Ficha 2 · João`, ou `Balcão`).
   - **Som e badge:** `missing_reports` disparam som imediato no motor de áudio (`deteccao.ts` / `som.ts`) e entram na contagem do badge **`Pedidos [N]`** da barra.

2. **Tela de Mesas (`TelaMesas` e `Comanda`):**
   - `CartaoDaMesa`: mostra quantas fichas estão abertas na mesa (`2 fichas · R$ 132,00 (estimado)`) e destaca prioridade máxima se houver alerta de item faltando ou chamado.
   - `Comanda` (painel lateral direito da mesa):
     - **Topo:** `MESA 12` · Total geral estimado de todas as fichas abertas (`R$ 132,00`) + botão **`Fechar mesa inteira`**.
     - **Alertas abertos** (faltas e chamados) logo no topo.
     - **Seções por Ficha** (cada ficha aberta como um bloco claro, mais eventual bloco _"Lançados no balcão"_):
       - Cabeçalho da ficha: **`Ficha 1`** _(apelido opcional com botão "Renomear")_ · **`Subtotal: R$ 78,00`** · botão **`Fechar Ficha 1`** (`close_table_tab`).
       - Pedidos daquela ficha (abertos + entregues/cancelados), cada pedido não cancelado com botão **`Editar pedido`**.
       - Fichas já fechadas dentro da mesma comanda ficam recolhidas em um `<details>` discreto (_"1 ficha já paga/fechada · R$ 46,00"_), para conferência sem poluir a tela!
     - **Ações da comanda:**
       - **`Lançar pedido`** (com seletor de destino no topo da folha: `Mesa geral (sem ficha)` | `Ficha 1` | `Ficha 2` | `+ Nova ficha manual`);
       - **`Juntar fichas`** (exibido quando há ≥ 2 fichas abertas — escolhe origem e destino para unir 2 celulares da mesma pessoa);
       - **`Fechar mesa inteira`** (encerra todas as fichas abertas + a comanda da mesa, resolvendo alertas abertos vinculados);
       - **`Bloquear / Desbloquear pedidos desta mesa`**.

3. **Edição de histórico/comanda exclusivamente pela equipe (`staff_update_order_items`):**
   - Disponível tanto na `Comanda` (`/balcao/mesas`) quanto no `TelaHistorico` (`/balcao/historico`).
   - **RPC `public.staff_update_order_items(p_public_id uuid, p_items jsonb, p_reason text)`** (`authenticated` — equipe ativa):
     - Restrita a pedidos não cancelados (`source <> 'test'`) da **comanda aberta** ou do **dia de operação atual**.
     - Permite ajustar quantidades (`1..20`) ou zerar (`0` = remove o item daquele pedido). Se todos os itens zerarem, marca o pedido inteiro como `cancelled` (`cancelled_by = 'staff'`, `cancel_reason = p_reason`).
     - Recalcula `orders.total_cents` atomicamente com `FOR UPDATE`, resolve alertas `missing_item_reports` do item alterado/removido, **grava registro obrigatório em `public.audit_log`** (`entity = 'order_adjustment'`, `user_id = auth.uid()`, `before`, `after`, `reason`) para proteção antifraude ao dono e publica `order_changed` no Realtime.
   - **Novas RPCs de gestão de fichas (`authenticated`):**
     - `public.close_table_tab(p_tab_id uuid, p_force boolean default false)` — fecha uma ficha individual (recusa com `pedidos_abertos` se houver pedido `pending`/`preparing` nela, salvo `p_force = true`; resolve alertas abertos da ficha).
     - `public.rename_table_tab(p_tab_id uuid, p_label text)` — define/limpa apelido curto (até 24 chars).
     - `public.merge_table_tabs(p_source_tab_id uuid, p_target_tab_id uuid)` — une duas fichas abertas da mesma comanda atomicamente (com auditoria em `audit_log`).
     - `public.create_manual_tab(p_table_id uuid, p_label text default null)` — cria ficha manual na comanda aberta (ou abre comanda) quando um cliente sem celular quer ficha separada.
   - **Nova RPC opcional do cliente (`service_role`):**
     - `public.set_client_tab_label(p_token text, p_client_id uuid, p_label text)` — permite ao próprio celular dar um apelido curto à sua ficha aberta (se quiser).

---

#### Parte E — Integração das Fichas e Faltas nas Estatísticas do Dono (`/dono` e CSV)

Atualizações em `public.stats_report(p_from, p_to)` e `public.stats_export(p_from, p_to)` (`supabase/migrations/20261120100000_donos_estatisticas.sql`), nos contratos Zod (`src/lib/estatisticas/contratos.ts`), na tela `TelaEstatisticas` (`src/components/estatisticas/tela-estatisticas.tsx`) e na planilha (`src/lib/estatisticas/csv.ts`):

1. **Bloco `Ticket médio` (`ticket` em `stats_report`):**
   - Mantém `per_order_cents` (por pedido) e `per_session_cents` (por mesa/comanda) e acrescenta:
     - **`tabs`**: quantidade de fichas individuais (celulares/fichas distintas) com pedido entregue no período;
     - **`per_tab_cents`**: **Ticket médio por ficha (por pessoa/celular)** = `vendas em fichas / nº de fichas`;
     - **`avg_tabs_per_session`**: **Média de fichas por mesa** (ex.: `2,3 fichas/mesa` — mostra quantas pessoas em média pedem na mesma mesa);
     - **`shared_sessions`**: quantidade de comandas de mesa que tiveram **2 ou mais fichas** (e % de mesas compartilhadas).
2. **Bloco `Mesas que mais pedem` (`by_table` em `stats_report`):**
   - Acrescenta `sessions` (visitas/comandas) e `tabs` (total de fichas/celulares que pediram naquela mesa). Na tela `/dono`, cada linha passa a mostrar: `42 pedidos · 18 fichas · R$ 1.240,00`.
3. **Bloco `Chamados e itens faltando` (`calls` + novo campo `missing_reports` em `stats_report`):**
   - Mostra no período: total de alertas de item faltando (`missing`) e veio errado (`wrong_item`), quantos resolvidos, quantos abertos e tempo médio de resolução (`avg_resolve_s`), além das top bebidas mais sinalizadas se houver ocorrências! Isso ajuda o dono a detectar gargalos de entrega.
4. **Planilha CSV (`stats_export` + `src/lib/estatisticas/csv.ts`):**
   - Acrescenta duas colunas sem expor nenhum UUID sensível de celular:
     - **`Comanda`**: identificador curto da visita da mesa (ex.: `#A1B2` — primeiros 6 caracteres do `session_id` ou índice sequencial no dia, permitindo agrupar a mesma visita no Excel);
     - **`Ficha`**: rótulo legível (`Ficha 1`, `Ficha 2 (João)` ou `Balcão` quando sem ficha).
5. **Gerador de dados de exemplo (`scripts/previa/exemplo.mts`):**
   - Atualizar para gerar visitas com **1 a 4 fichas (celulares diferentes)** por mesa e alguns alertas de item faltando resolvidos, para que o dono já veja todas as novas métricas preenchidas na prévia local (`/__previa`).

---

### 3.6 Análise de frontend e melhorias de qualidade de vida — QoL (Requisito 5)

#### A. Melhorias de QoL para Funcionário e Dono

| Prioridade | Tela / Componente                                     | Problema identificado                                                                                                                    | Melhoria proposta                                                                                                                                                                     |
| ---------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0**     | `DetalhePedido` (`detalhe-pedido.tsx`)                | Recusar pedido por `"Bebida acabou"` exige abrir depois a folha `Esgotados` para desativar o item                                        | Na folha `MotivosDeRecusa`, ao escolher **"Bebida acabou"**, oferecer checkboxes das bebidas daquele pedido para **marcar como ESGOTADA no mesmo ato**                                |
| **P0**     | `TelaPedidos` + `AvisoAcao`                           | Ao entregar um pedido, desfazer exige ir até _Histórico_; e o painel direito volta ao resumo exigindo outro clique para o próximo pedido | 1) Toast pós-entrega com botão **"Desfazer"** por 7 s direto na tela de pedidos; 2) Ao concluir um pedido, selecionar automaticamente o próximo pedido aberto da fila (se houver)     |
| **P0**     | `CartaoFila` (`cartao-fila.tsx`)                      | Exibe apenas `"Com observação"`, obrigando a abrir o cartão para ver `"sem gelo"`                                                        | Exibir prévia truncada em 1 linha da observação direto no cartão (`Obs.: sem gelo...`)                                                                                                |
| **P1**     | `EspacoPlanta` (`tela-pedidos.tsx`, `tela-mesas.tsx`) | Placeholder vazio (_"Aqui terá a planta 2D do salão"_) ocupa ~35% da tela de pedidos                                                     | Substituir o espaço ocioso por um **Mapa Rápido de Mesas Ativas** (chips clicáveis das mesas com pedido/chamado/falta + nº de fichas), mantendo o slot pronto para a planta 2D futura |
| **P1**     | `TelaMesas` (`tela-mesas.tsx`)                        | Grade sem filtro nem busca em salões com 20–40 mesas                                                                                     | Barra compacta no topo com busca por número + chips: `Todas`, `Com atenção`, `Ocupadas`, `Livres`                                                                                     |
| **P1**     | `DetalhePedido` / `CartaoFaltaItem` → `TelaMesas`     | Não há atalho direto do pedido/alerta para a comanda da mesa                                                                             | Link direto em `MESA N` abrindo `/balcao/mesas?mesa=N` já com a comanda aberta                                                                                                        |
| **P1**     | `TelaHistorico` (`tela-historico.tsx`)                | Só filtra por mesa; não filtra por status nem mostra tempo de entrega                                                                    | Adicionar chips `Todos`, `Entregues`, `Recusados`, selo `Ficha N` e duração até entrega                                                                                               |
| **P1**     | `PanelHeader` (`/dono/*`)                             | Sem botão de tema claro/escuro e sem status do balcão físico                                                                             | Adicionar `SeletorTema` + indicador discreto `Balcão online` / `Balcão offline`                                                                                                       |
| **P2**     | Teclado no Balcão (`TelaPedidos`)                     | Só suporta `↑`, `↓` e `Enter`                                                                                                            | Adicionar `Esc` (limpa seleção) e `E` (abre Esgotados)                                                                                                                                |

#### B. Melhorias de QoL para o Cliente (`/m/[token]` e `/m/[token]/pedido`)

| Prioridade | Tela / Componente                        | Problema identificado                                                 | Melhoria proposta                                                                                                                                    |
| ---------- | ---------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0**     | `TopoMesa` + `CardapioView`              | Sem acesso à comanda no topo e `Chamar atendente` ocupa largura total | Grade de 2 botões no topo: **`Minha comanda`** (com subtotal da ficha) + **`Chamar atendente`**, economizando altura vertical na 1ª dobra do celular |
| **P0**     | `ConferirPedido` (`conferir-pedido.tsx`) | Digitar observações comuns com uma mão ocupada no bar dá trabalho     | **Chips de 1 toque** acima do textarea (`Sem gelo`, `Com limão`, `Copo extra`, `Bem gelado`)                                                         |
| **P0**     | `ComandaCliente` (nova)                  | Repetir a rodada é a ação mais comum no bar                           | Botão **"Pedir de novo"** em cada pedido do histórico: preenche o carrinho com os itens disponíveis e leva para conferir (sem enviar sozinho)        |
| **P1**     | `CardapioView` (`cardapio-view.tsx`)     | Rolar categorias em cardápios maiores (30+ bebidas) é lento           | **Busca rápida leve** (ativada quando o cardápio tem ≥ 12 itens) + chip `Sem álcool` rodando em memória sobre o `catalog` (< 1 KB gzip)              |
| **P1**     | `ConferirPedido` (`conferir-pedido.tsx`) | Limpar um carrinho com vários itens exige remover um por um           | Link discreto **"Limpar pedido"** no topo da conferência com desfazer                                                                                |

---

## 4. Plano de migrações SQL e compatibilidade com a prévia local

Todas as alterações de banco entram como **3 novas migrações incrementais** em `supabase/migrations/` (sem editar migrações antigas), seguindo as boas práticas do Postgres/Supabase (`set search_path = ''`, `(select auth.uid())`, índices parciais, `REVOKE ALL ... FROM PUBLIC`, `GRANT` explícito):

1. **`20261125100000_delegacao_e_presenca_dono.sql`**
   - Colunas em `public.restaurants`: `staff_can_manage_menu`, `staff_menu_access_until`, `staff_can_manage_tables_qr`, `staff_tables_qr_access_until`, `panel_last_seen_by_role` + CHECKs.
   - Atualiza trigger `audit_restaurants` para ignorar também `panel_last_seen_by_role`.
   - Cria `private.can_manage_menu(uuid)` e `private.can_manage_tables_qr(uuid)`.
   - Cria trigger `private.products_staff_columns_guard()` em `public.products` e atualiza `private.restaurants_staff_columns_guard()`.
   - Atualiza RLS de `categories`, `products`, `tables` e funções do bucket `bebidas` (`storage.objects`).
   - Atualiza RPCs de `gestao_cardapio` (exceto `set_product_available`) e `gestao_mesas` para checar delegação; cria `public.set_staff_delegation(text, boolean, integer)`.
   - Atualiza `public.record_panel_heartbeat(p_as_counter boolean default false)` para só gravar presença do dono quando `p_as_counter = true`.
   - Atualiza `notify_balcao_settings_update` para incluir as 4 colunas de delegação.

2. **`20261125100100_fichas_por_celular.sql`**
   - Cria tabela `public.session_tabs` com FKs compostas, índices parciais (`session_tabs_one_open_per_client`), triggers (`set_updated_at`, `forbid_restaurant_id_change`), RLS (`SELECT` para `is_staff`) e GRANTs explícitos.
   - Adiciona `tab_id` em `public.orders` e `public.service_calls` + FKs compostas e índices; ajusta índice único parcial de `service_calls` para permitir 1 `"Quero a conta"` aberto por ficha.
   - Executa **backfill** seguro de `session_tabs` para pedidos históricos já existentes no banco (`source <> 'test'`, `client_id is not null`).
   - Atualiza `private.create_order_core`, `public.staff_place_order` (aceita `p_tab_id uuid default null`), `private.order_result` (retorna `tab_id` e `tab_number`) e `public.create_service_call` (vincula `tab_id`).
   - Cria RPCs de gestão de fichas: `public.close_table_tab`, `public.rename_table_tab`, `public.merge_table_tabs`, `public.create_manual_tab` (`authenticated`) e `public.set_client_tab_label` (`service_role`).
   - Atualiza `public.close_table_session` e funções de limpeza (`close_idle_sessions`, `close_sessions_at_business_day_rollover`) para fechar todas as `session_tabs` abertas da comanda encerrada.
   - Trigger Realtime em `session_tabs` publicando `'table_session_changed'`.

3. **`20261125100200_comanda_cliente_faltas_e_estatisticas.sql`**
   - Cria ENUMs `public.missing_item_reason`, `public.missing_item_status` e tabela `public.missing_item_reports` (com `tab_id`, FKs compostas, índice único parcial `missing_item_reports_one_open_per_item`, índices parciais de leitura, RLS, GRANTs e trigger Realtime `'missing_item_changed'`).
   - Revoga `public.cancel_order_by_client` de `service_role` (cliente não modifica histórico).
   - Cria RPCs do cliente (`service_role`): `public.get_table_client_history(p_token, p_client_id)` e `public.report_missing_items(...)`.
   - Cria RPCs da equipe (`authenticated`): `public.resolve_missing_item_report(p_report_id)` e `public.staff_update_order_items(p_public_id, p_items, p_reason)` (com auditoria em `audit_log` e broadcast `'order_changed'`).
   - Atualiza `close_table_session`, `close_table_tab` e rotinas de limpeza para encerrar automaticamente `missing_item_reports` abertos da ficha/comanda fechada.
   - Atualiza `public.get_panel_snapshot()` com `panel_online`, `panel_last_seen_at`, `panel_last_seen_by_role`, `permissions`, `missing_reports`, `tabs` por mesa, `tab_id`/`tab_number`/`tab_label` nos pedidos/chamados/histórico, `id` dos itens e `session_id` no histórico.
   - Atualiza `public.stats_report(date, date)` e `public.stats_export(date, date)` com métricas de fichas (`tabs`, `per_tab_cents`, `avg_tabs_per_session`, `shared_sessions`, `by_table[].tabs`), métricas de `missing_reports` e colunas `Comanda` e `Ficha` no CSV.

### Compatibilidade verificada com a prévia local (`scripts/previa/`)

- `banco.mts` aplica automaticamente as 3 novas migrações em ordem alfabética.
- `storage.mts` avalia as novas policies de `storage.objects` (bloqueando upload de foto quando `can_manage_menu = false`).
- `realtime.mts` encaminha automaticamente `missing_item_changed`, `table_session_changed` e `settings_changed`.
- `postgrest.mts` suporta todas as RPCs e as leituras planas de `restaurants` no `proxy.ts` (nenhum recurso embutido `a(b)` é usado!).
- `exemplo.mts` será atualizado para gerar múltiplos celulares/fichas por mesa e alertas de falta resolvidos, enriquecendo o preview de `/dono`.
- Rodar `npm run db:types` após criar as migrações para manter `src/lib/database.types.ts` e `supabase/tests/tipos.test.ts` verdes.

---

## 5. Roteiro de implementação em fases

### Fase 1 — Banco de dados, migrações, tipos e contratos

- Criar as 3 migrações SQL em `supabase/migrations/`.
- Rodar `npm run db:types`.
- Atualizar contratos Zod (`src/lib/balcao/contratos.ts`, `gestao/contratos.ts`, `donos/contratos.ts`, `pedidos/contratos.ts`, `estatisticas/contratos.ts`).
- Atualizar e expandir testes SQL em `supabase/tests/`.
- **Validação:** `npx vitest run supabase/tests/` e `npm run typecheck`.

### Fase 2 — Permissões do cardápio e delegação temporária (Requisitos 1 e 4)

- Atualizar `src/lib/auth/routes.ts`, `src/proxy.ts`, `src/lib/auth/session-state.ts`, `src/lib/auth/session.ts`.
- Atualizar `src/app/(painel)/(equipe)/gestao/actions.ts` e páginas `/gestao/cardapio`, `/gestao/cardapio/imprimir`, `/gestao/mesas`, `/gestao/mesas/qr`.
- Tornar `src/lib/painel-nav.ts` e `BarraBalcao` reativos a `snapshot.permissions`.
- Criar `definirDelegacaoAction` e a seção **"Permissões temporárias do balcão"** em `/dono/equipe` (+ link em `/dono/configuracoes` + banner de liberação ativa).
- **Validação:** `npx vitest run src/proxy.test.ts src/lib/auth src/lib/painel-nav.test.ts src/lib/gestao src/lib/donos`.

### Fase 3 — Dono independente do turno + botão "Atender como balcão" + Redesign do HUD (Requisitos 2 e 3)

- Atualizar `PainelProvider`, `usePainel`, `CascaBalcao`, `TelaTurno`, `Faixas`, `ResumoDoTurno` e `src/app/entrar/actions.ts`:
  - Dono entra direto sem S0 e sem heartbeat automático;
  - Botão explícito **"Atender como balcão neste aparelho"** (com confirmação, áudio, WakeLock e `p_as_counter: true`) + **"Parar de atender"**;
  - S0 do funcionário oculta `"Só editar o cardápio"` se não houver delegação.
- Reorganizar `BarraBalcao` para `[ 11:31 ] | [ Esgotados 0 ] [ Pausar ] [ Som* ] | [ ● Conectado ] [ ☀ ] [ Sair ]` e adicionar `SeletorTema` + status do balcão físico em `PanelHeader`.
- **Validação:** testes unitários do balcão + conferência visual em `1280×720` e `1366×768` (1 linha).

### Fase 4 — Novo fluxo do cliente: confirmação simples + Minha Comanda por Ficha + Item Faltando (Requisitos 6 e 7 — cliente)

- Reforçar persistência do `client_id` em `src/lib/pedidos/client-id.ts` (`localStorage` + fallback cookie `/m` client-side).
- Simplificar `AcompanharPedido` para a tela de check grande + _"Já estamos enviando para a sua mesa."_ + **"FAZER OUTRO PEDIDO"**; remover `FaixaAndamento`, polling contínuo e cancelamento pelo cliente.
- Criar rotas `GET /api/comanda`, `POST /api/comanda/faltando` e `POST /api/comanda/apelido` + handlers em `src/lib/pedidos/handlers.ts`.
- Criar `ComandaCliente` (folha `Sheet` aberta do topo de `CardapioView`, lado a lado com `ChamarAtendente`), com visão padrão **"Sua ficha (`Ficha N`)"**, alternador **"Toda a mesa"**, apelido opcional, fluxo de 2 toques **"Faltou alguma bebida?"** e botão **"Pedir de novo"**.
- **Validação:** `npx vitest run src/lib/pedidos` + `npm run build` + `npm run medir:cliente` (≤ 30 KB gzip).

### Fase 5 — Fichas, alertas de falta e edição de histórico no Balcão (Requisito 7 — equipe)

- Atualizar `deteccao.ts`, `fila.ts`, `mesas.ts`, `contador-barra.ts`, `acoes.ts`, `servico.ts` e `balcao/actions.ts`.
- Criar `CartaoFaltaItem` (topo de `TelaPedidos` e `Comanda`), `FolhaEditarPedido` (em `Comanda` e `TelaHistorico`) e controles de ficha em `Comanda` / `LancarPedido` (`Fechar Ficha N`, `Renomear`, `Juntar fichas`, seletor de ficha no lançamento).
- Exibir badge `Ficha N` (e apelido) em `CartaoFila`, `DetalhePedido`, `CartaoChamado`, `CartaoFaltaItem` e `TelaHistorico`.
- **Validação:** `npx vitest run src/lib/balcao`.

### Fase 6 — Estatísticas por Ficha, CSV e Gerador de Exemplo (Requisito 7 — Dono)

- Atualizar `src/components/estatisticas/tela-estatisticas.tsx` (novo ticket por ficha, média de fichas por mesa, % mesas compartilhadas, contagem de fichas em `Mesas que mais pedem` e bloco de alertas de itens faltando).
- Atualizar `src/lib/estatisticas/csv.ts` adicionando colunas `Comanda` e `Ficha`.
- Atualizar `scripts/previa/exemplo.mts` para gerar múltiplos celulares/fichas por mesa e alertas de falta resolvidos.
- **Validação:** `npx vitest run src/lib/estatisticas scripts/previa/exemplo.test.ts supabase/tests/estatisticas.test.ts`.

### Fase 7 — Melhorias de QoL de Frontend + Regressão Completa (Requisito 5 + QA final)

- Implementar o pacote QoL da Seção 3.6 (checkbox de esgotar ao recusar, toast com Desfazer pós-entrega + auto-seleção do próximo pedido, prévia da observação no `CartaoFila`, mapa rápido de mesas ativas no slot da planta, filtros em `TelaMesas` e `TelaHistorico`, atalho `MESA N` para comanda, chips de observação no `ConferirPedido`, busca rápida no cardápio e "Limpar pedido").
- Rodar toda a validação ponta a ponta:
  - `npm run lint`
  - `npm run typecheck`
  - `npm test`
  - `npm run test:e2e` / `npm run test:previa`
  - `npm run medir:cliente`

---

## 6. Impacto na suíte de testes e novos cenários

### Testes existentes que serão atualizados para refletir as novas regras

| Arquivo de teste                                                           | Expectativa antiga                                                                      | Nova expectativa                                                                                                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supabase/tests/rls.test.ts`                                               | `staff` edita preço, cria bebida e categoria por padrão                                 | `staff` recebe `42501` ao editar preço/criar bebida/categoria por padrão, mas atualiza `is_available`; com `staff_can_manage_menu = true`, passa a editar normalmente |
| `supabase/tests/gestao.test.ts`                                            | `staff` executa todas as 11 RPCs de cardápio; só dono executa mesas/QR                  | `staff` recebe `acesso_nao_liberado` por padrão em cardápio e mesas/QR, e passa quando liberado pelo dono (bloqueando de novo ao expirar o prazo)                     |
| `supabase/tests/balcao.test.ts`                                            | `record_panel_heartbeat()` grava para qualquer membro ativo                             | `staff` grava normalmente; `owner` só grava com `p_as_counter = true` (sem o flag retorna `recorded: false` sem tocar em `panel_last_seen_at`)                        |
| `supabase/tests/estatisticas.test.ts` e `src/lib/estatisticas/csv.test.ts` | Ticket só por pedido e mesa; 11 colunas no CSV                                          | Valida `tabs`, `per_tab_cents`, `avg_tabs_per_session`, `shared_sessions`, `missing_reports` e colunas `Comanda`/`Ficha` no CSV                                       |
| `src/proxy.test.ts` e `src/lib/painel-nav.test.ts`                         | `/gestao/cardapio` livre para todo `staff`; `Cardápio` fixo na barra                    | `/gestao/cardapio` e `/gestao/mesas` respeitam delegação; barra do funcionário oculta `Cardápio` por padrão                                                           |
| `e2e/acompanhamento.spec.ts` e `e2e/cliente.spec.ts`                       | Timeline 3 passos, polling, demora 4 min, faixa de andamento, cancelamento pelo cliente | Tela simples com check grande + _"Fazer outro pedido"_, sem polling/timeline/cancelamento; folha _Minha comanda_ por ficha + reporte granular de item faltando        |
| `e2e/painel.spec.ts`, `e2e/gestao.spec.ts`, `e2e/donos.spec.ts`            | Dono passa pela S0; ordem antiga do HUD; comanda única sem fichas                       | Dono entra direto sem S0 + botão _"Atender como balcão"_; novo HUD em 1 linha a 1280/1366 px; fichas individuais na comanda + edição auditada + delegação temporária  |

### Novos cenários de teste obrigatórios

1. **Delegação e segurança (DB + E2E):**
   - `staff` bloqueado no cardápio (URL 403, Server Action, RPC, RLS direta e Storage upload), mas consegue marcar `Esgotado` pela folha do HUD.
   - Dono libera Cardápio por 1 h → aba aparece ao vivo no painel do funcionário → edita bebida → dono revoga → bloqueado na hora.
   - Dono libera Mesas e QR → funcionário cria mesa e imprime QR → prazo expira → volta a dar 403.
2. **Dono fora da presença + modo balcão explícito (DB + E2E):**
   - Dono entra em `/balcao`, `/gestao/cardapio` e `/gestao/mesas` direto (sem S0) e permanece online → cliente continua vendo pedidos fechados (`painel_offline`) quando não há funcionário em turno.
   - Dono clica em _"Atender como balcão neste aparelho"_ → confirma → som liga, heartbeat com `p_as_counter = true` grava e cliente passa a conseguir enviar pedidos; ao clicar _"Parar de atender"_, heartbeat para.
3. **Fichas por celular na mesma mesa (DB + API + E2E):**
   - Celular A e Celular B escaneiam o QR da Mesa 12 → pedidos caem em `Ficha 1` e `Ficha 2` da mesma comanda.
   - Celular A vê apenas os pedidos da `Ficha 1` na visão padrão (e o total geral da mesa na aba `Toda a mesa`); Celular B pede a conta → balcão vê `MESA 12 · Ficha 2 · QUERO A CONTA`.
   - Balcão fecha `Ficha 2` individualmente → `Mesa 12` e `Ficha 1` continuam abertas; se Celular B pedir de novo depois, abre `Ficha 3`.
   - Balcão junta duas fichas (`merge_table_tabs`) → pedidos, total e auditoria consolidados corretamente.
4. **Item faltando + edição auditada pela equipe (DB + API + E2E):**
   - Celular A pede `4× Heineken` + `1× Água` → sinaliza falta de **1× Heineken** → balcão recebe alerta sonoro e visual `MESA 12 · Ficha 1 · 1× Heineken (de 4)` → reenvio duplicado pelo cliente é bloqueado.
   - Funcionário edita o pedido reduzindo `Heineken` de 4 para 3 com motivo → total da ficha e da mesa recalculam, `audit_log` grava `before`/`after`/usuário/motivo e a comanda do cliente reflete o valor atualizado.
5. **Estatísticas e CSV com fichas (DB + Unit + E2E):**
   - Mesa com 2 fichas (R$ 40 e R$ 60) → `per_session_cents = 10000`, `per_tab_cents = 5000`, `avg_tabs_per_session = 2`, `shared_sessions = 1`; CSV traz colunas `Comanda` e `Ficha` sem expor `client_id`.
