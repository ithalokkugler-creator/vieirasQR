# Preparação: VieirasQR

Cardápio digital de bebidas por QR code, painel de pedidos em tempo real no balcão e estatísticas para os donos.

- **Tipo de documento:** planejamento. Nada foi construído ainda.
- **Versão:** 1, de 13/11/2026
- **Stack:** Next.js 16 na Vercel + Supabase (Postgres, Auth, Realtime, Storage), tudo na região de São Paulo
- **Nome de trabalho:** "VieirasQR" (nome da pasta). Onde aparece "Vieiras" nas telas, entra o nome real do restaurante.

## Sumário

0. [Resumo em um minuto](#0-resumo-em-um-minuto)
1. [O que é, para quem e o que assumi](#1-o-que-é-para-quem-e-o-que-assumi)
2. [Como funciona de ponta a ponta](#2-como-funciona-de-ponta-a-ponta)
3. [Funcionalidades e fases](#3-funcionalidades-e-fases)
4. [Princípios de UX](#4-princípios-de-ux)
5. [Telas do cliente (celular)](#5-telas-do-cliente-celular)
6. [Telas do balcão (funcionários)](#6-telas-do-balcão-funcionários)
7. [Gestão: cardápio, mesas e QR codes](#7-gestão-cardápio-mesas-e-qr-codes)
8. [Área dos donos](#8-área-dos-donos)
9. [Identidade visual e design system](#9-identidade-visual-e-design-system)
10. [Textos da interface](#10-textos-da-interface)
11. [Arquitetura técnica](#11-arquitetura-técnica)
12. [Modelo de dados e segurança](#12-modelo-de-dados-e-segurança)
13. [Fotos das bebidas](#13-fotos-das-bebidas)
14. [QR code físico](#14-qr-code-físico)
15. [Questões gerais: lei, operação e custos](#15-questões-gerais-lei-operação-e-custos)
16. [Testes e critérios de aceite](#16-testes-e-critérios-de-aceite)
17. [Roteiro de construção](#17-roteiro-de-construção)
18. [Perguntas em aberto](#18-perguntas-em-aberto)

Apêndices: [A, o que a pesquisa de UX encontrou](#apêndice-a-o-que-a-pesquisa-de-ux-encontrou) · [B, catálogo-semente de bebidas](#apêndice-b-catálogo-semente-de-bebidas) · [C, fontes](#apêndice-c-fontes)

A pesquisa na internet foi feita por três agentes Sonnet 5.5 em 13/11/2026. Onde o texto diz "(verificado)", a informação veio de uma página que o agente abriu. Onde a pesquisa não conseguiu confirmar algo, isso está dito.

---

## 0. Resumo em um minuto

1. O cliente aponta a câmera para o QR code da mesa e cai direto no cardápio, já com "Mesa 12" escrito no topo. Não instala nada, não faz cadastro e não precisa digitar.
2. Ele toca em "Adicionar" nas bebidas, confere o pedido e toca em "Enviar pedido". Depois acompanha na tela: Enviado, Preparando, Entregue.
3. No balcão, o pedido chega em 1 a 2 segundos, com som. A mesa pisca na planta 2D do salão e uma linha liga o balcão até ela. O funcionário vê as bebidas com foto e avança o pedido com um clique: "Começar preparo", depois "Entregue".
4. Os funcionários editam bebidas, fotos, preços e avisos, e marcam uma bebida como "Esgotada" com um clique.
5. Os donos veem bebidas vendidas por dia, as mais e menos vendidas, horários de pico, tempo até a entrega e mesas que mais pedem.
6. Custo fixo de infraestrutura em produção: cerca de US$ 45 por mês (Supabase Pro + Vercel Pro), mais o domínio.

As três decisões que mais moldam o projeto:

| Decisão | O que significa | Por quê |
|---|---|---|
| Cliente sem login | O celular do cliente nunca cria conta nem sessão no Supabase. Todo pedido passa por uma rota do servidor. | Todos os clientes dividem o IP do Wi-Fi do salão, e o login anônimo do Supabase tem limite de 30 por hora por IP. Além disso, cadastro é a maior barreira para quem não tem costume com celular. |
| O evento em tempo real é só um aviso | O painel do balcão sempre rebusca os pedidos no banco ao receber um aviso, ao reconectar e a cada 20 segundos. | O Realtime não reenvia mensagens perdidas durante uma queda de conexão. Perder um pedido é o pior erro possível neste sistema. |
| Pagamento fica fora | O sistema registra pedidos e mostra o total estimado da mesa. O pagamento continua no caixa ou com o atendente. | Mantém a primeira versão simples e sem obrigações fiscais ou de meio de pagamento. Pix entra como evolução. |

---

## 1. O que é, para quem e o que assumi

### 1.1 Objetivo

Reduzir o tempo entre "quero uma bebida" e "a bebida chegou", sem depender de o cliente conseguir chamar a atenção de alguém, e dar aos donos números que hoje não existem.

O sistema tem sucesso quando:

- um cliente que nunca viu o cardápio consegue pedir uma bebida em menos de 1 minuto, sem ajuda;
- nenhum pedido se perde, mesmo com internet instável;
- o funcionário novo entende o painel no primeiro turno, sem treinamento formal;
- o dono abre a área dele e responde em 10 segundos "o que mais vendeu esta semana?".

### 1.2 Quem usa

| Perfil | Onde | O que precisa | O que não pode acontecer |
|---|---|---|---|
| **Cliente** | Celular próprio, qualquer marca e navegador, claro ou escuro, internet fraca | Ver as bebidas com foto e preço, pedir, saber que o pedido chegou | Ficar em dúvida se o pedido foi enviado. Ser obrigado a cadastrar ou baixar algo. |
| **Funcionário do balcão** | Computador do balcão, de pé, com as mãos ocupadas, ambiente barulhento | Perceber o pedido na hora, saber onde fica a mesa, saber o que preparar | Não ver um pedido. Ter que clicar muito. |
| **Dono** | Computador ou celular, em casa ou no escritório | Números de venda e de atendimento, controle de quem mexe no cardápio | Números errados por causa de preço alterado ou bebida apagada. |

### 1.3 Premissas

Você me deu o controle, então não fiz entrevista. Estas são as suposições em que o plano se apoia. As que precisam da sua confirmação estão repetidas na [seção 18](#18-perguntas-em-aberto).

- É um restaurante só, com algo entre 10 e 40 mesas. O banco já nasce com `restaurant_id` em todas as tabelas, então atender outros restaurantes depois não exige refazer nada.
- O cardápio digital é só de bebidas por enquanto. No banco elas são "produtos" com categoria, então comida entra depois sem mudança de estrutura.
- O pagamento continua como é hoje, fora do sistema.
- O balcão tem um computador com Chrome ou Edge, caixa de som e internet.
- O cardápio físico continua existindo. Vários estados e municípios exigem isso por lei, e o QR code só pode ser um complemento (ver [seção 15.1](#151-o-que-a-lei-pede)).
- A marca (logo, cores, fonte) ainda não foi definida para este projeto. Proponho uma paleta neutra com uma cor de destaque que se troca em um lugar só.
- Os padrões de assinatura dos seus sites (GSAP + Three.js, nível Awwwards) **não** se aplicam aqui. Isto é uma ferramenta de trabalho: quem a usa quer pedir uma bebida, e não viver uma experiência. O movimento existe só para dar retorno ao toque, em CSS puro. Se você quiser um momento de marca (uma abertura animada de 1 segundo com o logo, por exemplo), ele cabe sem tocar no fluxo.

---

## 2. Como funciona de ponta a ponta

### 2.1 O caminho de um pedido

```mermaid
sequenceDiagram
    autonumber
    actor C as Cliente (celular)
    participant W as Site (Next.js na Vercel)
    participant DB as Supabase (Postgres)
    participant RT as Supabase Realtime
    actor F as Funcionário (balcão)

    C->>W: Escaneia o QR e abre /m/{token}
    W->>DB: De qual mesa é este token? (cardápio vem do cache)
    W-->>C: Cardápio com "Mesa 12" no topo
    C->>W: Envia pedido (ids, quantidades, chave única)
    W->>DB: place_order(...) valida tudo e grava
    DB-->>RT: gatilho avisa o canal do balcão
    RT-->>F: som, cartão novo, mesa piscando na planta
    W-->>C: "Pedido enviado!" e tela de acompanhamento
    F->>DB: Começar preparo
    DB-->>RT: status mudou
    RT-->>C: "Preparando"
    F->>DB: Entregue
    DB-->>RT: status mudou
    RT-->>C: "Entregue. Bom proveito!"
```

### 2.2 Estados de um pedido

```mermaid
stateDiagram-v2
    [*] --> pendente: cliente envia
    pendente --> em_preparo: funcionário clica "Começar preparo"
    em_preparo --> entregue: funcionário clica "Entregue"
    pendente --> cancelado: cliente desiste ou funcionário recusa
    em_preparo --> cancelado: funcionário cancela, com motivo
    entregue --> em_preparo: "Desfazer" (até 5 min)
    entregue --> [*]
    cancelado --> [*]
```

| Estado no banco | O cliente vê | O balcão vê |
|---|---|---|
| `pending` | Enviado | NOVO (laranja, com som até alguém clicar) |
| `preparing` | Preparando | EM PREPARO (azul) |
| `delivered` | Entregue | Sai da fila e vai para o Histórico |
| `cancelled` | "Não conseguimos atender este pedido" + motivo | Sai da fila e vai para o Histórico |

O restaurante pode ligar o **modo simples**, em que um clique leva de NOVO direto para Entregue. Recomendo começar com os dois passos, porque o "Preparando" tranquiliza o cliente.

### 2.3 A mesa e a comanda

- Cada mesa tem um **token** aleatório gravado no QR code. O token não contém o número da mesa. A ligação token e mesa fica no banco, então renumerar mesas ou trocar o QR de lugar não exige reimprimir tudo.
- O primeiro pedido de uma mesa abre uma **comanda** (sessão da mesa). Todos os pedidos seguintes, de qualquer celular daquela mesa, entram na mesma comanda.
- O funcionário fecha a comanda em "Fechar mesa" quando o cliente paga. Se esquecer, ela se fecha sozinha após 4 horas sem movimento e na virada do dia de operação. Ninguém é obrigado a administrar comandas para o sistema funcionar.

### 2.4 Camadas de segurança contra pedido perdido

| Camada | O que faz | Quando atua |
|---|---|---|
| 1. Aviso em tempo real | Gatilho no banco publica no canal privado do balcão | Caminho normal, 1 a 2 s |
| 2. Rebusca ao conectar | Toda vez que o canal conecta ou a aba volta a ficar visível, o painel busca todos os pedidos abertos | Depois de qualquer queda |
| 3. Rebusca periódica | A cada 20 s o painel busca os pedidos abertos de novo, haja aviso ou não | Sempre |
| 4. Batimento do painel | O painel grava "estou vivo" a cada 30 s. Sem painel vivo há 2 min, o cardápio para de aceitar pedidos e mostra "Chame um atendente" | Computador desligado, navegador fechado |
| 5. Alerta de demora | Pedido pendente há mais de 4 min: o cliente recebe a sugestão de chamar um atendente e o painel repete o som | Pedido ignorado |
| 6. Chave única por envio | Dois toques em "Enviar" ou uma nova tentativa após falha de rede não criam pedido em dobro | Internet ruim no celular |

---

## 3. Funcionalidades e fases

"Pedido" é o que você descreveu. "Ideia" é o que acrescentei.

### Fase 1: primeira versão que vai para o salão

| Funcionalidade | Origem | Observação |
|---|---|---|
| QR code por mesa, com código próprio | Pedido | Token aleatório, trocável sem reimprimir os demais |
| Cardápio de bebidas com foto, claro e escuro | Pedido | [Seção 5](#5-telas-do-cliente-celular) |
| Envio do pedido sem login | Pedido | |
| Painel do balcão com pedidos pendentes em tempo real | Pedido | [Seção 6](#6-telas-do-balcão-funcionários) |
| Planta 2D do salão com a mesa destacada | Pedido | Com linha-guia do balcão até a mesa |
| Funcionários editam bebidas e o que o cliente vê | Pedido | [Seção 7](#7-gestão-cardápio-mesas-e-qr-codes) |
| Estatísticas para os donos | Pedido | [Seção 8](#8-área-dos-donos) |
| Acompanhamento do pedido pelo cliente | Ideia | Tira a dúvida "será que chegou?" |
| Alerta sonoro e botão "Iniciar turno" | Ideia | O navegador só toca som depois de um clique |
| Cores por tempo de espera | Ideia | Amarelo aos 3 min e vermelho aos 6, sempre com texto |
| "Esgotado" com um clique | Ideia | Some do cardápio na hora |
| "Chamar atendente" e "Quero a conta" | Ideia | A saída humana para quem não se entende com o celular |
| Pausar pedidos pelo celular e horário de funcionamento | Ideia | Para quando o balcão está sobrecarregado ou fechado |
| Bloqueio automático se o painel estiver fora do ar | Ideia | Nunca aceitar um pedido que ninguém vai ver |
| Comanda por mesa com total estimado | Ideia | Ajuda no fechamento da conta |
| Aviso no topo do cardápio e seção "Destaques" | Ideia | "Happy hour até 19h" |
| Editor da planta (arrastar mesas) e impressão dos QR codes | Ideia | Necessário para montar o salão sem programador |
| "Pedido de teste" no painel | Ideia | Treina funcionário e confere o som no começo do turno |
| Pedido lançado pelo funcionário | Ideia | As pesquisas do [Apêndice A](#apêndice-a-o-que-a-pesquisa-de-ux-encontrou) indicam que muita gente, sobretudo acima de 55 anos, prefere não usar o QR. Sem isso, as estatísticas enxergariam só parte das vendas. |
| Imprimir o cardápio em A4 a partir do cadastro | Ideia | Atende às leis que exigem cardápio físico, sempre com os preços atuais |
| Selo "+18", avisos legais e linha da taxa de serviço | Ideia | [Seção 15.1](#151-o-que-a-lei-pede) |

### Fase 2: depois de duas a quatro semanas de uso real

| Funcionalidade | Por quê |
|---|---|
| Opções por bebida (gelo, limão, tamanho) | Substitui o campo de observação por botões |
| Histórico de alterações do cardápio | O dono vê quem mudou preço e quando |
| Avaliação de um toque após a entrega | Um dado a mais para os donos |
| Preço por horário (happy hour automático) | |
| Tela enxuta para o celular do garçom | Se houver garçons circulando |
| Inglês e espanhol | Se houver turistas |
| Várias áreas na planta (salão, varanda, mezanino) | O banco já prevê; falta a interface |

### Futuro

Pix na mesa, impressora térmica no balcão, resumo semanal para os donos por e-mail, vários restaurantes na mesma instalação, cardápio de comida.

---

## 4. Princípios de UX

### 4.1 Para o cliente

1. **Uma tarefa por tela, um botão principal por tela.** Cardápio: adicionar. Conferência: enviar. Acompanhamento: esperar.
2. **Sem cadastro, sem senha, sem app, sem teclado.** O único campo de texto do fluxo inteiro é a observação, e ela é opcional.
3. **Foto, nome e preço sempre juntos.** Quem não lê bem reconhece a garrafa.
4. **Todo botão tem palavra.** Ícone sozinho não existe. Nada de menu "hambúrguer".
5. **A mesa aparece em todas as telas.** O cliente precisa confiar que a bebida vai para o lugar certo.
6. **Todo toque tem resposta visível em até 100 ms.** O botão muda, a barra do pedido aparece, o número aumenta.
7. **Tudo se desfaz antes de enviar.** Depois de enviar, uma tela que não deixa dúvida.
8. **Palavras do dia a dia.** "Seu pedido" em vez de "carrinho". "Enviar pedido" em vez de "finalizar".
9. **Letra grande e alvo grande.** Texto de pelo menos 16 px, corpo em 18 px, botões com pelo menos 48 px de altura.
10. **Sempre existe a saída humana.** "Chamar atendente" está na primeira tela e em toda tela de erro.
11. **Funciona com internet ruim.** O cardápio chega pronto do servidor, as fotos são leves e o envio tenta de novo sem duplicar.
12. **Claro e escuro são desenhados, não herdados.** As duas versões têm cores escolhidas e contraste conferido.

### 4.2 Para o balcão

1. **Zero treinamento.** Quem sabe usar WhatsApp Web usa o painel.
2. **Pedido novo é impossível de não ver.** Som, cor e movimento ao mesmo tempo.
3. **Um clique por avanço.** Selecionar, começar, entregar.
4. **Cor nunca vem sozinha.** Sempre com palavra e ícone, por causa de daltonismo e de telas ruins.
5. **Legível a 1 ou 2 metros.** O número da mesa é o maior elemento do cartão.
6. **Se a conexão cair, a tela grita.** Faixa vermelha no topo, e o cardápio dos clientes para de aceitar pedidos.

### 4.3 Para os donos

1. **A resposta vem antes do gráfico.** Quatro números grandes no topo, com a comparação com o período anterior.
2. **Tudo tem período.** Hoje, 7 dias, 30 dias ou datas escolhidas.
3. **O número é confiável.** Preço e nome ficam gravados no pedido, então mudar o cardápio não reescreve o passado.

---

## 5. Telas do cliente (celular)

Largura de referência: 360 px. Tudo deve funcionar de 320 a 430 px, e em telas maiores o conteúdo fica numa coluna central de até 480 px.

### C1. Cardápio

Endereço: `/m/{token}`. É a tela em que o cliente cai ao escanear. Não há tela de abertura nem pop-up.

```text
┌──────────────────────────────────────┐
│ VIEIRAS                      MESA 12 │
│                                      │
│ Escolha suas bebidas e toque em      │
│ "Adicionar". A gente leva até você.  │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │    ( sino )  Chamar atendente    │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ [Cervejas] [Drinks] [Sem álcool] [Ág │
├──────────────────────────────────────┤
│ CERVEJAS     para maiores de 18 anos │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ ┌──────┐  Heineken long neck     │ │
│ │ │ foto │  330 ml, bem gelada     │ │
│ │ │      │  R$ 14,00               │ │
│ │ └──────┘         [ + Adicionar ] │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ ┌──────┐  Chope Brahma           │ │
│ │ │ foto │  Copo de 300 ml         │ │
│ │ │      │  R$ 10,00               │ │
│ │ └──────┘       [ − ]   2   [ + ] │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ ┌──────┐  Original 600 ml        │ │
│ │ │ foto │  R$ 18,00               │ │
│ │ │      │  ESGOTADO               │ │
│ │ └──────┘  Volta em breve         │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │ Ver meu pedido          R$ 20,00 │ │
│ │ 2 bebidas  tocar para conferir › │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘
```

**Estrutura**

- **Topo:** nome ou logo do restaurante à esquerda, selo "MESA 12" à direita. Logo abaixo, uma frase de instrução e o botão "Chamar atendente". Essa área rola com a página.
- **Categorias:** faixa de botões que gruda no topo ao rolar. Tocar em uma categoria rola a página até ela. A página é uma lista única com todas as bebidas, então quem só sabe rolar chega em tudo. A última categoria aparece cortada na borda para indicar que a faixa desliza.
- **Cartão da bebida:** foto quadrada de 104 px à esquerda, nome em até duas linhas, descrição curta em até duas linhas, preço, e o botão "+ Adicionar" de 48 px de altura. Tocar na foto ou no nome abre os detalhes (C2). Adicionar funciona direto da lista.
- **Depois de adicionar:** o botão vira um contador "− 2 +" no mesmo lugar, e o cartão ganha uma borda na cor de destaque. Quando o contador volta a zero, o botão "+ Adicionar" retorna.
- **Barra do pedido:** aparece na base da tela só quando há pelo menos uma bebida. Mostra quantidade e total e leva à conferência (C3). Tem 64 px de altura e respeita a área segura dos iPhones.
- **Esgotado:** o cartão fica acinzentado, sem botão, com a palavra "ESGOTADO". A bebida continua na lista para o cliente não achar que o cardápio mudou.
- **Destaques:** se houver bebidas marcadas como destaque, elas aparecem numa primeira seção "Destaques", antes das categorias.
- **Aviso:** se o restaurante tiver um aviso ativo ("Happy hour até 19h"), ele aparece numa faixa acima das categorias.
- **Pedido em andamento:** se este celular tem um pedido ainda não entregue, uma faixa no topo diz "Seu pedido está sendo preparado. Tocar para ver".
- **Bebidas alcoólicas:** a categoria leva o aviso "para maiores de 18 anos", e cada bebida alcoólica tem o selo "+18".
- **Rodapé:** linhas fixas no fim da página. "Venda de bebida alcoólica proibida para menores de 18 anos. Se beber, não dirija." Se o restaurante cobra serviço: "Taxa de serviço de 10% (opcional) não incluída nos preços." E o link "Privacidade", que abre uma nota curta: "Este cardápio não pede seu nome nem seu telefone. Guardamos no seu aparelho apenas o pedido em andamento."

**Comportamento**

- A página chega pronta do servidor. Mesmo com JavaScript lento, o cliente já lê o cardápio.
- As fotos carregam sob demanda, em caixas de tamanho fixo, para o conteúdo não pular.
- O pedido em montagem é guardado no aparelho. Se a página recarregar, ele continua lá.
- Onde o aparelho permite, adicionar dá uma vibração curta.

### C2. Detalhes da bebida

Folha que sobe da base e ocupa até 85% da tela. Traz a foto grande em 4:3, o nome, a descrição completa, o preço, o contador e o botão "Adicionar ao pedido". Fecha com "Fechar" (botão com texto), com toque fora ou com o voltar do navegador. É uma tela de apoio: o fluxo principal nunca depende dela.

### C3. Conferir o pedido

Endereço: `/m/{token}/pedido`. É um endereço de verdade para que o botão voltar do celular retorne ao cardápio em vez de sair do site.

```text
┌──────────────────────────────────────┐
│ ‹ Voltar ao cardápio                 │
│                                      │
│ Confira seu pedido                   │
│ Vamos levar para a MESA 12           │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ [foto] Chope Brahma 300 ml       │ │
│ │ R$ 10,00 cada    [ − ]  2  [ + ] │ │
│ │ Remover                 R$ 20,00 │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ [foto] Coca-Cola lata            │ │
│ │ R$ 7,00 cada     [ − ]  1  [ + ] │ │
│ │ Remover                  R$ 7,00 │ │
│ └──────────────────────────────────┘ │
│                                      │
│ Quer avisar alguma coisa? (opcional) │
│ ┌──────────────────────────────────┐ │
│ │ Ex.: sem gelo, com limão...      │ │
│ └──────────────────────────────────┘ │
│                                      │
│ Total                       R$ 27,00 │
│ Você paga no final, com o atendente. │
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │          ENVIAR PEDIDO           │ │
│ └──────────────────────────────────┘ │
│       + Adicionar mais bebidas       │
└──────────────────────────────────────┘
```

- "ENVIAR PEDIDO" tem 56 px de altura e fica fixo na base.
- Ao tocar, o botão trava e mostra "Enviando...". Se der certo, vai para C4. Se falhar, mostra a mensagem de erro no lugar e o botão vira "Tentar de novo".
- "Remover" tira a bebida e mostra por 5 segundos a faixa "Bebida removida. Desfazer".
- A frase "Você paga no final, com o atendente" responde ao medo de ser cobrado pelo celular.
- Se o restaurante cobra serviço, o total se chama "Total das bebidas" e leva embaixo a linha "Taxa de serviço de 10% (opcional) não incluída". A taxa nunca é somada sem aviso.
- Se houver bebida alcoólica, aparece a linha: "Bebidas alcoólicas só para maiores de 18 anos. O atendente pode pedir um documento."
- Se alguma bebida esgotar entre a escolha e o envio, o servidor recusa e a tela aponta qual: "A Heineken acabou de esgotar. Tire do pedido para continuar."
- Observação: até 140 caracteres. Na fase 2, vira botões de opção por bebida.

### C4. Pedido enviado e acompanhamento

Endereço: `/m/{token}/acompanhar/{id}`. O identificador do pedido fica no endereço para a tela funcionar mesmo se o navegador perder os dados guardados (acontece em navegadores embutidos, como o leitor de QR da Central de Controle do iPhone).

```text
┌──────────────────────────────────────┐
│                ( ✓ )                 │
│           Pedido enviado!            │
│        Pedido nº 27 · MESA 12        │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ (✓) Enviado                21:46 │ │
│ │  │                               │ │
│ │ (●) Preparando             agora │ │
│ │  │                               │ │
│ │ ( ) Entregue na mesa             │ │
│ └──────────────────────────────────┘ │
│                                      │
│ Você não precisa fazer mais nada.    │
│ Vamos levar as bebidas até você.     │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ 2× Chope Brahma 300 ml           │ │
│ │ 1× Coca-Cola lata                │ │
│ │ Total                   R$ 27,00 │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │        PEDIR MAIS BEBIDAS        │ │
│ └──────────────────────────────────┘ │
│           Chamar atendente           │
└──────────────────────────────────────┘
```

- A linha do tempo se atualiza sozinha. Ao mudar de passo, o novo passo pulsa uma vez.
- Enquanto o pedido estiver "Enviado", existe um link discreto "Cancelar pedido". Depois que o balcão começa o preparo, o link some.
- Pendente há mais de 4 minutos: aparece "Está demorando mais que o normal. Se preferir, chame um atendente."
- Cancelado pelo balcão: faixa vermelha "Não conseguimos atender este pedido: [motivo]. Fale com um atendente."
- Entregue: "Entregue. Bom proveito!" e o botão "Pedir mais bebidas".

### C5. Chamar atendente

```text
┌──────────────────────────────────────┐
│ (cardápio escurecido ao fundo)       │
│                                      │
├──────────────────────────────────────┤
│ Como podemos ajudar?        ✕ Fechar │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │         PRECISO DE AJUDA         │ │
│ │   Um atendente vem até a mesa    │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │          QUERO A CONTA           │ │
│ │    Levamos a conta até a mesa    │ │
│ └──────────────────────────────────┘ │
│                                      │
│               Cancelar               │
└──────────────────────────────────────┘
```

Depois do toque: "Pronto! Um atendente já vem até a Mesa 12." Um mesmo celular não consegue abrir um segundo chamado do mesmo tipo enquanto o primeiro estiver aberto. O botão mostra "Atendente a caminho".

### C6. Estados especiais

| Situação | O que o cliente vê |
|---|---|
| QR inválido ou mesa desativada | "Não reconhecemos este código. Chame um atendente, por favor." |
| Restaurante fechado ou fora do horário | Cardápio visível, botões de adicionar trocados por "Pedidos pelo celular abrem às 18h" |
| Pedidos pausados pelo balcão | Cardápio visível, faixa "No momento, peça direto com o atendente" |
| Painel do balcão fora do ar | Igual a pedidos pausados |
| Celular sem internet | "Sem internet. Confira o Wi-Fi ou os dados do celular." O pedido montado fica guardado. |
| Falha ao enviar | "Não conseguimos enviar. Toque em Tentar de novo. Se preferir, chame um atendente." |
| Cardápio vazio | "O cardápio está sendo atualizado. Chame um atendente." |
| Página aberta há muito tempo | Ao enviar, o servidor confere preços e disponibilidade de novo e mostra o que mudou |

---

## 6. Telas do balcão (funcionários)

Resolução mínima: 1280 × 720. Ideal: 1920 × 1080. Em tablet deitado (1024 × 768), o detalhe do pedido abre por cima da planta.

### S0. Entrar e iniciar turno

- **Entrar:** e-mail e senha, com "manter conectado" ligado. Não existe cadastro público. Quem cria contas é o dono.
- **Iniciar turno:** ao abrir o painel, uma tela cheia com um único botão grande, "INICIAR TURNO". Esse clique libera o som do navegador, toca o alerta uma vez para conferência ("Ouviu o som?"), pede para manter a tela acesa e oferece tela cheia. Sem esse clique o navegador bloqueia o áudio, então ele não é opcional.
- **Pedido de teste:** botão que cria um pedido falso na "Mesa 0". Serve para treinar e para conferir o som no começo do turno. Pedidos de teste não entram nas estatísticas.

### S1. Pedidos (tela principal)

Endereço: `/balcao`.

```text
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ VIEIRAS   [PEDIDOS]   Mesas   Cardápio   Histórico          Som ligado   ● Conectado   21:47 │
├────────────────────────┬────────────────────────────────────────┬────────────────────────────┤
│ NOVOS (2)              │ SALÃO                       [ − ] [ + ]│ PEDIDO Nº 27 · MESA 12     │
│ ┌────────────────────┐ │                                        │ NOVO · chegou há 1 min     │
│ │▌MESA 12    há 1 min│ │   ┌──────────┐          ENTRADA        │                            │
│ │ 2× Chope Brahma    │ │   │  BALCÃO  │             ▼           │ ┌────┐ 2× Chope Brahma     │
│ │ 1× Coca-Cola lata  │ │   │ você está│                         │ │foto│    Copo de 300 ml   │
│ └────────────────────┘ │   │   aqui   │   ( 1 )  ( 2 )  ( 3 )   │ └────┘                     │
│ ┌────────────────────┐ │   └────┬─────┘                         │ ┌────┐ 1× Coca-Cola lata   │
│ │ MESA 4     há 3 min│ │        ·                               │ │foto│    Lata 350 ml      │
│ │ 1× Caipirinha limão│ │        ·          [ 10 ]  [ 11 ]       │ └────┘                     │
│ └────────────────────┘ │        ·                               │ Obs.: "com gelo e limão"   │
│                        │        ·········▶ ╔══════╗  [ 13 ]     │ +18 · conferir a idade     │
│ EM PREPARO (1)         │                   ║  12  ║             │                            │
│ ┌────────────────────┐ │   ( 4 )  ( 5 )    ╚══════╝             │ ┌────────────────────────┐ │
│ │ MESA 7     há 5 min│ │                                        │ │    COMEÇAR PREPARO     │ │
│ │ 3× Heineken        │ │  livre · ocupada · NOVO PEDIDO         │ └────────────────────────┘ │
│ └────────────────────┘ │  em preparo · chamando atendente       │  Recusar pedido            │
└────────────────────────┴────────────────────────────────────────┴────────────────────────────┘
```

**Coluna da esquerda: a fila**

- Dois grupos: NOVOS em cima, EM PREPARO embaixo. O mais antigo fica no topo de cada grupo.
- Cada cartão mostra o número da mesa em letra grande (28 a 32 px), há quanto tempo chegou e o resumo das bebidas. Dá para saber o que preparar sem clicar em nada.
- A faixa lateral do cartão muda com o tempo de espera, e a palavra muda junto:

| Espera | Faixa | Texto |
|---|---|---|
| até 3 min | cor do estado | "há 2 min" |
| 3 a 6 min | amarela | "há 4 min · atenção" |
| mais de 6 min | vermelha, pulsando | "há 7 min · ATRASADO" |

Os limites de 3 e 6 minutos são configuráveis pelo dono.

- Chamados de atendente e pedidos de conta entram no topo da fila, em roxo: "MESA 9 · CHAMANDO ATENDENTE" com o botão "Atendido".

**Coluna do meio: a planta**

- Mostra o salão inteiro com as mesas e os pontos fixos: balcão ("você está aqui"), entrada, banheiros, cozinha.
- Cada mesa leva o número e um estado: livre (contorno), ocupada (preenchida suave), novo pedido (laranja pulsando), em preparo (azul), chamando atendente (roxo).
- Ao selecionar um pedido, a mesa ganha um anel grosso e uma **linha pontilhada liga o balcão até ela**. É uma linha reta: o objetivo é apontar a direção.
- Clicar numa mesa na planta seleciona o pedido mais antigo dela ou, se não houver pedido, abre a comanda (S2).

**Coluna da direita: o pedido selecionado**

- Bebidas com foto de 72 px, quantidade em destaque ("2×") e nome. A observação do cliente aparece em fundo amarelo.
- Um botão principal de 64 px de altura, que muda conforme o estado: "COMEÇAR PREPARO" e depois "MARCAR COMO ENTREGUE".
- Se o pedido tem bebida alcoólica, aparece o selo "+18 · conferir a idade". Pela lei, responde quem entrega a bebida.
- "Recusar pedido" é um link secundário. Pede um motivo em um toque: "Bebida acabou", "Mesa vazia ou engano", "Outro".
- Sem pedido selecionado, a coluna mostra o resumo do turno: pedidos entregues hoje, tempo médio e bebidas esgotadas.

**Barra do topo**

- Navegação com poucas palavras: Pedidos, Mesas, Cardápio, Histórico. Para o dono aparecem também Estatísticas, Equipe e Configurações.
- **Som:** ligado ou em silêncio. Para silenciar é preciso escolher 5 ou 15 minutos, e o som volta sozinho.
- **Conexão:** "● Conectado" em verde. Se cair: faixa vermelha por toda a largura, "SEM CONEXÃO. Os pedidos novos não estão chegando. Confira a internet." Quando volta: "Reconectado. Pedidos atualizados."
- **Pausar pedidos:** botão com confirmação, "Pausar pedidos pelo celular por 10, 20 ou 30 minutos".
- **Esgotados:** atalho que abre a lista de bebidas com busca e um interruptor por bebida.

**Som**

- Pedido novo: toque de dois tons, com cerca de meio segundo. Repete a cada 20 s enquanto existir pedido novo que ninguém clicou.
- Chamado de atendente: um toque diferente, de um tom só.
- Pedido atrasado: o toque de pedido novo volta a tocar.

**Teclado (opcional, para quem pega prática):** setas para cima e para baixo percorrem a fila, Enter avança o pedido selecionado.

### S2. Mesas

Endereço: `/balcao/mesas`. A planta ocupa a tela toda. Cada mesa ocupada mostra há quanto tempo a comanda está aberta e o total estimado. Clicar numa mesa abre a comanda à direita: todos os pedidos, o total com o aviso "estimado, não é documento fiscal", e os botões "Lançar pedido", "Fechar mesa" e "Bloquear pedidos desta mesa".

"Lançar pedido" abre o mesmo cardápio do cliente em formato compacto, para o funcionário registrar o que foi pedido de boca. O pedido entra na fila como qualquer outro, marcado "lançado pelo balcão".

### S3. Histórico

Endereço: `/balcao/historico`. Lista dos pedidos entregues e cancelados do dia de operação, do mais recente para o mais antigo, com busca por mesa. Cada linha tem "Desfazer" durante 5 minutos após a entrega, para corrigir cliques errados.

---

## 7. Gestão: cardápio, mesas e QR codes

Quem tem acesso: todos os funcionários editam cardápio e avisos. Planta, QR codes, equipe e configurações ficam com o dono (ajustável).

### G1. Cardápio

Endereço: `/gestao/cardapio`.

```text
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│ VIEIRAS   Pedidos   Mesas   [CARDÁPIO]   Histórico                  Ver como o cliente vê ↗ │
├──────────────────────┬──────────────────────────────────────────────────────────────────────┤
│ CATEGORIAS           │ CERVEJAS (5)                                        [ + Nova bebida ]│
│ [ Cervejas     5 ]   │                                                                      │
│   Drinks       9     │ [foto] Heineken long neck      R$ 14,00   Disponível [●━]   Editar   │
│   Sem álcool   8     │ [foto] Chope Brahma 300 ml     R$ 10,00   Disponível [●━]   Editar   │
│   Águas        3     │ [foto] Original 600 ml         R$ 18,00   ESGOTADO   [━○]   Editar   │
│   Cafés        4     │ [foto] Stella Artois 330 ml    R$ 13,00   Disponível [●━]   Editar   │
│                      │ (sem foto) Brahma lata         R$  8,00   Disponível [●━]   Editar   │
│ [ + Nova categoria ] │     ↑ "sem foto" aparece em laranja: toda bebida deve ter foto       │
│                      │                                                                      │
│ AVISO NO CARDÁPIO    │ Arraste as linhas para mudar a ordem que o cliente vê.               │
│ "Happy hour até 19h" │                                                                      │
│ [ Editar aviso ]     │                                                                      │
│                      │                                                                      │
│ [ Imprimir cardápio ]│                                                                      │
└──────────────────────┴──────────────────────────────────────────────────────────────────────┘
```

- O interruptor "Disponível / Esgotado" age na hora, sem botão de salvar, e mostra "Salvo".
- "Ver como o cliente vê" abre o cardápio real numa moldura de celular.
- Arrastar reordena bebidas e categorias.
- Bebida sem foto recebe um selo laranja "sem foto" e um contador no topo: "2 bebidas sem foto".
- Apagar uma bebida não a remove do banco. Ela é arquivada, e as estatísticas antigas continuam corretas.
- "Imprimir cardápio" gera uma página A4 com categorias, nomes e preços, pronta para imprimir. É o cardápio físico que a lei exige em vários lugares, sempre igual ao digital.

### G2. Editar bebida

Painel lateral com poucos campos, nesta ordem:

1. **Foto.** Área grande "Clique para escolher uma foto ou arraste aqui". No celular, abre a câmera. O sistema recorta em quadrado, reduz e comprime antes de enviar ([seção 13](#13-fotos-das-bebidas)).
2. **Nome** (obrigatório, até 40 caracteres).
3. **Descrição curta** (opcional, até 80 caracteres). Exemplo: "330 ml, bem gelada".
4. **Preço** em reais, com máscara "R$ 0,00".
5. **Categoria.**
6. **Contém álcool** (sim ou não).
7. **Destaque** (sim ou não).
8. **Disponível** (sim ou não).
9. **Origem da foto** (opcional): "foto própria", ou o link e o crédito da imagem. Fica guardado para o caso de alguém perguntar de onde ela veio.

À direita, uma prévia ao vivo do cartão como o cliente vai ver, em claro e em escuro. Botões "Salvar" e "Cancelar". Erros aparecem ao lado do campo, em frase simples: "Coloque o preço da bebida."

### G3. Mesas e planta

Endereço: `/gestao/mesas`.

```text
┌────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Mesas e planta                                 [ Desfazer ]  [ Salvar ]  [ Imprimir QR codes ] │
├──────────────────────┬────────────────────────────────────────────────┬────────────────────────┤
│ ADICIONAR            │ · · · · · · · · · · · · · · · · · · · · · ·    │ MESA 12                │
│ [ ○ Mesa redonda  ]  │ ·  ┌────────┐                    ENTRADA       │ Número   [ 12 ]        │
│ [ □ Mesa quadrada ]  │ ·  │ BALCÃO │                                  │ Lugares  [  4 ]        │
│ [ ▭ Mesa comprida ]  │ ·  └────────┘      (1)   (2)   (3)             │ Formato  [ Quadrada ]  │
│                      │ ·                                              │                        │
│ PONTOS FIXOS         │ ·   [10]  [11]  ╔════╗                         │ [ Girar ]              │
│ [ Balcão   ]         │ ·               ║ 12 ║ ← selecionada           │ [ Duplicar ]           │
│ [ Entrada  ]         │ ·   (4)   (5)   ╚════╝                         │ [ Remover ]            │
│ [ Banheiro ]         │ ·                                              │                        │
│ [ Cozinha  ]         │ · · · · · · · · · · · · · · · · · · · · · ·    │ QR CODE DA MESA        │
│ [ Parede   ]         │  As peças grudam na grade ao soltar.           │ [ Ver ] [ Gerar novo ] │
└──────────────────────┴────────────────────────────────────────────────┴────────────────────────┘
```

- Arrastar para mover, alças para redimensionar, grade de 20 px para alinhar sem esforço.
- Mesa nova recebe o próximo número livre.
- As mudanças ficam em rascunho até o clique em "Salvar". O painel do balcão só passa a mostrar a planta nova depois disso.
- "Gerar novo" troca o token da mesa e invalida o QR antigo. Pede confirmação: "O QR code impresso desta mesa vai parar de funcionar."
- O balcão é obrigatório na planta, porque a linha-guia parte dele.

### G4. Imprimir QR codes

Página pronta para impressão, sem biblioteca de PDF: o navegador imprime ou salva em PDF. Dois modelos, um QR por mesa: plaquinha A6 para display de acrílico e etiqueta de 7 × 7 cm. O conteúdo de cada peça está na [seção 14](#14-qr-code-físico).

### G5. Avisos e funcionamento

- Aviso do topo do cardápio: texto de até 80 caracteres e um interruptor.
- Horário em que o cardápio aceita pedidos, por dia da semana.
- Interruptor geral "Aceitar pedidos pelo celular".

---

## 8. Área dos donos

### D1. Estatísticas

Endereço: `/dono`. Funciona em computador e em celular (no celular, os blocos empilham).

```text
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ VIEIRAS · Estatísticas                  [ Hoje ] [ 7 dias ] [ 30 dias ] [ Escolher datas ] │
├──────────────────────┬──────────────────────┬──────────────────────┬───────────────────────┤
│ BEBIDAS VENDIDAS     │ VENDAS REGISTRADAS   │ PEDIDOS              │ TEMPO ATÉ ENTREGAR    │
│ 412                  │ R$ 5.830,00          │ 187                  │ 4 min 20 s            │
│ ▲ 12% vs. anterior   │ ▲ 8%                 │ ▲ 15%                │ ▼ 30 s (melhorou)     │
├──────────────────────┴──────────────────────┼──────────────────────┴───────────────────────┤
│ BEBIDAS POR DIA                             │ MAIS VENDIDAS                                │
│  80 ┤                 ▇▇  ▇▇                │ 1. [foto] Chope Brahma 300 ml ██████████  96 │
│  60 ┤             ▇▇  ▇▇  ▇▇                │ 2. [foto] Heineken long neck  ████████    71 │
│  40 ┤     ▇▇  ▇▇  ▇▇  ▇▇  ▇▇  ▇▇            │ 3. [foto] Caipirinha de limão ██████      54 │
│  20 ┤ ▇▇  ▇▇  ▇▇  ▇▇  ▇▇  ▇▇  ▇▇            │ 4. [foto] Coca-Cola lata      █████       47 │
│     └────────────────────────────           │ 5. [foto] Água com gás        ███         29 │
│       seg ter qua qui sex sáb dom           │ [ por quantidade ] [ por valor ]   ver todas │
├─────────────────────────────────────────────┼──────────────────────────────────────────────┤
│ HORÁRIOS DE PICO (bebidas por hora)         │ MESAS QUE MAIS PEDEM                         │
│       18h 19h 20h 21h 22h 23h 00h           │ (a planta do salão, com as mesas pintadas    │
│  qui   ░   ▒   ▓   ▓   ▒   ░   ░            │  da mais clara à mais escura)                │
│  sex   ░   ▒   ▓   █   █   ▓   ▒            │                                              │
│  sáb   ▒   ▓   █   █   █   ▓   ▒            │ MENOS VENDIDAS                               │
│  dom   ▒   ▒   ▓   ▒   ░   ░   ░            │ Licor 43 · 0     Água tônica · 2             │
└─────────────────────────────────────────────┴──────────────────────────────────────────────┘
```

**Números do topo** (todos comparados com o período anterior de mesma duração)

| Indicador | Como é calculado |
|---|---|
| Bebidas vendidas | Soma das quantidades dos pedidos entregues |
| Vendas registradas | Soma de quantidade × preço gravado no pedido, só dos entregues, separando o que veio pelo celular do que foi lançado pelo balcão. É estimativa: o pagamento acontece fora do sistema. |
| Pedidos | Quantidade de pedidos entregues |
| Tempo até entregar | Média entre o envio e o clique em "Entregue" |

**Blocos**

| Bloco | Pergunta que responde |
|---|---|
| Bebidas por dia | "Como foi a semana?" Barras por dia de operação. |
| Mais vendidas | "O que não pode faltar?" Top 10 por quantidade ou por valor, com foto. |
| Menos vendidas | "O que posso tirar do cardápio?" Inclui as que não venderam nada. |
| Horários de pico | "Quando preciso de mais gente?" Mapa de calor de dia da semana por hora. |
| Mesas que mais pedem | "Que parte do salão rende mais?" A própria planta, colorida por volume. |
| Por categoria | "Quanto vem de cerveja, de drinks, de sem álcool?" |
| Atendimento | Tempo até começar o preparo, tempo até entregar, pedidos atrasados (acima do limite), cancelados e motivos. |
| Ticket | Valor médio por pedido e por comanda. |
| Chamados | Quantos "chamar atendente" e "quero a conta", e quanto tempo levaram. |

**Detalhes que evitam número errado**

- **Dia de operação:** bar passa da meia-noite. Uma venda à 1h de sábado conta na sexta. O dia vira às 5h (configurável).
- **Fuso:** tudo é agregado em `America/Sao_Paulo`.
- **Preço e nome gravados no pedido:** mudar o preço ou arquivar a bebida não altera vendas passadas.
- **Pedidos de teste e cancelados** ficam fora das vendas. Cancelados têm contagem própria.
- **Exportar:** botão "Baixar planilha (CSV)" do período.

### D2. Equipe

Lista de contas com nome, e-mail, papel (Funcionário ou Dono) e situação. O dono convida por e-mail e desativa contas. Recomendo uma conta "Balcão" compartilhada para o computador do balcão e contas individuais para os donos.

### D3. Configurações

Nome e logo, cor de destaque, horário, virada do dia de operação, limites de tempo (atenção e atraso), modo simples, e os textos de aviso.

---

## 9. Identidade visual e design system

A marca ainda não foi definida, então isto é uma base neutra. A cor de destaque (`--primary`) é um único par de valores, e trocá-la pela cor do restaurante leva minutos. O contraste precisa ser conferido de novo após a troca.

### 9.1 Cores

Todas as razões de contraste abaixo foram calculadas pela fórmula da WCAG. Referência: 4,5:1 é o mínimo para texto comum (nível AA) e 7:1 é o nível AAA.

**Tema claro**

| Token | Hex | Uso | Contraste |
|---|---|---|---|
| `--bg` | `#FAFAF7` | Fundo da página | |
| `--surface` | `#FFFFFF` | Cartões | |
| `--surface-2` | `#F1F0EA` | Fundo de foto, campos, áreas secundárias | |
| `--text` | `#1B1B18` | Texto principal | 17,3:1 sobre `--surface` |
| `--text-muted` | `#55554E` | Descrições | 7,5:1 sobre `--surface` |
| `--border` | `#D6D5CC` | Divisórias decorativas | |
| `--border-strong` | `#8C8B82` | Contorno de botões e campos | 3,4:1 sobre `--surface` |
| `--primary` | `#0B6B50` | Botão principal, selecionado | 6,5:1 com texto branco |
| `--on-primary` | `#FFFFFF` | Texto sobre `--primary` | |
| `--primary-soft` | `#DDF3EA` | Fundo do cartão já adicionado | 5,6:1 com texto `--primary` |
| `--danger` | `#B3261E` | Erros, cancelar | 6,5:1 com texto branco |
| `--warning-bg` / `--warning-text` | `#FFF1CC` / `#6B4400` | Avisos, observação do cliente | 7,6:1 |

**Tema escuro**

| Token | Hex | Uso | Contraste |
|---|---|---|---|
| `--bg` | `#121210` | Fundo da página | |
| `--surface` | `#1D1D1A` | Cartões | |
| `--surface-2` | `#292925` | Áreas secundárias | |
| `--text` | `#F4F3EE` | Texto principal | 15,2:1 sobre `--surface` |
| `--text-muted` | `#B8B7AE` | Descrições | 8,4:1 sobre `--surface` |
| `--border` | `#3B3B36` | Divisórias decorativas | |
| `--border-strong` | `#7D7C74` | Contorno de botões e campos | 4,0:1 sobre `--surface` |
| `--primary` | `#3DD9A0` | Botão principal | 9,0:1 com texto `#04261B` |
| `--on-primary` | `#04261B` | Texto sobre `--primary` | |
| `--primary-soft` | `#12382C` | Fundo do cartão já adicionado | 8,7:1 com texto `#7CE8BF` |
| `--danger` | `#FF8A80` | Erros | 7,5:1 com texto `#3B0A06` |
| `--warning-bg` / `--warning-text` | `#3A2E0A` / `#FFD877` | Avisos | 9,7:1 |

**Estados no painel do balcão** (fundo cheio com texto por cima, sempre acompanhados da palavra)

| Estado | Claro | Escuro | Contraste do texto |
|---|---|---|---|
| Novo | `#C2410C` com texto branco | `#FB923C` com texto `#1D1D1A` | 5,2:1 e 7,5:1 |
| Em preparo | `#1D4ED8` com texto branco | `#7AA2FF` com texto `#1D1D1A` | 6,7:1 e 6,8:1 |
| Entregue | `--primary` | `--primary` | 6,5:1 e 9,0:1 |
| Atrasado | `--danger` | `--danger` | 6,5:1 e 7,5:1 |
| Chamando atendente | `#6D28D9` com texto branco | `#B79CFF` com texto `#1D1D1A` | 7,1:1 e 7,4:1 |

### 9.2 Claro e escuro sem surpresa

- O cardápio do cliente segue o tema do aparelho. Não há botão de tema no cardápio: é uma decisão a menos para o cliente.
- A página declara os dois temas com `<meta name="color-scheme" content="light dark">`, colocada antes do CSS, e com `color-scheme: light dark` no `:root`. Essa declaração só ajusta o que pertence ao navegador (fundo inicial, barras de rolagem, campos). As cores do site são definidas por nós, **todas**, nos dois temas, com `prefers-color-scheme`.
- Navegadores com "escuro forçado" (o tema escuro automático do Chrome no Android e o modo escuro do Samsung Internet) recolorem por conta própria os sites que não têm tema escuro. Ter um tema escuro próprio e declarado é o que o Chrome recomenda para não sofrer essa recoloração. No Samsung Internet há relatos de inversão mesmo com a declaração, dependendo da versão, então o teste em aparelho real da [seção 16.1](#161-aparelhos-e-navegadores) é obrigatório. Todo componente importante tem cor de fundo e cor de texto explícitas.
- Nenhum texto fica sobre foto. Nenhuma informação depende só de sombra, porque sombra some no escuro. A separação entre cartões vem de borda e de diferença de fundo.
- Toda foto de bebida é gravada com fundo opaco ([seção 13](#13-fotos-das-bebidas)). Garrafa escura com fundo transparente desapareceria no tema escuro.
- Ícones são SVG com `currentColor`, e herdam a cor do texto nos dois temas.
- O painel do balcão tem um seletor claro ou escuro próprio, porque a luz do bar muda ao longo da noite.

### 9.3 Tipografia

**Família:** Atkinson Hyperlegible Next, criada pelo Braille Institute para leitura fácil por pessoas com baixa visão. As letras e os números que costumam se confundir (1, l, I, 0, O) têm desenhos bem diferentes, o que importa num cardápio cheio de preços. É gratuita no Google Fonts, variável, e seria servida pelo próprio site com `next/font`. Confirmar na implementação que a versão "Next" variável está disponível; a alternativa é a Atkinson Hyperlegible clássica, em 400 e 700.

**Reserva:** `system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`. Se a fonte não carregar, o site fica com a fonte do aparelho, que o cliente já conhece.

Se o restaurante tiver fonte de marca, ela entra só no nome do restaurante e nos títulos de categoria. Corpo, preços e botões ficam na Atkinson.

**Escala do cardápio (cliente).** Tudo em `rem`, para respeitar quem aumentou a letra do celular. O zoom do navegador nunca é bloqueado.

| Elemento | Tamanho | Peso | Entrelinha |
|---|---|---|---|
| Título de categoria | 1,5 rem (24 px) | 800 | 1,2 |
| Nome da bebida | 1,25 rem (20 px) | 700 | 1,25 |
| Preço | 1,25 rem (20 px) | 700, números tabulares | 1,25 |
| Corpo e botões | 1,125 rem (18 px) | 400 e 700 | 1,45 |
| Descrição da bebida | 1 rem (16 px) | 400 | 1,4 |
| Menor texto permitido | 1 rem (16 px) | | |

**Escala do painel (balcão).** Base de 16 px. Número da mesa no cartão: 28 a 32 px, peso 800. Bebidas no detalhe: 20 px. Relógios e tempos: números tabulares, para não tremerem ao mudar.

### 9.4 Medidas

| Item | Valor |
|---|---|
| Grade de espaçamento | múltiplos de 4 px |
| Margem lateral da página (cliente) | 16 px |
| Espaço entre cartões | 12 px |
| Raio de cartões e botões | 14 px e 12 px |
| Altura de botão comum | 48 px |
| Altura de botão principal (cliente) | 56 px |
| Botões "−" e "+" | 48 × 48 px, com 8 px entre eles e o número |
| Barra do pedido | 64 px + área segura do aparelho |
| Foto no cartão da bebida | 104 × 104 px |
| Foto no detalhe do balcão | 72 × 72 px |

### 9.5 Movimento

Só CSS, só para responder ao toque ou chamar atenção do balcão.

| O que anima | Gatilho | Duração | Sensação |
|---|---|---|---|
| Botão "Adicionar" vira contador | Toque | 150 ms | Sai rápido, desacelera |
| Barra do pedido sobe | Primeira bebida | 200 ms | Desliza de baixo |
| Total da barra | Mudança de quantidade | 180 ms | Leve aumento e volta |
| Folhas (detalhes, chamar atendente) | Abrir e fechar | 220 ms | Desliza de baixo |
| Marca de confirmação | Pedido enviado | 400 ms | Traço se desenha uma vez |
| Passo da linha do tempo | Mudança de estado | 600 ms | Pulsa uma vez |
| Cartão novo na fila do balcão | Pedido chega | 250 ms | Desliza de cima |
| Mesa com pedido novo | Enquanto ninguém clica | ciclo de 1,2 s | Anel pulsando |
| Linha-guia balcão até a mesa | Seleção | 300 ms | Se desenha do balcão para a mesa |

Com `prefers-reduced-motion`, tudo vira troca imediata ou esmaecimento curto, e o anel da mesa fica fixo em vez de pulsar.

### 9.6 Componentes

**Cliente:** Topo com selo da mesa, Instrução, Botão chamar atendente, Faixa de categorias, Cartão de bebida (normal, adicionado, esgotado), Contador, Barra do pedido, Folha de detalhes, Linha de conferência, Campo de observação, Linha do tempo, Faixa de aviso, Mensagem de erro, Esqueleto de carregamento.

**Balcão e gestão:** Barra do topo, Indicador de conexão, Cartão de pedido (novo, em preparo, atenção, atrasado), Cartão de chamado, Planta (mesa, ponto fixo, linha-guia, legenda), Painel de detalhe, Botão de avanço, Interruptor, Linha de bebida, Painel de edição, Envio de foto, Tela de turno.

**Donos:** Seletor de período, Número com comparação, Barras por dia, Lista ordenada com foto, Mapa de calor, Planta colorida, Tabela com exportação.

---

## 10. Textos da interface

Tom: de atendente simpático, com frase curta e verbo no começo. "Você" e "a gente". Sem termos de internet.

| Em vez de | Usar |
|---|---|
| Carrinho | Seu pedido |
| Finalizar, checkout | Enviar pedido |
| Item, produto | Bebida |
| Indisponível | Esgotado |
| Status | (nenhuma palavra; a linha do tempo fala por si) |
| Erro 500, falha na requisição | Não conseguimos enviar |
| Garçom | Atendente |

**Cliente**

| Lugar | Texto |
|---|---|
| Instrução do topo | Escolha suas bebidas e toque em "Adicionar". A gente leva até você. |
| Botão de adicionar | + Adicionar |
| Barra do pedido | Ver meu pedido · 2 bebidas · R$ 20,00 |
| Título da conferência | Confira seu pedido |
| Subtítulo | Vamos levar para a Mesa 12 |
| Observação | Quer avisar alguma coisa? (opcional) |
| Pagamento | Você paga no final, com o atendente. |
| Botão principal | Enviar pedido |
| Enviando | Enviando... |
| Sucesso | Pedido enviado! |
| Depois do sucesso | Você não precisa fazer mais nada. Vamos levar as bebidas até você. |
| Passos | Enviado · Preparando · Entregue na mesa |
| Entregue | Entregue. Bom proveito! |
| Demora | Está demorando mais que o normal. Se preferir, chame um atendente. |
| Chamado enviado | Pronto! Um atendente já vem até a Mesa 12. |
| Sem internet | Sem internet. Confira o Wi-Fi ou os dados do celular. |
| Falha ao enviar | Não conseguimos enviar. Toque em "Tentar de novo". Se preferir, chame um atendente. |
| Esgotou no caminho | A Heineken acabou de esgotar. Tire do pedido para continuar. |
| Álcool | Bebidas alcoólicas só para maiores de 18 anos. O atendente pode pedir um documento. |

**Balcão**

| Lugar | Texto |
|---|---|
| Tela de turno | Iniciar turno |
| Conferência do som | Ouviu o som? · Sim, ouvi · Não ouvi |
| Fila vazia | Nenhum pedido esperando. |
| Botões de avanço | Começar preparo · Marcar como entregue |
| Recusa | Recusar pedido · Bebida acabou · Mesa vazia ou engano · Outro |
| Sem conexão | SEM CONEXÃO. Os pedidos novos não estão chegando. Confira a internet. |
| Reconectado | Reconectado. Pedidos atualizados. |
| Som bloqueado | O som está desligado neste navegador. Clique aqui para ligar. |

---

## 11. Arquitetura técnica

Os itens marcados com (verificado) foram conferidos na documentação oficial em 13/11/2026. As fontes estão no [Apêndice C](#apêndice-c-fontes).

### 11.1 Stack

| Camada | Escolha | Por quê |
|---|---|---|
| Framework | **Next.js 16.4**, App Router, TypeScript, React 19 (verificado: é a linha estável atual) | O cardápio chega pronto do servidor, as rotas de servidor validam os pedidos, e o deploy na Vercel é direto |
| Estilo | Tailwind CSS 4 com os tokens da [seção 9](#9-identidade-visual-e-design-system) em variáveis CSS | Os dois temas ficam em um lugar só |
| Componentes do painel | shadcn/ui (Radix) | Acessíveis e rápidos de montar. O cardápio do cliente usa componentes próprios e leves. |
| Banco, contas, tempo real, arquivos | **Supabase**, região `sa-east-1` (São Paulo) (verificado: disponível) | Você já conhece |
| Hospedagem | **Vercel**, funções na região `gru1` (São Paulo) (verificado: existe, e precisa ser configurada porque o padrão é `iad1`, nos EUA) | Site e banco na mesma cidade |
| Planta 2D | SVG com Pointer Events, sem biblioteca | São dezenas de formas. SVG fica nítido em qualquer tela e aceita CSS. |
| Gráficos | Recharts | Simples e suficiente |
| Validação | Zod | A mesma regra no formulário e no servidor |
| QR code | Biblioteca `qrcode` gerando SVG (a confirmar na implementação) | |
| Testes | Vitest e Playwright | |
| Erros em produção | Sentry | Saber de uma falha antes de o restaurante ligar |

### 11.2 Mapa de endereços

```text
Cliente (público)
  /m/[token]                      cardápio
  /m/[token]/pedido               conferir e enviar
  /m/[token]/acompanhar/[id]      acompanhamento

Equipe (precisa entrar)
  /entrar
  /balcao                         pedidos + planta
  /balcao/mesas                   planta + comandas
  /balcao/historico
  /gestao/cardapio
  /gestao/cardapio/imprimir       cardápio em A4 para impressão
  /gestao/mesas                   editor da planta + QR codes   (dono)
  /gestao/avisos

Dono
  /dono                           estatísticas
  /dono/equipe
  /dono/configuracoes

Servidor
  POST /api/pedidos               cria pedido
  GET  /api/pedidos/[id]          estado de um pedido
  POST /api/pedidos/[id]/cancelar cancela enquanto pendente
  POST /api/chamados              chamar atendente ou pedir a conta
  proxy.ts                        renova a sessão e protege /balcao, /gestao e /dono
```

No Next.js 16, o arquivo `middleware.ts` passou a se chamar `proxy.ts` (verificado).

### 11.3 Como o cliente fala com o sistema

- **O celular do cliente nunca recebe credencial do banco para escrever.** Ele chama rotas do próprio site. A rota valida a entrada com Zod e chama a função `place_order` no Postgres usando a chave secreta, que só existe no servidor.
- **Preço nunca vem do celular.** O cliente manda identificadores e quantidades. A função lê os preços no banco.
- **Cardápio em cache.** A página do cardápio usa o cache do Next.js (`'use cache'`) com uma etiqueta por restaurante. Quando um funcionário salva uma bebida ou marca "Esgotado", a ação do servidor chama `updateTag`, e o próximo cliente já vê a mudança (verificado: é o modelo de cache recomendado no Next 16). A consulta "de qual mesa é este token" é a única que vai ao banco em cada visita.
- **Identificador do aparelho.** Na primeira visita o navegador sorteia um `client_id` (UUID). Ele serve para limitar abuso por aparelho e para a faixa "Seu pedido está sendo preparado". Não identifica a pessoa.
- **Acompanhamento.** A tela C4 assina um canal público do Realtime chamado `pedido:{id público do pedido}`, que só quem tem o endereço conhece. Como reserva, se o canal cair, a tela consulta `GET /api/pedidos/[id]` a cada 20 s e ao voltar a ficar visível. A publicação do banco em canal público (sem login) não foi confirmada na pesquisa. Se não for possível, a tela fica só com a consulta, a cada 5 a 10 s enquanto estiver visível, e o resultado para o cliente é o mesmo.
- **Conexões em tempo real só na tela de acompanhamento.** Quem está só olhando o cardápio não ocupa conexão.

### 11.4 Como o balcão recebe os pedidos

- O painel entra com e-mail e senha (Supabase Auth) e assina o canal **privado** `balcao:{restaurant_id}`.
- Um gatilho na tabela de pedidos publica no canal a cada pedido novo ou mudança de estado, usando o **Broadcast a partir do banco** (verificado: é o caminho que a documentação do Supabase recomenda no lugar do Postgres Changes).
- A mensagem carrega só "pedido X mudou". Ao recebê-la, o painel busca os pedidos abertos no banco. Assim, mensagem repetida, fora de ordem ou perdida não causa erro.
- O Realtime **não reenvia** mensagens perdidas durante uma queda (verificado). Por isso existem a rebusca ao conectar e a rebusca a cada 20 s da [seção 2.4](#24-camadas-de-segurança-contra-pedido-perdido). O Supabase também oferece "replay" em canais privados, com supabase-js 2.74 ou mais novo, mas a rebusca já resolve e é mais simples.
- **Aba em segundo plano:** o navegador desacelera os temporizadores, o batimento do canal falha e a conexão cai sem o painel perceber. A correção documentada é criar o cliente com `worker: true` e um `heartbeatCallback` que reconecta (verificado).
- **Tela acesa:** Screen Wake Lock API, pedida de novo sempre que a aba volta a ficar visível (verificado: disponível nos navegadores atuais desde 2025).
- **Som:** só toca depois de um clique na página, daí o botão "Iniciar turno" (verificado). Se o navegador bloquear mesmo assim, aparece o aviso "O som está desligado neste navegador".
- **O gatilho nunca pode derrubar o pedido.** A chamada de publicação fica dentro de um bloco que ignora erro. Se o aviso falhar, o pedido já está gravado e a rebusca de 20 s o encontra. A documentação cita um caso em que a publicação falha se nenhum cliente se conectou naquele dia; este desenho cobre esse caso.

### 11.5 Contas e papéis

| Papel | Pode |
|---|---|
| Funcionário (`staff`) | Pedidos, mesas, histórico, cardápio, avisos |
| Dono (`owner`) | Tudo do funcionário, mais estatísticas, equipe, configurações, planta e QR codes |

- Cadastro público desligado no Supabase. Contas nascem por convite do dono.
- As páginas da equipe conferem a sessão no servidor com `getClaims()` (verificado: é o padrão atual do guia Supabase para Next.js; não se deve confiar só no cookie).
- O papel é conferido duas vezes: na ação do servidor e nas regras do banco (RLS).
- Chaves do Supabase: o projeto usa o modelo novo, com chave **publishable** no navegador e chave **secret** só no servidor, em variável sem o prefixo `NEXT_PUBLIC_` (verificado: as chaves antigas `anon` e `service_role` estão sendo descontinuadas, com previsão para o fim de 2026).

### 11.6 Proteção contra abuso

O risco real: alguém fotografa o QR code e manda pedidos falsos de casa. Não existe proteção perfeita com QR impresso fixo, então o desenho soma camadas baratas.

| Camada | Detalhe |
|---|---|
| Token impossível de adivinhar | 12 caracteres aleatórios, sem letras que se confundem |
| Horário e interruptor | Fora do horário ou com pedidos pausados, o servidor recusa |
| Limites no banco | Até 3 pedidos pendentes por aparelho, até 6 pedidos por mesa a cada 10 min, até 20 unidades por bebida e 15 bebidas diferentes por pedido |
| Olho humano | O pedido aparece na planta. Pedido de mesa vazia é recusado em um clique, e a mesa pode ser bloqueada. |
| Troca do QR | "Gerar novo" invalida o código fotografado |
| Limite por IP na Vercel | Só como teto alto, porque todo o salão divide o mesmo IP do Wi-Fi (verificado: o firewall da Vercel conta por IP) |
| Verificação invisível (Cloudflare Turnstile) | Fica de reserva. Só liga se aparecer abuso de verdade. |

Opção mais rígida, desligada por padrão: "a mesa precisa ser aberta pelo funcionário". O atendente toca na mesa quando o cliente senta, e só então o QR aceita pedidos. Elimina o trote e custa um toque por mesa.

---

## 12. Modelo de dados e segurança

### 12.1 Tabelas

```mermaid
erDiagram
    restaurants ||--o{ categories : tem
    restaurants ||--o{ products : tem
    restaurants ||--o{ floor_areas : tem
    restaurants ||--o{ profiles : emprega
    categories ||--o{ products : agrupa
    floor_areas ||--o{ tables : contem
    floor_areas ||--o{ floor_elements : contem
    tables ||--o{ table_sessions : abre
    table_sessions ||--o{ orders : reune
    tables ||--o{ orders : recebe
    orders ||--|{ order_items : contem
    products ||--o{ order_items : vendido_em
    tables ||--o{ service_calls : chama
```

| Tabela | Campos principais | Observações |
|---|---|---|
| `restaurants` | `name`, `slug`, `logo_path`, `accent_color`, `timezone`, `business_day_cutoff` (05:00), `ordering_enabled`, `ordering_paused_until`, `opening_hours` (json), `notice_text`, `notice_active`, `service_fee_percent`, `simple_mode`, `warn_after_s` (180), `late_after_s` (360), `panel_last_seen_at` | Uma linha hoje. Todas as outras tabelas apontam para ela. |
| `profiles` | `id` (igual ao usuário do Auth), `restaurant_id`, `full_name`, `role` (`owner` ou `staff`), `active` | |
| `categories` | `name`, `icon`, `sort_order`, `active` | |
| `products` | `category_id`, `name`, `description`, `price_cents`, `image_thumb_path`, `image_full_path`, `image_credit`, `image_source_url`, `is_available`, `is_alcoholic`, `is_featured`, `sort_order`, `archived_at` | Dinheiro sempre em centavos inteiros. Apagar é arquivar. |
| `floor_areas` | `name`, `width`, `height`, `sort_order` | Uma área ("Salão") na fase 1 |
| `floor_elements` | `area_id`, `kind` (`counter`, `entrance`, `restroom`, `kitchen`, `wall`, `label`), `label`, `x`, `y`, `w`, `h`, `rotation` | Pontos fixos da planta |
| `tables` | `area_id`, `number`, `qr_token` (único), `shape` (`round`, `square`, `rect`), `seats`, `x`, `y`, `w`, `h`, `rotation`, `active`, `ordering_blocked` | Número único por restaurante |
| `table_sessions` | `table_id`, `opened_at`, `closed_at`, `closed_by` | Comanda. Índice único garante uma só comanda aberta por mesa. |
| `orders` | `public_id` (uuid, vai no endereço), `daily_number`, `table_id`, `session_id`, `status`, `source` (`qr`, `staff`, `test`), `client_id`, `idempotency_key` (única), `note`, `total_cents`, `created_at`, `seen_at`, `accepted_at`, `delivered_at`, `cancelled_at`, `cancel_reason`, `handled_by` | Os horários de cada passo alimentam as estatísticas de atendimento |
| `order_items` | `order_id`, `product_id`, `product_name`, `unit_price_cents`, `quantity`, `note` | Nome e preço são cópias do momento do pedido |
| `service_calls` | `table_id`, `session_id`, `kind` (`waiter`, `bill`), `status` (`open`, `done`), `client_id`, `created_at`, `resolved_at`, `resolved_by` | |
| `audit_log` | `user_id`, `action`, `entity`, `entity_id`, `before` (json), `after` (json), `created_at` | Gravado por gatilho desde a fase 1. A tela vem na fase 2. |

Índices que importam: `orders (restaurant_id, status)` para a fila, `orders (restaurant_id, created_at)` para as estatísticas, `order_items (order_id)` e `order_items (product_id)`.

### 12.2 A função que cria o pedido

`place_order(token, client_id, idempotency_key, items, note)` roda numa única transação. Só o servidor pode chamá-la.

1. Já existe pedido com esta `idempotency_key`? Devolve o mesmo pedido e encerra.
2. O token pertence a uma mesa ativa e não bloqueada? Senão: `mesa_invalida`.
3. O restaurante aceita pedidos agora (interruptor, pausa, horário, painel vivo nos últimos 2 min)? Senão: `pedidos_fechados`, com o motivo.
4. Limites por aparelho e por mesa respeitados? Senão: `muitos_pedidos`.
5. Cada bebida existe, é deste restaurante, não está arquivada e está disponível? Senão: `esgotado`, com a lista das bebidas.
6. Quantidades entre 1 e 20, até 15 bebidas diferentes, observação com até 140 caracteres.
7. Busca ou abre a comanda da mesa.
8. Grava o pedido e as bebidas, copiando nome e preço do banco, calcula o total e dá o próximo número do dia.
9. Devolve `public_id` e `daily_number`.

O gatilho que avisa o balcão dispara depois da gravação.

O pedido lançado pelo balcão usa uma função irmã, `staff_place_order`, que exige um funcionário logado, grava `source = 'staff'` e não aplica os limites por aparelho.

As mudanças de estado também passam por funções (`advance_order`, `cancel_order`, `undo_delivery`) que conferem o estado atual antes de mudar. Dois funcionários clicando no mesmo pedido ao mesmo tempo não causam confusão: o segundo clique não faz nada.

### 12.3 Regras de acesso (RLS)

RLS ligado em todas as tabelas.

| Quem | Lê | Escreve |
|---|---|---|
| Visitante (celular do cliente) | Nada direto no banco. O cardápio vem do servidor do site. | Nada direto. Só pelas rotas do site. |
| Funcionário | Tudo do próprio restaurante, menos `audit_log` | Pedidos e chamados (pelas funções), produtos, categorias, avisos |
| Dono | Tudo do próprio restaurante | Tudo, incluindo mesas, planta, perfis e configurações |
| Servidor do site (chave secreta) | Tudo | `place_order`, cancelamento pelo cliente, chamados |

- Tempo real: uma regra em `realtime.messages` permite que só usuários do restaurante assinem `balcao:{restaurant_id}`. A documentação avisa para **não** rodar `ENABLE ROW LEVEL SECURITY` nessa tabela, que já vem configurada (verificado).
- Arquivos: balde `produtos` com leitura pública e escrita só para a equipe. Limite de 5 MB por arquivo e apenas imagens.
- As funções de estatística conferem o papel `owner` antes de responder.

### 12.4 Estatísticas

No volume de um restaurante (algumas centenas de pedidos por dia, na ordem de 100 mil por ano), consultas diretas com os índices acima respondem rápido. Não é preciso tabela de resumo nem tarefa noturna na primeira versão.

Funções previstas, todas recebendo o período: `stats_overview`, `stats_by_day`, `stats_top_products`, `stats_by_hour`, `stats_by_table`, `stats_by_category`, `stats_service`.

O dia de operação de um pedido é `data( created_at no fuso do restaurante − business_day_cutoff )`.

### 12.5 Tarefas agendadas

Com Supabase Cron (pg_cron): fechar comandas paradas há 4 horas, fechar todas na virada do dia de operação e apagar pedidos de teste antigos. A disponibilidade do Cron por plano não foi confirmada na pesquisa; conferir ao criar o projeto. A alternativa é o Cron da Vercel chamando uma rota.

---

## 13. Fotos das bebidas

Regra do projeto: **toda bebida tem foto.** Ela ajuda o cliente que lê pouco e o funcionário que está com pressa.

### 13.1 Tratamento no envio

Feito no navegador do funcionário, antes de subir, para não depender de serviço pago de transformação de imagem (verificado: a transformação de imagens do Supabase só existe a partir do plano Pro e é cobrada à parte; a da Vercel é cobrada por uso).

1. Recorte quadrado com ajuste manual (arrastar e aproximar).
2. Fundo opaco: transparência vira `#F1F0EA`, para a foto funcionar nos dois temas.
3. Duas versões em WebP: **miniatura** de 320 px (alvo de até 25 KB) e **cheia** de 960 px (alvo de até 120 KB).
4. Envio para o Supabase Storage com cache longo. Trocar a foto gera nome de arquivo novo, então nunca aparece foto velha.

No cardápio, as imagens usam `loading="lazy"`, largura e altura declaradas e a miniatura como padrão. A versão cheia só carrega na folha de detalhes.

### 13.2 Sem foto

Enquanto a foto não chega, o cartão mostra um ícone da categoria (garrafa, taça, copo, xícara) sobre `--surface-2`. A gestão marca a bebida com o selo "sem foto".

### 13.3 De onde vêm as fotos

Ordem de preferência:

1. **Foto própria**, para tudo o que der e principalmente para latas e garrafas de marca. Um celular, luz de janela, a bebida servida no copo do restaurante sobre fundo liso. É a opção mais fiel ao que se vende e não depende de licença. Dá para fotografar o cardápio inteiro em uma tarde.
2. **Pexels ou Unsplash** para bebidas genéricas (caipirinha, chope, suco, café), escolhendo fotos sem pessoas identificáveis e sem logotipo aparente. O link da página da foto fica guardado no campo "Origem da foto".
3. **Open Food Facts** como reserva para industrializados, com crédito, e só depois de olhar a imagem: são fotos enviadas por usuários, de qualidade irregular.

| Fonte | Uso comercial | Crédito | Cuidado |
|---|---|---|---|
| Unsplash | Permitido | Não exigido | Não revender a foto sem alteração |
| Pexels | Permitido | Não exigido | Não sugerir que marca ou pessoa da foto endossa o restaurante |
| Pixabay | Permitido | Não exigido | Foto com marca ou logotipo reconhecível não pode ser usada comercialmente. Evitar para produtos de marca. |
| Wikimedia Commons | Depende de cada arquivo | Em geral exigido (CC BY, CC BY-SA) | Conferir a licença de cada foto. Preferir CC0 ou domínio público. |
| Open Food Facts | Permitido | Exigido (fotos em CC BY-SA 3.0) | A embalagem pode ter elementos protegidos. Conferir a imagem. |
| Bancos de imagem dos fabricantes (Ambev, Coca-Cola, Heineken) | Não confirmado | | A pesquisa não encontrou os termos de uso |

Sobre marca registrada: mostrar a foto do produto que o bar de fato vende é, em geral, uso descritivo e de baixo risco. O cuidado é não dar a entender que o fabricante patrocina o restaurante, então o layout não usa logotipos de fabricantes como decoração. Isto não é parecer jurídico.

**Por que ainda não baixei imagens.** Você deixou a meu critério. Decidi não baixar agora por dois motivos: ainda não temos a lista real de bebidas do restaurante, e a pesquisa só conseguiu conferir as fotos pelo título e pela descrição, sem ver a imagem. O [Apêndice B](#apêndice-b-catálogo-semente-de-bebidas) traz uma lista de partida com links, para usar nos dados de exemplo durante o desenvolvimento, depois de uma conferência visual.

---

## 14. QR code físico

### 14.1 O que vai impresso

```text
┌──────────────────────────────┐
│           VIEIRAS            │
│                              │
│   Peça sua bebida pelo       │
│   celular                    │
│                              │
│      ┌──────────────┐        │
│      │              │        │
│      │   QR CODE    │        │
│      │   5 × 5 cm   │        │
│      │              │        │
│      └──────────────┘        │
│                              │
│  1. Abra a câmera do celular │
│  2. Aponte para o quadrado   │
│  3. Toque no link que aparece│
│                              │
│          MESA 12             │
│                              │
│  Não conseguiu? Chame um     │
│  atendente.                  │
└──────────────────────────────┘
```

- O número da mesa vai impresso em letras legíveis, para o funcionário recolocar a plaquinha certa na mesa certa.
- Se houver Wi-Fi para clientes, o nome e a senha da rede vão em texto, embaixo. Um segundo QR code para o Wi-Fi confundiria.

### 14.2 Especificações

| Item | Valor |
|---|---|
| Conteúdo | `https://SEU-DOMINIO/m/{token}` |
| Domínio | Próprio (não `*.vercel.app`). O QR impresso precisa continuar valendo se a hospedagem mudar. |
| Tamanho do código | Pelo menos 4 a 5 cm de lado em mesa de bar |
| Margem branca | 4 módulos em toda a volta |
| Correção de erro | Nível Q (25%), que tolera risco e respingo |
| Cores | Preto sobre branco. Nunca invertido, nunca sobre foto. |
| Acabamento | Laminação fosca ou acrílico sem reflexo |
| Teste antes de imprimir tudo | Ler com 3 celulares diferentes, a 30 cm, na luz real do salão |

Os números de tamanho e correção vêm de guias de terceiros, e não de norma oficial. O teste com celulares reais é o que decide.

---

## 15. Questões gerais: lei, operação e custos

### 15.1 O que a lei pede

Isto é um levantamento, e não um parecer jurídico. Antes de ir para o salão, vale confirmar com um advogado ou com o Procon da cidade do restaurante, e com o contador.

**Cardápio físico.** Não há lei federal em vigor, mas vários estados e municípios proíbem o cardápio exclusivamente digital. O QR code é aceito como complemento.

| Onde | Norma | Situação em novembro de 2026 |
|---|---|---|
| Santa Catarina | Lei 19.688/2026 | Em vigor |
| Goiás | Lei 22.517/2023 | Em vigor |
| Rio de Janeiro | Lei 10.032/2023 | Em vigor, com fiscalização do Procon (fonte jornalística; o texto da lei não foi lido) |
| Ceará | Lei 18.543/2023 | Em vigor. Dispensa quem oferece um aparelho ao cliente. |
| Pará | Lei 10.263/2023 | Não confirmado em detalhe |
| Contagem (MG) | Lei 5.350/2023 | Em vigor |
| São Paulo (estado) | PL 1.311/2023 | Vetado em janeiro de 2026. Situação atual não confirmada. |
| Minas Gerais e Rio Grande do Sul | Projetos em tramitação | No RS, o PL 336/23 passou na CCJ em 03/11/2026 |
| Federal | PL 1.245/2023 | Aprovado na CCJ da Câmara em agosto de 2026. Exige cardápio impresso e proíbe condicionar o acesso ao cardápio a cadastro. |

O que o projeto faz: trata o cardápio físico como parte do sistema, gera esse cardápio em A4 a partir do cadastro (tela G1) e nunca pede cadastro para ver ou pedir.

**Preço claro.** O Decreto 5.903/2006 exige preço correto, claro, legível e com o valor total à vista, e vale também para meios eletrônicos. São infrações, entre outras, letra da mesma cor do fundo, tamanhos de letra desiguais e dois preços para o mesmo item. O projeto atende com o contraste e os tamanhos da [seção 9](#9-identidade-visual-e-design-system) e com um cadastro único de preços, que alimenta o celular, o painel e o cardápio impresso.

**Taxa de serviço e couvert.** A taxa de 10% é gorjeta facultativa, e o cliente precisa ser informado de que é opcional. O cardápio mostra a linha "Taxa de serviço de 10% (opcional) não incluída nos preços" e nunca soma a taxa ao total sem aviso. Se houver couvert artístico, o valor entra no aviso do topo. A forma de cobrar a gorjeta tem regras trabalhistas próprias: confirmar com o contador.

**Bebida alcoólica.** Vender, servir ou entregar bebida alcoólica a menor de 18 anos é crime (art. 243 do ECA, na redação da Lei 13.106/2015), com multa de R$ 3.000 a R$ 10.000 para o estabelecimento (art. 258-C). A Lei 9.294/1996 (art. 4º-A, incluído pela Lei 11.705/2008) exige no local uma advertência escrita de que é crime dirigir sob influência de álcool. Esse aviso é físico e continua sendo obrigação do restaurante.

- A pesquisa não encontrou norma que exija conferência de idade por meio digital. Quem responde é quem entrega a bebida.
- O projeto mostra o selo "+18" nas bebidas, os avisos no rodapé e na conferência, e o lembrete "+18 · conferir a idade" no painel do balcão.
- Uma caixa "Tenho 18 anos ou mais" antes do envio é possível. Recomendo não colocar: ela atrapalha quem tem dificuldade com o celular e não substitui a conferência na entrega. Vale ouvir o advogado.

**LGPD.** O cardápio não coleta nome, telefone nem e-mail. O que fica guardado no aparelho (o pedido em montagem e um identificador aleatório) é estritamente necessário para o serviço, e por isso não exige banner de consentimento, segundo o guia de cookies da ANPD (lido por fonte secundária). O projeto inclui a nota curta de privacidade no rodapé, não usa ferramentas de análise ou pixels de terceiros nas páginas do cliente e configura o monitoramento de erros sem dados pessoais. Se um dia o sistema passar a pedir nome ou telefone, entram política de privacidade completa, finalidade, prazo de guarda e, para marketing, consentimento separado.

**Fiscal.** O sistema só registra pedidos. Não recebe pagamento nem fecha venda, e a nota fiscal continua saindo do caixa atual. A leitura da pesquisa é que, nesse formato, não nasce obrigação de integração fiscal, mas isso é inferência: confirmar com o contador. Por isso a comanda mostra "total estimado, não é documento fiscal". Se o Pix na mesa entrar no futuro, a conversa fiscal muda.

### 15.2 Operação

| Situação | O que acontece | Plano B |
|---|---|---|
| Internet do restaurante cai | O painel mostra a faixa vermelha. Em até 2 min o cardápio para de aceitar pedidos e orienta a chamar um atendente. | Atendimento normal, com cardápio físico |
| Computador do balcão desliga | Igual ao caso acima | Abrir o painel em outro aparelho (tablet ou celular) com a mesma conta |
| Cliente sem celular, sem bateria ou sem internet | Não usa o QR | Atendimento normal. O funcionário lança o pedido no painel, e ele entra nas estatísticas. |
| Cliente não se entende com o cardápio | Toca em "Chamar atendente" ou acena | Atendimento normal |
| Bebida acaba | Funcionário marca "Esgotado" | |
| Trote | Pedido de mesa vazia é recusado, e a mesa pode ser bloqueada | "Gerar novo" QR |
| Pico acima da capacidade do balcão | "Pausar pedidos por 10 min" | |

**Implantação sugerida:** começar com 3 a 5 mesas por uma semana, observar clientes e funcionários usando, corrigir e só então etiquetar o salão inteiro.

**Material de apoio:** uma página impressa ao lado do computador, com o passo a passo do turno: abrir o painel, clicar em "Iniciar turno", fazer um pedido de teste, e o que fazer se aparecer a faixa vermelha.

**Wi-Fi para clientes.** Segundo a TIC Domicílios 2025, 39% dos usuários de celular no Brasil ficaram sem pacote de dados ao menos uma vez em três meses. Um Wi-Fi aberto aos clientes, com nome e senha na plaquinha do QR, é parte do sistema: sem ele, uma fatia das mesas simplesmente não consegue abrir o cardápio.

**Os funcionários apresentam o QR.** Nos primeiros dias, quem atende mostra a plaquinha e diz "dá para pedir a bebida por aqui". A recomendação aparece nos materiais de quem opera pedido na mesa, e custa uma frase.

### 15.3 Custos de infraestrutura

| Item | Valor | Por quê |
|---|---|---|
| Supabase Pro | US$ 25 por mês | O plano gratuito pausa o projeto após uma semana de pouca atividade, não tem backup e limita o tempo real a 200 conexões. O Pro tem backup diário de 7 dias e 500 conexões. (verificado) |
| Vercel Pro | US$ 20 por mês | Os termos do plano Hobby restringem o uso a fins pessoais ou não comerciais. Um restaurante em produção precisa do Pro. (verificado) |
| Domínio | Anuidade | Um `.com.br` ou similar |
| Sentry, Cloudflare Turnstile | Sem custo no volume previsto | Planos gratuitos |

Total fixo: cerca de **US$ 45 por mês**, mais o domínio. Durante o desenvolvimento, os planos gratuitos bastam. A troca para os planos pagos acontece na ida para o salão.

Folga de capacidade no Supabase Pro: 500 conexões de tempo real simultâneas e 5 milhões de mensagens por mês (verificado). O pico estimado é de 100 a 150 celulares, e só os que estão na tela de acompanhamento ocupam conexão.

---

## 16. Testes e critérios de aceite

### 16.1 Aparelhos e navegadores

Perfil dos celulares no Brasil em outubro de 2026, segundo o StatCounter: Android 73,8% e iOS 26,2%. Navegadores móveis: Chrome 76,6%, Safari 19,7%, Samsung Internet 2,6%. As larguras de tela mais comuns vão de 360 a 414 px, e as versões 11 a 16 do Android somam cerca de 94% dos aparelhos. Chrome e Safari juntos passam de 95% dos acessos móveis; o Samsung Internet entra na lista de testes por causa do modo escuro próprio.

| Aparelho | Navegador | Tema |
|---|---|---|
| iPhone pequeno (375 px de largura) | Safari | claro e escuro |
| iPhone | Chrome | claro |
| iPhone | Leitor de QR da Central de Controle (navegador embutido) | claro |
| Android de entrada (360 px, pouca memória) | Chrome | claro e escuro |
| Samsung | Samsung Internet, incluindo o modo escuro do próprio navegador | escuro |
| Android | Navegador embutido de app (abrir o link pelo WhatsApp) | escuro |
| Qualquer um | Letra do sistema no tamanho máximo | claro |
| Computador do balcão | Chrome e Edge, 1366 × 768 e 1920 × 1080 | claro e escuro |

### 16.2 Metas

| Meta | Valor |
|---|---|
| Cardápio visível em 4G fraco | até 2,5 s |
| JavaScript do cardápio | até 90 KB comprimido |
| Peso da primeira tela, com fotos | até 500 KB |
| Pedido aparece no balcão | até 2 s em 95% dos casos |
| Contraste de todo texto | pelo menos 4,5:1 nos dois temas |
| Alvos de toque do cliente | pelo menos 48 × 48 px |

### 16.3 Teste com pessoas

Cinco pessoas que nunca viram o sistema, sendo pelo menos duas com mais de 60 anos, com o próprio celular. Tarefa, sem explicação: "Peça uma água e um refrigerante para a sua mesa." Aceite: pelo menos 4 das 5 concluem sem ajuda em até 1 minuto, e todas sabem dizer o que vai acontecer depois de enviar.

### 16.4 Testes de falha (obrigatórios antes do salão)

| Teste | Resultado esperado |
|---|---|
| Tocar duas vezes rápido em "Enviar pedido" | Um pedido só |
| Enviar com o celular em modo avião e depois religar | Mensagem clara, "Tentar de novo" funciona, um pedido só |
| Desligar o Wi-Fi do balcão por 1 min com pedidos chegando, e religar | Todos os pedidos aparecem, sem repetição |
| Deixar a aba do painel em segundo plano por 30 min | O pedido seguinte chega com som |
| Fechar o painel por 3 min | O cardápio para de aceitar pedidos e avisa o cliente |
| Marcar "Esgotado" com a bebida já no pedido de um cliente | O envio é recusado e aponta a bebida |
| Mudar o preço de uma bebida com pedidos antigos | As estatísticas antigas não mudam |
| Dois painéis abertos, os dois clicam "Entregue" no mesmo pedido | Um efeito só, sem erro na tela |
| Abrir o QR de uma mesa desativada | Tela "Não reconhecemos este código" |
| Um funcionário tenta abrir `/dono` | Acesso negado |

---

## 17. Roteiro de construção

Cada etapa termina em algo que dá para mostrar. Os tamanhos são relativos (P, M, G), e não prazos.

| # | Etapa | Entrega | Tamanho | Pronto quando |
|---|---|---|---|---|
| 0 | Definições | Respostas da [seção 18](#18-perguntas-em-aberto), cardápio real, rascunho da planta, marca | P | Não há pergunta aberta que trave a etapa 1 |
| 1 | Fundação | Projeto Next.js, projeto Supabase em São Paulo, tabelas, regras de acesso, login, dados de exemplo | M | Um funcionário de exemplo entra e vê uma página protegida |
| 2 | Cardápio do cliente | Telas C1 a C6, envio de pedido, acompanhamento | G | Um pedido feito no celular aparece gravado no banco, nos dois temas |
| 3 | Painel do balcão | Telas S0 a S3, tempo real, som, planta fixa montada à mão, batimento, pedido lançado pelo funcionário | G | Os testes de falha da seção 16.4 passam |
| 4 | Gestão | Cardápio (G1, G2), envio de fotos, avisos, cardápio impresso, editor da planta, QR codes | G | Um funcionário cadastra uma bebida com foto e ela aparece no celular |
| 5 | Donos | Estatísticas, equipe, configurações | M | Os números batem com uma contagem manual dos pedidos de teste |
| 6 | Piloto | 3 a 5 mesas por uma semana, teste com pessoas, correções | M | Aceite da seção 16.3 |
| 7 | Salão inteiro | QR codes impressos, página de apoio do balcão, planos pagos, domínio | P | |
| 8 | Fase 2 | Conforme o que o piloto mostrar | | |

Ordem de risco: a etapa 3 concentra o que pode dar errado (tempo real, som, reconexão). Vale construir uma versão mínima dela logo depois da etapa 1, antes de caprichar no visual do cardápio.

---

## 18. Perguntas em aberto

Nenhuma trava o começo. As quatro primeiras mudam decisões deste documento.

| # | Pergunta | O que muda |
|---|---|---|
| 1 | É para um restaurante só, ou a ideia é oferecer para vários? | Se forem vários, entram tela de cadastro de restaurante, endereço por restaurante e cobrança |
| 2 | Quem leva a bebida até a mesa: quem está no balcão ou garçons circulando? | Com garçons, a tela enxuta para celular sobe para a fase 1 |
| 3 | Existe hoje um sistema de caixa ou de comandas no restaurante? | Define se a comanda do VieirasQR é só apoio ou se precisa conversar com outro sistema |
| 4 | O balcão tem computador com som e internet estável? Qual navegador? | Define o aparelho de referência dos testes |
| 5 | Nome oficial, logo e cores do restaurante | Troca a cor de destaque e o topo do cardápio |
| 6 | Lista real de bebidas com preços, e quantas mesas | Dados iniciais e planta |
| 7 | Uma foto ou um rascunho da disposição das mesas | Planta inicial |
| 8 | O restaurante cobra 10% de serviço? Há couvert? | Se sim, o cardápio mostra a linha da taxa opcional e o valor do couvert |
| 9 | Há Wi-Fi para clientes? | Vai impresso na plaquinha do QR |
| 10 | Qual domínio será usado? | É o endereço gravado nos QR codes |
| 11 | Vocês querem a abertura animada com a marca ou o cardápio direto? | Recomendo o cardápio direto |
| 12 | Em que cidade e estado fica o restaurante? | Define qual lei de cardápio físico vale e quem fiscaliza |
| 13 | Há advogado e contador para uma revisão rápida da seção 15.1? | Fecha os textos dos avisos legais e a questão da gorjeta |

---

## Apêndice A: O que a pesquisa de UX encontrou

### O que a pesquisa conseguiu e o que não conseguiu

A pesquisa **não conseguiu abrir nenhum cardápio por QR code funcionando**. Os fornecedores (Goomer, Anota AI, Cardápio Web, Flipdish, me&u) só expõem páginas comerciais e formulários de demonstração. Por isso este apêndice não descreve telas de concorrentes, e as telas das seções 5 a 8 se apoiam em diretrizes publicadas e na documentação de sistemas de balcão, e não na cópia de um produto.

**Recomendação:** antes de fechar o visual, gastar meia hora com o celular em três ou quatro bares que usam pedido por QR, tirando capturas de tela. É a única lacuna da pesquisa que só se fecha em campo.

Marcação das fontes: **aberta** quer dizer que a página foi lida; **resumo** quer dizer que só o resumo do buscador foi visto.

### Achados e o que viraram no projeto

| # | Achado | Fonte | No projeto |
|---|---|---|---|
| 1 | Texto pequeno é a principal queixa com cardápio por QR. Em pesquisa da Toast, 26% tiveram dificuldade para ler e 81% disseram preferir o cardápio físico (90% entre quem tem 55 anos ou mais). É pesquisa de fornecedor. | Toast (resumo) | Corpo em 18 px, zoom liberado, cardápio físico mantido, pedido lançado pelo funcionário na fase 1 |
| 2 | Mais de 45% dos consumidores se disseram desconfortáveis em usar QR para ver cardápio, pedir e pagar. O desconforto é maior acima de 60 anos. | Restaurant Dive, PYMNTS (resumo) | "Chamar atendente" na primeira tela e em toda tela de erro |
| 3 | Falha técnica e fluxo pouco claro são o maior motivo de insatisfação em pedido pelo celular. | QSR Magazine (resumo) | Estados de erro escritos um a um (C6) e tela de confirmação que diz o que acontece depois |
| 4 | Recomendações de quem opera pedido na mesa: não exigir confirmação por SMS, ter um cardápio próprio para o QR, deixar instruções na mesa e pedir que o funcionário demonstre. | Flipdish (aberta) | Sem telefone nem código. Plaquinha com três passos. Funcionário apresenta o QR. |
| 5 | Na Flipdish, o cliente digita o número da mesa. | Flipdish (resumo) | O nosso QR já carrega a mesa |
| 6 | No Cardápio Web, cada mesa tem um link próprio e um QR próprio. | Cardápio Web (aberta) | Mesmo modelo |
| 7 | Na Saipos, o cardápio tem fotos, adicionais e campo de observação. | Saipos (aberta, página comercial) | Observação no pedido. Opções por bebida na fase 2. |
| 8 | A me&u tem um modo híbrido, em que o atendente faz o pedido pelo cliente. | me&u (aberta, página comercial) | Pedido lançado pelo funcionário |
| 9 | Navegação escondida funciona pior que navegação visível. Opções indisponíveis devem continuar visíveis e acinzentadas, em vez de sumir. | Nielsen Norman Group (resumo; artigos gerais, não sobre restaurantes) | Categorias sempre visíveis, sem menu "hambúrguer". Bebida esgotada fica na lista, em cinza. |
| 10 | O botão de adicionar vira contador, a mudança vale na hora e remover oferece "desfazer". | Baymard, sobre mercearia online (resumo) | Contador no cartão e faixa "Desfazer" |
| 11 | Alvo de toque: mínimo de 24 × 24 px no nível AA da WCAG 2.2 e 44 × 44 px no AAA. Android e Material pedem 48 × 48 dp com 8 dp entre alvos. | W3C, Google (abertas) | 48 px no mínimo. Os 56 px dos botões principais são escolha do projeto. |
| 12 | Contraste: 4,5:1 para texto comum, 3:1 para texto grande e para elementos não textuais. | W3C (aberta) | Paleta da seção 9, com as razões calculadas |
| 13 | O texto precisa poder ser ampliado até 200%. Não se bloqueia o zoom. A WCAG não fixa tamanho mínimo de letra. | Resumo de busca | Tamanhos em `rem`, zoom nunca bloqueado. Os 18 px são escolha do projeto. |
| 14 | `color-scheme` deve ser declarado antes do CSS e não estiliza o conteúdo. O Chrome prefere que o site tenha tema escuro próprio. O Samsung Internet tem modos de escuro forçado. | MDN, Chrome, Samsung (abertas) | Seção 9.2 |
| 15 | No Toast KDS, o título do pedido muda de cor com o tempo, pedido novo ou alterado tem som e pisca, e o concluído sai da tela. Há lista de recém-concluídos com "recuperar o último". | Toast (aberta) | Fila do S1, som, Histórico com "Desfazer" |
| 16 | No GoTab: cinza para recém-chegado, amarelo perto do tempo, vermelho para atrasado, verde para concluído. | GoTab (aberta) | Cores por tempo de espera |
| 17 | No Square, os limites "amarelo depois de" e "vermelho depois de" são configuráveis. | Square (aberta) | Limites de 3 e 6 min configuráveis pelo dono |
| 18 | No editor de planta do Toast, arrasta-se mesas de alguns formatos, define-se número e tamanho, e há "barreiras e rótulos" decorativos. O fluxo é salvar e depois publicar. No caixa, a mesa mostra o tempo de comanda aberta e o total. | Toast (abertas) | Editor G3 com rascunho. Mesa do S2 com tempo e total. |
| 19 | O painel semanal do Toast usa cartões com variação percentual sobre o período anterior e uma lista dos sete itens mais vendidos. Há visão de vendas por hora. | Toast (aberta e resumo) | Tela D1 |
| 20 | O portal de parceiros do iFood mostra mais vendidos e ticket médio por dia. | Fontes de terceiros (resumo) | Bloco "Ticket" |

### Sem fonte

A barra fixa do pedido, a tela de conferência, a linha do tempo do pedido e os textos de erro são prática corrente de projeto. A pesquisa não encontrou estudo que os confirme para restaurantes. O teste com pessoas da [seção 16.3](#163-teste-com-pessoas) é o que valida essas escolhas.

### Não avaliados

Toast Mobile Order & Pay, pedido por QR do Square, Bopple, Wagamama, McDonald's, Starbucks, OpenTable, Lightspeed e TouchBistro. Os números da Apple para alvo de toque (44 pt) são de conhecimento geral e não foram confirmados nesta pesquisa.

---

## Apêndice B: Catálogo-semente de bebidas

Lista de partida para os dados de exemplo. Três avisos:

- **Preços são estimativas**, ancoradas em levantamentos de bares de Belo Horizonte publicados pela Itatiaia em 2026. Não foi encontrada média nacional, e os valores variam muito por cidade e por tipo de bar. Valem como exemplo, e não como sugestão de preço.
- **As fotos foram conferidas só pelo título e pela descrição** da página, sem ver a imagem. É preciso olhar cada uma antes de usar.
- **"OFF"** é a página do produto no Open Food Facts. As fotos de lá são CC BY-SA 3.0 e exigem crédito.

Referência real de BH: em maio de 2026 (74 bares), Stella long neck R$ 12,65, Budweiser long neck R$ 11,38, Original 600 ml R$ 15,80, Brahma 600 ml R$ 12,95, Heineken 600 ml R$ 19,00. Em janeiro de 2026 (73 bares), caipirinha R$ 19,33, caipivodka R$ 22,66, suco de laranja R$ 9,76 e chope de 300 ml R$ 10,76.

| Categoria | Bebida | Faixa estimada | Foto de partida |
|---|---|---|---|
| Cervejas | Brahma 600 ml | R$ 12 a 16 | Foto própria |
| Cervejas | Antarctica Original 600 ml | R$ 13 a 17 | Foto própria |
| Cervejas | Heineken long neck | R$ 11 a 16 | [OFF](https://world.openfoodfacts.org/product/7896045506590). O cadastro indica outro tamanho; conferir. |
| Cervejas | Skol lata 269 ml | R$ 6 a 9 | [OFF](https://world.openfoodfacts.org/product/7891149103102). O cadastro está sem nome; conferir. |
| Cervejas | Heineken 0.0 lata 350 ml (sem álcool) | R$ 9 a 13 | [OFF](https://world.openfoodfacts.org/product/7896045506064) |
| Chopes | Chope 300 ml | R$ 9 a 14 | [Pexels](https://www.pexels.com/photo/a-mug-if-cold-draft-beer-in-close-up-shot-13031243/) |
| Chopes | Chope 500 ml | R$ 14 a 20 | A mesma do chope de 300 ml |
| Drinks | Caipirinha de limão | R$ 15 a 30 | [Pexels](https://www.pexels.com/photo/photo-of-a-caipirinha-drink-and-limes-13059626/) |
| Drinks | Caipivodka | R$ 18 a 32 | A mesma da caipirinha |
| Drinks | Gin tônica | R$ 22 a 38 | [Pexels](https://www.pexels.com/photo/gin-and-tonic-cocktail-drinks-in-clear-glasses-4113155/) |
| Doses | Cachaça | R$ 6 a 12 | Foto própria |
| Doses | Vodka | R$ 10 a 18 | Foto própria |
| Doses | Whisky nacional | R$ 12 a 20 | Foto própria |
| Vinhos | Vinho tinto, taça | R$ 18 a 35 | [Pexels](https://www.pexels.com/photo/glass-of-red-wine-15005055/) |
| Vinhos | Vinho branco, taça | R$ 18 a 35 | Foto própria |
| Refrigerantes | Coca-Cola lata 350 ml | R$ 6 a 9 | [OFF](https://world.openfoodfacts.org/product/7894900010015) |
| Refrigerantes | Coca-Cola 2 L | R$ 14 a 20 | [OFF](https://world.openfoodfacts.org/product/7894900011517) |
| Refrigerantes | Guaraná Antarctica lata | R$ 6 a 9 | Foto própria (não encontrado no OFF) |
| Sucos | Suco de laranja natural | R$ 9 a 15 | [Pexels](https://www.pexels.com/photo/delicious-fresh-orange-juice-6412586/) |
| Águas | Água sem gás | R$ 4 a 7 | Foto própria |
| Águas | Água com gás | R$ 5 a 8 | Foto própria. Reserva: [Pexels](https://www.pexels.com/photo/a-close-up-shot-of-a-lemon-water-with-ice-in-a-glass-6303519/), copo de água com limão. |
| Cafés | Café espresso | R$ 5 a 9 | [Pexels](https://www.pexels.com/photo/hand-holding-espresso-cup-on-wooden-table-30384438/). Aparece uma mão, sem rosto. |
| Energéticos | Red Bull 250 ml | R$ 14 a 20 | [OFF](https://world.openfoodfacts.org/product/0040469200030). O código é de outro país; conferir se a lata é a vendida no Brasil. |
| Outros | Água de coco ou chá gelado | R$ 8 a 14 | Foto própria |

Uma alternativa para a caipirinha no Wikimedia Commons, em CC BY-SA 2.0, que exige crédito: https://commons.wikimedia.org/wiki/File:Caipirinha_de_frutas_vermelhas.jpg

---

## Apêndice C: Fontes

Páginas consultadas pelos agentes de pesquisa em 13/11/2026.

### Técnicas

**Supabase**

- Realtime, assinatura de mudanças do banco: https://supabase.com/docs/guides/realtime/subscribing-to-database-changes
- Realtime, Postgres Changes: https://supabase.com/docs/guides/realtime/postgres-changes
- Realtime, Broadcast: https://supabase.com/docs/guides/realtime/broadcast
- Realtime, autorização de canais privados: https://supabase.com/docs/guides/realtime/authorization
- Realtime, limites por plano: https://supabase.com/docs/guides/realtime/limits
- Realtime, desconexão silenciosa em segundo plano: https://supabase.com/docs/guides/troubleshooting/realtime-handling-silent-disconnections-in-backgrounded-applications-592794
- Auth, login anônimo: https://supabase.com/docs/guides/auth/auth-anonymous
- Auth, limites de taxa: https://supabase.com/docs/guides/auth/rate-limits
- Chaves de API: https://supabase.com/docs/guides/api/api-keys
- Chaves de assinatura de JWT: https://supabase.com/docs/guides/auth/signing-keys
- Preços: https://supabase.com/pricing
- Pausa de projetos gratuitos: https://supabase.com/docs/guides/platform/free-project-pausing
- Transformação de imagens: https://supabase.com/docs/guides/storage/serving/image-transformations
- Regiões: https://supabase.com/docs/guides/platform/regions
- Cron: https://supabase.com/docs/guides/cron
- Guia Next.js com `@supabase/ssr`: https://supabase.com/docs/guides/auth/server-side/nextjs

**Vercel e Next.js**

- Termos de uso (plano Hobby): https://vercel.com/legal/terms
- Plano Pro: https://vercel.com/docs/plans/pro-plan
- Otimização de imagens, limites e preços: https://vercel.com/docs/image-optimization/limits-and-pricing
- Firewall, limite de taxa: https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting
- Regiões: https://vercel.com/docs/regions
- Next.js 16.4: https://nextjs.org/blog/next-16-4.md
- Next.js 16: https://nextjs.org/blog/next-16.md

**Navegador**

- Reprodução automática de áudio: https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay
- Screen Wake Lock API: https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
- Vibration API: https://developer.mozilla.org/en-US/docs/Web/API/Vibration_API
- Cloudflare Turnstile: https://developers.cloudflare.com/turnstile/

### Lei e consumidor

- Decreto 5.903/2006 (preços): https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2006/decreto/d5903.htm
- Lei 13.419/2017 (gorjeta): https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13419.htm
- Lei 13.106/2015 (bebida alcoólica e menores): https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13106.htm
- Lei 11.705/2008 (advertência sobre álcool e direção): https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2008/lei/l11705.htm
- Idec, cobranças em restaurantes: https://idec.org.br/consultas/dicas-e-direitos/cuidado-com-as-cobrancas-indevidas-e-pegadinhas-em-restaurantes
- Veto em São Paulo: https://www.metropoles.com/sao-paulo/sp-tarcisio-veta-cardapio-impresso
- Rio de Janeiro, orientação do Procon: https://www.correiodamanha.com.br/estado-do-rio/norte-noroeste/2026/10/323627-procon-campos-orienta-populacao-sobre-cardapio-fisico-em-bares-e-restaurantes.html
- PL federal 1.245/2023: https://soubrasilia.com/ccj-aprova-cardapio-impresso-bares-restaurantes-pl-1245-23-agosto-2026/ e https://www.congressoemfoco.com.br/amp/noticia/115924/apos-veto-em-sp-obrigacao-de-cardapio-fisico-pode-virar-lei-nacional
- Ceará: https://www.opovo.com.br/noticias/politica/2023/10/25/alece-aprova-lei-que-obriga-bares-e-restaurantes-a-disponibilizarem-cardapio-fisico.html
- Minas Gerais: https://www.itatiaia.com.br/politica/almg-da-parecer-positivo-a-projeto-que-exige-cardapio-impresso-em-bares-e-restaurantes/
- Contagem: https://www.itatiaia.com.br/brasil/sudeste/mg/contagem-na-grande-bh-ja-tem-lei-que-exige-cardapio-impresso-e-proibe-uso-exclusivo-do-qr-code/
- Rio Grande do Sul: https://www.radiopampa.com.br/obrigatoriedade-do-cardapio-impresso-e-aprovado-na-comissao-de-constituicao-e-justica-da-assembleia-legislativa-do-rs/
- Santa Catarina e Goiás: textos lidos nos portais de leis da Alesc e da Casa Civil de Goiás, que não dão endereço estável. Buscar "Lei 19.688/2026" e "Lei 22.517/2023".
- Guia de cookies da ANPD, por fonte secundária: https://www.felsberg.com.br/cookies-e-protecao-de-dados-pessoais-orientacoes-da-anpd/
- NFC-e: https://blog.tecnospeed.com.br/nfc-e/

### Imagens, preços e aparelhos

- Licença do Unsplash: https://unsplash.com/license
- Licença do Pexels: https://www.pexels.com/license/
- Licença do Pixabay (resumo): https://pixabay.com/service/license-summary/
- Open Food Facts, licenças: https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/license-be-on-the-legal-side
- Preços em bares de BH: https://www.itatiaia.com.br/economia/cerveja-esta-mais-cara-precos-em-bh-subiram-quase-60-desde-a-ultima-copa-do-mundo/ e https://www.itatiaia.com.br/economia/precos-em-bares-de-bh-sobem-ate-18-em-um-ano-diz-pesquisa/
- StatCounter, navegadores móveis no Brasil: https://gs.statcounter.com/browser-market-share/mobile/brazil
- StatCounter, sistemas móveis no Brasil: https://gs.statcounter.com/os-market-share/mobile/brazil
- StatCounter, resoluções de tela: https://gs.statcounter.com/screen-resolution-stats/mobile/brazil
- TIC Domicílios 2025, via Mobile Time: https://www.mobiletime.com.br/noticias/09/12/2025/tic-domicilios-2025/

### UX

Abertas:

- Flipdish, pedido na mesa: https://www.flipdish.com/resources/blog/how-to-improve-the-table-ordering-experience-for-your-customers
- Cardápio Web, links por mesa: https://ajuda.cardapioweb.com/gestao/ver-meus-links.md
- Saipos, cardápio digital: https://saipos.com/teste/cardapio-digital/lara
- me&u: https://www.meandu.com/serve
- WCAG 2.2, tamanho de alvo: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- WCAG 2.2, contraste: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
- Android, tamanho de alvo: https://support.google.com/accessibility/android/answer/7101858
- MDN, `color-scheme`: https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme
- Chrome, tema escuro automático: https://developer.chrome.com/blog/auto-dark-theme
- Samsung Internet, modo escuro: https://developer.samsung.com/internet/blog/en/2020/12/15/dark-mode-in-samsung-internet
- Toast KDS: https://doc.toasttab.com/doc/platformguide/platformKDSOverview.html e https://doc.toasttab.com/doc/platformguide/platformKitchenUsingBumpBars.html
- GoTab, temporizador de pedidos: https://docs.gotab.io/operator/kds-printers-additional-display-setup/kds-ticket-timer/
- Toast, áreas e mesas: https://support.toasttab.com/en/article/Creating-Service-Areas-and-Table-Setup-1493049150430 e https://support.toasttab.com/en/article/New-POS-Managing-Tables
- Square, gestão de mesas: https://squareup.com/help/us/en/article/8146-customize-table-management-settings
- Toast, painel de relatórios: https://support.toasttab.com/en/article/How-to-Use-the-Toast-Reporting-Dashboard

Vistas só pelo resumo do buscador:

- Toast, pesquisa sobre cardápio por QR: https://pos.toasttab.com/blog/on-the-line/qr-code-menu-insights
- Restaurant Dive: https://www.restaurantdive.com/news/47-percent-consumers-uncomfortable-using-QR-codes-in-restaurants/648035/
- QSR Magazine: https://www.qsrmagazine.com/story/the-state-of-mobile-ordering-in-qsr-which-brands-are-winning-and-where-opportunity-still-lies/
- Nielsen Norman Group: https://www.nngroup.com/articles/hamburger-menus/ e https://www.nngroup.com/articles/contextual-menus-guidelines/
- Baymard: https://baymard.com/blog/grocery-add-to-cart-buttons e https://baymard.com/blog/auto-update-users-quantity-changes

### O que ficou sem confirmação

**Pontos que a pesquisa não conseguiu confirmar** e que ficam para conferir na implementação: disponibilidade do Supabase Cron por plano; qual biblioteca de QR code está mais atual; suporte exato a vibração no iPhone (o projeto usa detecção e não depende dela); comportamento do leitor de QR no Android.
