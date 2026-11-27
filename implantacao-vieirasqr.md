# Implantação: VieirasQR no Supabase e na Vercel

Documento de trabalho para a IA que vai colocar o VieirasQR no ar. Escrito em 19/11/2026, com as etapas 1 a 5 prontas e testadas localmente.

Você (a IA) terá acesso à pasta do projeto, a um MCP do Supabase e a um MCP da Vercel. Leia este documento inteiro antes do primeiro comando. Os nomes exatos das ferramentas dos MCPs podem variar; onde cito uma ferramenta, é o exemplo mais provável (ex.: `apply_migration`, `create_project_env`). Use a equivalente.

## Sumário

- [0. Regras para quem implanta](#0-regras-para-quem-implanta)
- [1. O que vai para onde](#1-o-que-vai-para-onde)
- [2. Perguntar ao dono antes de começar](#2-perguntar-ao-dono-antes-de-começar)
- [3. Conferir o projeto local](#3-conferir-o-projeto-local)
- [4. Supabase](#4-supabase)
- [5. Vercel](#5-vercel)
- [6. Domínio próprio](#6-domínio-próprio)
- [7. Verificação ponta a ponta](#7-verificação-ponta-a-ponta)
- [8. Problemas comuns](#8-problemas-comuns)
- [9. Depois de no ar: atualizações, cópias e volta atrás](#9-depois-de-no-ar-atualizações-cópias-e-volta-atrás)
- [10. Relatório final para o dono](#10-relatório-final-para-o-dono)
- [Apêndice A: as 22 migrações, na ordem](#apêndice-a-as-22-migrações-na-ordem)
- [Apêndice B: consultas de verificação](#apêndice-b-consultas-de-verificação)

---

## 0. Regras para quem implanta

1. **Peça confirmação ao dono antes de qualquer coisa que custe dinheiro**: criar projeto pago, trocar de plano, comprar domínio. Mostre o valor antes. O MCP do Supabase costuma exigir `get_cost` e `confirm_cost` antes de criar projeto; não confirme sem o "sim" do dono.
2. **Nunca escreva chaves ou senhas na conversa**, em arquivos do projeto ou em relatórios. Isso vale para a chave `secret` do Supabase, a senha do banco e as senhas das contas. Ao copiar uma chave para a Vercel, marque a variável como sensível e não repita o valor.
3. **Nunca rode `supabase/seed.sql` na nuvem.** Ele é só para o ambiente local e cria contas de teste com senha escrita no arquivo. `supabase db push` não roda o seed por padrão; não passe `--include-seed`. Nunca rode `supabase db reset` contra o projeto da nuvem.
4. **Não edite as migrações** em `supabase/migrations/` nem a `preparacao-vieirasqr.md`. Se uma migração falhar na nuvem, pare, mostre o erro ao dono e proponha uma migração **nova** que corrija, com data posterior.
5. **Não mude o código do app**, com três exceções previstas aqui: criar `vercel.json` (seção 5.1), criar `.vercelignore` (seção 5.1) e criar o arquivo de dados iniciais de produção (seção 4.6).
6. **Senhas de pessoas são das pessoas.** A senha da primeira conta de dono é criada pelo próprio dono no painel do Supabase (seção 4.7). Você não escolhe nem digita senha de ninguém.
7. Antes de apagar qualquer coisa na nuvem, confirme com o dono.
8. Ao terminar, entregue o relatório da [seção 10](#10-relatório-final-para-o-dono).

---

## 1. O que vai para onde

```text
Celular do cliente ──https──► Vercel (Next.js 16.4.6, funções em gru1, São Paulo)
Computador do balcão ─https─►   │  rotas do site e ações do servidor
                                │  (a chave secret só existe aqui)
                                ▼
                     Supabase (projeto em sa-east-1, São Paulo)
                       ├─ Postgres 17: tabelas, RLS, funções, gatilhos, pg_cron
                       ├─ Auth: e-mail e senha, cadastro público desligado
                       ├─ Realtime: canal PRIVADO balcao:<restaurant_id> (Broadcast a partir do banco)
                       └─ Storage: balde público "bebidas" (fotos WebP)
```

Pontos que importam para a configuração:

- **O celular do cliente nunca fala direto com o banco.** Ele chama rotas do site. O site chama as funções do Postgres com a chave `secret`.
- **O painel do balcão** entra com e-mail e senha e assina o canal privado `balcao:<restaurant_id>`. Não existe canal público. A tela de acompanhamento do cliente consulta o servidor de tempos em tempos e não usa Realtime.
- **Fotos** ficam no balde público `bebidas`: só WebP, até 512 KB por arquivo, caminho `<restaurante>/<bebida>/<código>-320.webp` e `-960.webp`. Os endereços das fotos são montados com `NEXT_PUBLIC_SUPABASE_URL`.
- **Tarefas agendadas** usam pg_cron e são criadas pela própria migração. Elas fecham comandas paradas a cada 15 min e apagam pedidos de teste antigos todo dia.
- **Um restaurante só.** O banco aceita vários, mas o app lê o único restaurante cadastrado.
- **Segurança de pedido:** com `require_live_panel = true` (padrão), o cardápio só aceita pedido se o painel do balcão deu sinal de vida nos últimos 2 minutos. Sem painel aberto, o cliente vê "peça direto com o atendente". Isso é proposital e precisa ser lembrado nos testes.

Variáveis de ambiente que o app lê (`src/lib/env.ts`):

| Variável                               | Onde                             | Valor                                                                                  |
| -------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Vercel, Production               | `https://<ref>.supabase.co`                                                            |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel, Production               | chave **publishable** (`sb_publishable_...`)                                           |
| `SUPABASE_SECRET_KEY`                  | Vercel, Production, **sensível** | chave **secret** (`sb_secret_...`). Nunca com prefixo `NEXT_PUBLIC_`                   |
| `NEXT_PUBLIC_SITE_URL`                 | Vercel, Production               | domínio próprio com https, sem barra no fim. **Só quando o domínio existir** (seção 6) |

Não crie nenhuma variável `PREVIA_*` nem `INTEGRATION_APP_URL` na Vercel: são só da prévia local e dos testes. As que começam com `NEXT_PUBLIC_` entram no código no momento do build; mudou uma delas, faça um deploy novo.

---

## 2. Perguntar ao dono antes de começar

Faça estas perguntas numa mensagem só e espere as respostas. As marcadas com ★ travam o começo.

| #   | Pergunta                                                                                                                                | Por quê                                                                                                                                                    | Se não houver resposta                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1 ★ | Posso criar o projeto no Supabase em qual organização e em qual plano?                                                                  | O plano gratuito **pausa o projeto após 7 dias de pouca atividade** e não tem backup. Para o piloto no salão, o recomendado é o Pro (cerca de US$ 25/mês). | Comece no gratuito só para testar e avise do risco de pausa                                      |
| 2 ★ | E na Vercel, qual conta ou time e qual plano?                                                                                           | Os termos do plano Hobby restringem uso comercial. O recomendado para o salão é o Pro (cerca de US$ 20/mês).                                               | Hobby só para teste interno, sem clientes                                                        |
| 3 ★ | Nome, e-mail e papel (Dono ou Funcionário) de quem vai usar                                                                             | A primeira conta de dono é criada à mão; as outras ele cria em "Equipe"                                                                                    | Crie só a do dono que está conversando com você                                                  |
| 4   | Já existe domínio próprio (ex.: `cardapio.vieiras.com.br`)?                                                                             | É o endereço gravado nos QR codes impressos                                                                                                                | Suba no endereço `*.vercel.app` e **avise que os QR não devem ser impressos para o salão ainda** |
| 5   | O cardápio de exemplo (Apêndice B da preparação, 14 mesas) serve para começar, ou há a lista real de bebidas, preços e número de mesas? | Dados iniciais                                                                                                                                             | Use o de exemplo; a equipe ajusta em Gestão → Cardápio e Mesas                                   |
| 6   | O bar cobra 10% de serviço?                                                                                                             | Campo `service_fee_percent` (o exemplo usa 10)                                                                                                             | Mantenha 10 e avise                                                                              |
| 7   | Horário de funcionamento                                                                                                                | Sem horário, o cardápio fica "sempre aberto" (ainda depende do painel aberto)                                                                              | Deixe sem horário; o dono preenche em Mais → Funcionamento                                       |

---

## 3. Conferir o projeto local

Na pasta do projeto, com Node 20.19 ou mais novo:

```bash
npm ci
npm run lint
npm run typecheck
npm test
```

`npm test` não precisa de Docker (o banco dos testes roda em PGlite). O resultado esperado é tudo verde, cerca de 1230 testes. Se algo falhar, pare e mostre ao dono: não suba código quebrado.

Arquivos que **não** podem subir para a Vercel: `.env.local` (chaves locais), `.local/` (banco da prévia), `e2e/.resultados/`, `e2e/capturas/`, `test-results/`, `playwright-report/`, `.next/` e `supabase/.temp/`. A pasta **não é um repositório git**. Por isso o `.vercelignore` da seção 5.1 é obrigatório se o deploy for pela linha de comando.

---

## 4. Supabase

### 4.1 Criar o projeto

- **Região:** `sa-east-1` (São Paulo). Obrigatório: a Vercel vai rodar em São Paulo também.
- **Nome:** `vieirasqr`.
- **Versão do Postgres:** a padrão do Supabase. O projeto foi testado em Postgres 17.
- **Senha do banco:** gere uma senha forte e entregue ao dono para ele guardar no gerenciador de senhas dele. Ela não vai para a Vercel nem para nenhum arquivo. O app não usa conexão direta ao banco, só a API do Supabase.
- **Chaves de API:** use o modelo novo, com `publishable` e `secret`. As chaves antigas `anon` e `service_role` estão sendo descontinuadas e o app não as usa.

Pelo MCP: `get_cost` → mostrar ao dono → `confirm_cost` (só com o "sim" dele) → `create_project` com `region: "sa-east-1"`. Espere o projeto ficar `ACTIVE_HEALTHY` antes de seguir.

### 4.2 Aplicar as 22 migrações

As migrações estão em `supabase/migrations/`, em ordem pela data no nome ([Apêndice A](#apêndice-a-as-22-migrações-na-ordem)). Elas criam tudo:

- tabelas e índices;
- RLS e permissões;
- auditoria;
- as funções do pedido, do balcão, da gestão, das estatísticas e da equipe;
- o gatilho de tempo real e a política de `realtime.messages`;
- o balde `bebidas` com as políticas do Storage;
- as tarefas do pg_cron.

**Caminho recomendado: CLI do Supabase.** Ele guarda no banco a mesma versão de cada arquivo, e as próximas migrações sobem sem confusão. O pacote `supabase` 3.2.0 já está nas dependências de desenvolvimento.

```bash
npx supabase login                         # o dono faz o login (abre o navegador) ou fornece um access token
npx supabase link --project-ref <ref>      # pede a senha do banco: o dono digita
npx supabase db push --dry-run             # mostra as 22 migrações que vão subir; confira a lista
npx supabase db push                       # aplica (sem --include-seed!)
npx supabase migration list                # Local e Remote iguais nas 22 linhas
```

**Caminho alternativo, só com o MCP** (se não houver terminal): chame `apply_migration` uma vez por arquivo, na ordem do Apêndice A, com o conteúdo inteiro do arquivo e `name` igual ao nome do arquivo sem a data e sem `.sql` (ex.: `extensoes_e_helpers`). Se uma falhar, pare. O MCP grava versões com a data do momento, diferentes das dos arquivos. Por isso:

- registre no relatório que este caminho foi usado;
- as próximas migrações devem subir pelo mesmo caminho;
- não misture com `supabase db push` sem antes alinhar o histórico com `supabase migration repair`.

Avisos esperados durante a aplicação:

- A migração `20261118100500_balcao_tarefas_agendadas.sql` pode emitir `NOTICE` se o pg_cron não estiver disponível. Ela não falha de propósito. Confira na seção 4.4 se os agendamentos existem.
- A migração do tempo real **não** liga RLS em `realtime.messages` (já vem ligado no Supabase). Isso está certo; não "corrija".

### 4.3 Configurações do painel do Supabase

Algumas opções não estão nas migrações. Ajuste no painel do projeto ou pelo MCP, se ele oferecer.

**Authentication**

| Opção                                         | Valor                                                                     | Por quê                                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Allow new users to sign up (cadastro público) | **Desligado**                                                             | Contas só nascem pelo dono, em Equipe. Ligado, qualquer pessoa cria conta (sem acesso a nada, mas é lixo e risco) |
| Anonymous sign-ins                            | Desligado                                                                 | Não usado                                                                                                         |
| Provedor Email                                | Ligado                                                                    | Login por e-mail e senha                                                                                          |
| Confirm email                                 | Pode ficar como estiver                                                   | As contas são criadas já confirmadas pelo servidor (`email_confirm: true`)                                        |
| Minimum password length                       | 8                                                                         | Igual ao ambiente local; as senhas provisórias geradas têm 16 caracteres                                          |
| Site URL                                      | O endereço de produção (o `*.vercel.app` agora; o domínio próprio depois) | Usado pelo Auth em links; o app não depende de e-mail                                                             |
| Redirect URLs                                 | O mesmo endereço, e o `*.vercel.app`                                      |                                                                                                                   |
| Outros provedores (Google, Apple...)          | Desligados                                                                |                                                                                                                   |
| Leaked password protection                    | Ligue se o plano permitir                                                 | Boa prática                                                                                                       |

**Realtime**

- Se existir a opção de permitir só canais privados (algo como "Allow public access" desligado), **desligue o acesso público**. O app só usa o canal privado `balcao:<restaurant_id>`. Isso fecha a porta para canais públicos que ninguém usa.

**Data API**

- Esquema exposto: só `public`. Os esquemas `private` e `extensions` **não** devem ser expostos.
- As migrações tiram todo acesso padrão das tabelas e dão só o necessário. Não conceda nada a mais.

**Storage**

- Confira se o balde `bebidas` existe e é público, com limite de 524288 bytes e só `image/webp`. A migração cria o balde; não crie à mão.

**Database → Extensions**

- `pgcrypto` (criada pela migração) e `pg_cron` (seção 4.4).

### 4.4 Verificar o banco

Rode as consultas do [Apêndice B](#apêndice-b-consultas-de-verificação) com `execute_sql` e compare com o esperado. Depois rode os assessores do Supabase (`get_advisors`, tipos `security` e `performance`).

- **Security:** o esperado é nenhum aviso grave. Avisos de "function search_path mutable" não devem aparecer, porque todas as funções definem `search_path = ''`. Se aparecer algum aviso sobre tabela sem RLS ou política aberta, pare e mostre ao dono.
- **Performance:** avisos de índice não usado são normais num banco vazio.

Se a consulta do pg_cron (B.4) não mostrar os 2 agendamentos:

1. Ligue a extensão `pg_cron` em Database → Extensions (ou Integrations → Cron).
2. Rode **de novo só o bloco final** da migração `20261118100500_balcao_tarefas_agendadas.sql`, o `do $$ ... $$;` que chama `cron.schedule`, com `execute_sql`. Ele é seguro para repetir.
3. Confira B.4 de novo.

Sem pg_cron, o sistema funciona, mas as comandas não fecham sozinhas. Registre no relatório se isso acontecer.

### 4.5 Pegar as chaves

- `NEXT_PUBLIC_SUPABASE_URL`: `get_project_url`, ou Settings → API.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: `get_publishable_keys` (use a do tipo **publishable**, não a `anon` antiga).
- `SUPABASE_SECRET_KEY`: em Settings → API Keys → Secret keys. O MCP geralmente não mostra a chave secret.
  - O caminho mais seguro é **o dono copiar a chave do painel do Supabase e colar direto na variável da Vercel** (seção 5.3).
  - Se você tiver acesso a ela, coloque na Vercel sem escrever o valor em lugar nenhum.

### 4.6 Dados iniciais de produção (sem contas de teste)

Crie o arquivo `supabase/producao/dados-iniciais.sql` a partir de `supabase/seed.sql`:

1. **Copie** do `seed.sql` estes blocos, na ordem:
   - "Restaurante": o `insert into public.restaurants`;
   - "Categorias";
   - "Bebidas (Apêndice B)";
   - "Planta: uma área Salão": o `floor_areas`, os `floor_elements` e as 14 `tables`.
2. **Não copie** o bloco "Contas de teste" (a tabela temporária `seed_usuarios`, os `insert into auth.users`, `auth.identities` e `profiles`) nem os comentários com e-mail e senha de teste.
3. **Copie** a última linha, `delete from public.audit_log;`, para o histórico começar limpo.
4. Ajuste com as respostas do dono (seção 2):
   - nome do bar (`name`);
   - `service_fee_percent`;
   - bebidas e preços reais, se ele deu;
   - número de mesas (se forem menos ou mais que 14, ajuste a lista de `tables`, mantendo números únicos).
   - Mantenha `timezone = 'America/Sao_Paulo'` e `business_day_cutoff = '05:00'`.
   - O `id` fixo do restaurante (`11111111-...`) pode ficar. É só um identificador.
5. **Não** preencha `qr_token`: o banco sorteia um token aleatório por mesa (`private.generate_qr_token()`). Assim os QR da nuvem são diferentes dos locais.
6. Mostre o arquivo ao dono, aplique uma vez com `execute_sql` e confira B.5.

As fotos das bebidas não vão. Elas estavam só no Storage local, e a equipe envia de novo em Gestão → Cardápio.

### 4.7 Primeira conta de dono

1. Peça ao dono para criar o próprio usuário no painel do Supabase:
   - **Authentication → Users → Add user → Create new user**;
   - informar e-mail e senha escolhidos por ele;
   - marcar **Auto Confirm User**.
2. Com o e-mail que ele informar, pegue o `id` do usuário e crie o perfil de dono com `execute_sql`:

```sql
insert into public.profiles (id, restaurant_id, full_name, role, active)
select u.id, r.id, '<Nome do dono>', 'owner', true
from auth.users u
cross join public.restaurants r
where u.email = '<email-do-dono>';
```

3. Confira: `select full_name, role, active from public.profiles;` mostra 1 linha, `owner`, `true`.

As outras contas (funcionários, a conta "Balcão" compartilhada, outros donos) o dono cria pelo próprio app, em **Mais → Equipe → Nova conta**. Isso só funciona depois que a Vercel estiver no ar com a `SUPABASE_SECRET_KEY`.

---

## 5. Vercel

### 5.1 Dois arquivos antes do primeiro deploy

**`vercel.json`** na raiz, para as funções rodarem em São Paulo. O padrão da Vercel é `iad1`, nos EUA; longe do banco, cada pedido ficaria lento.

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "regions": ["gru1"]
}
```

**`.vercelignore`** na raiz, para não subir arquivos locais:

```text
.env*
!.env.example
.local
.next
node_modules
e2e/.resultados
e2e/capturas
test-results
playwright-report
supabase/.temp
supabase/.branches
*.tsbuildinfo
Abrir previa.cmd
```

Depois de criar os dois, rode `npm run format:check`. Se o Prettier reclamar do `vercel.json`, rode `npx prettier --write vercel.json`.

### 5.2 Criar o projeto

- Nome: `vieirasqr`. Framework: **Next.js** (detectado sozinho).
- Install command: `npm ci`. Build command: `npm run build` (padrão). Output: padrão.
- Node.js: **22.x** (ou 24.x). O `package.json` pede 20.19 ou mais.
- Região das funções: `gru1`. O `vercel.json` já define; confira também em Settings → Functions.

Pelo MCP da Vercel: `create_project` com framework `nextjs`. Ou, pela linha de comando, `npx vercel@latest link` na pasta do projeto; o dono faz o login com `npx vercel@latest login`.

### 5.3 Variáveis de ambiente (antes do primeiro build)

As variáveis precisam existir **antes** do primeiro build, porque o build lê as `NEXT_PUBLIC_*`.

| Variável                               | Ambientes  | Tipo                                           |
| -------------------------------------- | ---------- | ---------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Production | normal                                         |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production | normal                                         |
| `SUPABASE_SECRET_KEY`                  | Production | **Sensitive**                                  |
| `NEXT_PUBLIC_SITE_URL`                 | Production | normal, **só quando houver domínio** (seção 6) |

**Não** coloque as variáveis em Preview nem em Development. Um deploy de prévia apontando para o banco de produção pode gravar pedidos e mexer no cardápio de verdade. Sem as variáveis, um deploy de prévia simplesmente não funciona, e é isso que queremos por enquanto.

Pelo MCP: `create_project_env` (ou equivalente) com `target: ["production"]` e o tipo sensível para a secret.

### 5.4 Deploy

**Recomendado: linha de comando, só produção.** A pasta não é repositório git.

```bash
npx vercel@latest deploy --prod
```

**Alternativa com git**, se o dono quiser deploys automáticos depois:

1. Rode `git init` e crie um repositório **privado** no GitHub da conta do dono (peça antes).
2. Confira que `.env.local` e `.local/` não entram no commit. O `.gitignore` já cobre os dois.
3. Faça o push e ligue o repositório ao projeto da Vercel.

Neste caso, mantenha as variáveis só em Production (seção 5.3).

Depois do deploy:

- `get_deployment` ou `list_deployments`: estado `READY`.
- Abra o endereço de produção (`https://<projeto>.vercel.app`).
- Em Settings → Deployment Protection, confira que o endereço de **produção** está aberto ao público. Se a proteção estiver em "All deployments", o celular do cliente pediria login da Vercel. "Standard Protection" protege só as prévias e está certo.

### 5.5 Voltar ao Supabase

Em Authentication → URL Configuration, coloque o endereço de produção em Site URL e em Redirect URLs (seção 4.3).

---

## 6. Domínio próprio

Faça esta seção só quando o dono tiver o domínio. Comprar domínio tem custo: confirme antes.

1. Na Vercel: `add_project_domain` (ex.: `cardapio.vieiras.com.br`). Siga o que a Vercel pedir no DNS do registro do domínio: um registro CNAME para um subdomínio ou A para o domínio raiz. Confira com `get_domain_config` ou `verify_project_domain` até ficar válido e com https.
2. Crie `NEXT_PUBLIC_SITE_URL=https://cardapio.vieiras.com.br` (sem barra no fim) em Production.
3. **Faça um deploy novo.** A variável entra no build.
4. No Supabase, troque Site URL e Redirect URLs para o domínio novo.
5. Abra **Mais → Mesas e QR → Imprimir QR**. O aviso vermelho sobre o endereço provisório deve ter sumido, e o QR deve apontar para `https://cardapio.vieiras.com.br/m/<token>`.

Sem domínio, a página de impressão mostra um aviso, e o QR aponta para o `*.vercel.app`. Funciona, mas se a hospedagem mudar, os QR impressos param. Para o piloto com 3 a 5 mesas o dono pode aceitar esse risco. **A decisão é dele.** Para o salão inteiro, use o domínio.

---

## 7. Verificação ponta a ponta

Faça na ordem, no endereço de produção, com o dono acompanhando. Use um computador (balcão) e um celular de verdade (cliente). Anote o resultado de cada item para o relatório.

| #   | Ação                                                                                                                       | Resultado esperado                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Abrir `/`                                                                                                                  | A página inicial abre, sem erro                                                                    |
| 2   | Abrir `/__previa`                                                                                                          | **404**. A página de controle só existe na prévia local                                            |
| 3   | Abrir `/balcao` sem login                                                                                                  | Vai para `/entrar`                                                                                 |
| 4   | O dono entra com o e-mail e a senha dele                                                                                   | Entra no painel; aparece a tela "Iniciar turno"                                                    |
| 5   | Clicar "Iniciar turno"                                                                                                     | Barra do topo em uma linha, "Conectado" em verde                                                   |
| 6   | "Pedido de teste"                                                                                                          | Chega um pedido da Mesa 0 com som em até 2 s                                                       |
| 7   | Mais → Mesas e QR → Imprimir QR da Mesa 1, e ler o QR com o celular (ou abrir o endereço `/m/<token>` que aparece)         | O cardápio abre no celular                                                                         |
| 8   | No celular, pedir 1 bebida e enviar                                                                                        | O pedido aparece no balcão com som em até 2 s; o celular mostra o acompanhamento                   |
| 9   | No balcão: "Começar preparo" e depois "Marcar como entregue"                                                               | O celular acompanha os dois passos sozinho                                                         |
| 10  | Gestão → Cardápio: marcar uma bebida como Esgotado                                                                         | No celular, recarregando, ela aparece sem o "Adicionar"                                            |
| 11  | Editar uma bebida e enviar uma foto (JPG do celular ou do computador)                                                      | A foto aparece na gestão e no cardápio do celular. É o critério da etapa 4                         |
| 12  | Mais → Funcionamento: desligar "Aceitar pedidos pelo celular", tentar pedir, e religar                                     | O celular mostra que não está aceitando pedidos e depois volta                                     |
| 13  | Fechar o painel do balcão por 3 min e tentar pedir no celular                                                              | O cardápio recusa e manda chamar o atendente. Abra o painel de novo depois                         |
| 14  | Mais → Equipe → Nova conta (Funcionário), entrar com ela numa janela anônima                                               | Entra no balcão. Abrir `/dono` dá "Acesso negado"                                                  |
| 15  | Desativar essa conta                                                                                                       | A janela anônima perde o acesso em até ~20 s                                                       |
| 16  | Mais → Estatísticas                                                                                                        | Os pedidos dos itens 8 e 9 aparecem. O pedido de teste (item 6) **não** entra nas vendas           |
| 17  | "Baixar planilha (CSV)"                                                                                                    | Abre no Excel com acentos e vírgula decimal corretos                                               |
| 18  | Mais → Configurações: ligar o modo simples e salvar                                                                        | O balcão aberto passa a mostrar "Marcar como entregue" direto. Desligue depois, se o dono preferir |
| 19  | Logs da Vercel (`get_runtime_logs`) e do Supabase (`get_logs` de `api`, `postgres`, `realtime`, `auth`) nos últimos 30 min | Sem erros 500 nem erros repetidos                                                                  |

Ao terminar, limpe os dados criados na verificação, **com o "sim" do dono**:

- desative a conta de funcionário de teste (é o que o app permite);
- os pedidos de teste da Mesa 0 são apagados sozinhos pelo pg_cron depois de 1 dia;
- os pedidos reais dos itens 8 e 9 podem ficar: são poucos e o dono vê que funcionou.

---

## 8. Problemas comuns

| Sintoma                                                          | Causa provável                                                                                         | O que fazer                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build falha com "Falta a variável de ambiente ..."               | Variável não criada em Production antes do build                                                       | Criar (seção 5.3) e fazer deploy de novo                                                                                                                 |
| Login volta sempre para `/entrar`                                | URL ou chave publishable erradas; ou o usuário não tem linha em `profiles`                             | Conferir as variáveis; conferir B.6                                                                                                                      |
| Entra mas aparece "Sua conta está desativada" ou "Acesso negado" | `profiles.active = false` ou papel errado                                                              | Ajustar o perfil (seção 4.7)                                                                                                                             |
| Painel fica "Desconectado" e o pedido só chega depois de ~20 s   | O tempo real não abriu (o painel tem a rebusca de 20 s de reserva)                                     | Conferir a política de `realtime.messages` (B.3); conferir se o Realtime está ligado; ver os logs do Realtime. Não ligue acesso público para "consertar" |
| Pedido do celular sempre recusado com "peça ao atendente"        | Painel do balcão fechado há mais de 2 min, horário fechado, "Aceitar pedidos" desligado ou pausa ativa | Abrir o painel e iniciar o turno; ver Mais → Funcionamento                                                                                               |
| Envio de foto falha                                              | Balde `bebidas` ausente ou com configuração diferente (B.2); políticas do Storage ausentes             | Conferir B.2. O app converte para WebP antes de enviar; o limite é 512 KB                                                                                |
| Fotos não aparecem no celular                                    | `NEXT_PUBLIC_SUPABASE_URL` diferente do projeto onde as fotos estão                                    | Conferir a variável e fazer deploy de novo                                                                                                               |
| "Nova conta" em Equipe dá erro                                   | `SUPABASE_SECRET_KEY` ausente ou errada na Vercel                                                      | Conferir a variável (sensível), deploy de novo                                                                                                           |
| Cardápio ou funções lentos (mais de 1 s)                         | Funções da Vercel fora de `gru1`                                                                       | Conferir `vercel.json` e Settings → Functions                                                                                                            |
| Comandas não fecham sozinhas                                     | pg_cron sem os agendamentos                                                                            | Seção 4.4                                                                                                                                                |
| O QR impresso abre "Não reconhecemos este código"                | Mesa desativada, QR gerado de novo, ou QR impresso a partir do ambiente local                          | Imprimir de novo a partir de produção                                                                                                                    |
| Página de impressão do QR com aviso vermelho                     | `NEXT_PUBLIC_SITE_URL` ausente ou `*.vercel.app`                                                       | Seção 6                                                                                                                                                  |
| `npm ci` falha na Vercel ao instalar o pacote `supabase`         | O pacote baixa um binário na instalação                                                                | Tentar de novo; persistindo, mostrar o log ao dono antes de mexer em dependências                                                                        |
| Projeto do Supabase "pausado"                                    | Plano gratuito sem atividade por 7 dias                                                                | Restaurar no painel; recomendar o plano Pro ao dono                                                                                                      |

---

## 9. Depois de no ar: atualizações, cópias e volta atrás

- **Nova versão do app:** rode a seção 3 inteira; depois `npx vercel@latest deploy --prod`, ou push no git, se esse caminho foi escolhido.
- **Nova migração:**
  - suba **antes** do deploy do código que depende dela;
  - use sempre o mesmo caminho do começo, `supabase db push` ou `apply_migration`;
  - nunca edite migração já aplicada.
- **Volta atrás do app:** na Vercel, "Instant Rollback" para o deploy anterior. O banco não volta junto: se a migração nova quebrou algo, escreva uma migração de correção.
- **Cópias do banco:** o plano Pro do Supabase faz backup diário (7 dias). No gratuito não há backup. Antes de mudanças grandes, faça uma cópia com `npx supabase db dump` e guarde fora da pasta do projeto.
- **Prévia local:** continua funcionando igual (`npm run previa`), com dados próprios. Ela não toca na nuvem.

---

## 10. Relatório final para o dono

Entregue em linguagem simples, sem chaves nem senhas:

1. Endereço de produção e, se houver, o domínio.
2. Projeto do Supabase (nome, região, plano) e projeto da Vercel (nome, região das funções, plano).
3. Caminho usado para as migrações (CLI ou MCP) e confirmação de que as 22 subiram.
4. Resultado das consultas do Apêndice B e dos assessores do Supabase.
5. A tabela da seção 7 com o resultado de cada item.
6. O que ficou pendente:
   - domínio;
   - plano pago;
   - pg_cron, se não ligou;
   - fotos das bebidas, que precisam ser enviadas de novo;
   - horário de funcionamento;
   - qualquer item da seção 7 que falhou.
7. Lembretes para o dono:
   - criar as contas da equipe em Mais → Equipe;
   - imprimir os QR **só depois do domínio**;
   - abrir o painel e clicar "Iniciar turno" todo dia, porque sem o painel aberto o cardápio não aceita pedidos.

---

## Apêndice A: as 22 migrações, na ordem

```text
20261117120000_extensoes_e_helpers.sql
20261117120100_tabelas.sql
20261117120200_rls_e_permissoes.sql
20261117120300_auditoria.sql
20261117130000_pedidos_esquema.sql
20261117130100_pedidos_apoio.sql
20261117130200_pedidos_funcoes.sql
20261117130300_cardapio_publico.sql
20261117140000_ordering_state_fuso.sql
20261118100000_balcao_esquema.sql
20261118100100_balcao_nucleo_pedido.sql
20261118100200_balcao_funcoes.sql
20261118100300_balcao_leitura_painel.sql
20261118100400_balcao_tempo_real.sql
20261118100500_balcao_tarefas_agendadas.sql
20261118110000_balcao_aviso_configuracoes.sql
20261119100000_gestao_esquema.sql
20261119100100_gestao_fotos_storage.sql
20261119100200_gestao_cardapio.sql
20261119100300_gestao_mesas_funcionamento.sql
20261120100000_donos_estatisticas.sql
20261120110000_donos_equipe_configuracoes.sql
```

## Apêndice B: consultas de verificação

Rode com `execute_sql`. Nenhuma altera dados.

**B.1 Toda tabela do esquema `public` com RLS ligado** (esperado: nenhuma linha)

```sql
select c.relname
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
```

**B.2 Balde de fotos** (esperado: `bebidas | true | 524288 | {image/webp}`, e 4 políticas)

```sql
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'bebidas';
select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1;
```

**B.3 Política do tempo real** (esperado: 1 linha, "equipe recebe os avisos do balcao do proprio restaurante")

```sql
select policyname, cmd from pg_policies where schemaname = 'realtime' and tablename = 'messages';
```

**B.4 Tarefas agendadas** (esperado: `vieirasqr-fechar-comandas` a cada 15 min e `vieirasqr-apagar-pedidos-de-teste` às 08:00 UTC)

```sql
select jobname, schedule, command from cron.job order by jobname;
```

**B.5 Dados iniciais** (esperado: 1 restaurante, 11 categorias, as bebidas e as mesas do arquivo de produção, 0 pedidos, 0 perfis antes da seção 4.7)

```sql
select
  (select count(*) from public.restaurants) as restaurantes,
  (select count(*) from public.categories)  as categorias,
  (select count(*) from public.products)    as bebidas,
  (select count(*) from public.tables)      as mesas,
  (select count(*) from public.orders)      as pedidos,
  (select count(*) from public.profiles)    as perfis;
```

**B.6 Perfis e contas** (esperado depois da seção 4.7: o dono, `owner`, ativo, com e-mail)

```sql
select p.full_name, p.role, p.active, u.email
from public.profiles p
join auth.users u on u.id = p.id
order by p.role, p.full_name;
```

**B.7 Nenhuma conta de teste local na nuvem** (esperado: nenhuma linha)

```sql
select email from auth.users where email like '%@vieiras.test';
```

**B.8 Configurações do restaurante** (conferir fuso `America/Sao_Paulo`, virada `05:00`, `require_live_panel = true`)

```sql
select name, timezone, business_day_cutoff, require_live_panel, ordering_enabled, simple_mode,
       warn_after_s, late_after_s, service_fee_percent
from public.restaurants;
```
