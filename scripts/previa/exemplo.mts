import type { BancoPrevia, Consulta } from "./banco.mts";

/**
 * "Gerar 30 dias de pedidos de exemplo" (botão da página de controle, `/__previa`): grava no banco da
 * prévia um histórico realista para o dono ver as estatísticas cheias.
 *
 * DETERMINÍSTICO: a semente é fixa (`SEMENTE`), então o mesmo restaurante e o mesmo dia de hoje dão
 * SEMPRE o mesmo histórico (o padrão é relativo a hoje: o 30º dia é o dia de operação atual). Rodar de
 * novo APAGA o exemplo anterior e grava de novo (nada se duplica), sem encostar nos pedidos reais da
 * prévia: o que é de exemplo se reconhece pelos ids (`e5e5e5e5-000N-...`).
 *
 * O que entra:
 *   - vários dias, com o movimento de um bar (sexta e sábado cheios, segunda fraca), das 17h às 2h,
 *     com pico às 21h e 22h;
 *   - comandas (mesas que pedem 1 a 4 vezes) divididas em 1 a 4 fichas por celular (com apelidos
 *     em parte das fichas), pedidos pelo celular e alguns lançados pelo balcão;
 *   - quase tudo entregue (tempos de 2 a 9 minutos, uns 10% atrasados), uns 6% cancelados (pelo cliente
 *     e recusados pelo balcão, com motivos) e um pedido de TESTE em vários dias (fora das estatísticas);
 *   - bebidas com popularidade desigual e um quarto do cardápio sem nenhuma venda;
 *   - chamados de atendente e de conta e avisos de item faltando/errado, todos já resolvidos.
 * Preço e nome gravados são os do cardápio de agora.
 */

export const SEMENTE = 20261120;
export const DIAS_DE_EXEMPLO = 30;

const PREFIXO = "e5e5e5e5";
const idDeExemplo = (familia: number, n: number) =>
  `${PREFIXO}-${String(familia).padStart(4, "0")}-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ORDEM = 1;
const COMANDA = 2;
const CHAMADO = 4;
const FICHA = 5;
const FALTA = 6;
const APARELHO = 7;
const ITEM = 8;

export type ResumoDoExemplo = {
  dias: number;
  pedidos: number;
  entregues: number;
  cancelados: number;
  testes: number;
  itens: number;
  comandas: number;
  fichas: number;
  chamados: number;
  faltas: number;
};

// ---- números repetíveis ----------------------------------------------------------------------------
function criarSorteio(semente: number) {
  let a = semente >>> 0;
  const proximo = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    proximo,
    inteiro: (min: number, max: number) => min + Math.floor(proximo() * (max - min + 1)),
    /** Escolhe um índice pelos pesos. */
    escolher(pesos: number[]): number {
      const total = pesos.reduce((s, p) => s + p, 0);
      let r = proximo() * total;
      for (let i = 0; i < pesos.length; i++) {
        r -= pesos[i];
        if (r < 0) return i;
      }
      return pesos.length - 1;
    },
  };
}

// ---- datas (só texto "AAAA-MM-DD"; sem fuso do computador) -------------------------------------------
function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

/** Relógio de parede (texto) de "dia + segundos desde a meia-noite do dia", passando da meia-noite. */
function relogio(dia: string, segundos: number): string {
  const dias = Math.floor(segundos / 86400);
  const resto = segundos - dias * 86400;
  const h = Math.floor(resto / 3600);
  const m = Math.floor((resto % 3600) / 60);
  const s = Math.floor(resto % 60);
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${somarDias(dia, dias)} ${dois(h)}:${dois(m)}:${dois(s)}`;
}

/** Dia de operação e segundos decorridos desde a meia-noite desse dia, de um instante, no fuso. */
function agoraNoFuso(
  agora: Date,
  fuso: string,
  viradaMin: number,
): { hoje: string; segundos: number } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(agora);
  const campo = (t: string) => Number(partes.find((p) => p.type === t)?.value ?? 0);
  const data = `${String(campo("year")).padStart(4, "0")}-${String(campo("month")).padStart(2, "0")}-${String(campo("day")).padStart(2, "0")}`;
  const segundosDoRelogio = campo("hour") * 3600 + campo("minute") * 60 + campo("second");
  if (segundosDoRelogio < viradaMin * 60) {
    return { hoje: somarDias(data, -1), segundos: segundosDoRelogio + 86400 };
  }
  return { hoje: data, segundos: segundosDoRelogio };
}

// ---- o movimento do bar -----------------------------------------------------------------------------
/** Visitas (comandas) esperadas por dia da semana (0 = domingo). */
const VISITAS_POR_DIA = [12, 6, 7, 9, 14, 22, 26];
/** Peso de cada hora de chegada, das 17h às 2h. */
const PESO_DA_HORA = [0.3, 0.6, 1.0, 1.5, 2.0, 2.0, 1.5, 0.9, 0.4];
const HORA_DE_ABERTURA = 17;

function diaDaSemana(iso: string): number {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

type Bebida = { id: string; nome: string; preco: number };
type Mesa = { id: string; numero: number };
type ItemGerado = { id: string; bebida: Bebida; quantidade: number };

type PedidoGerado = {
  id: string;
  dia: string;
  sessao: string;
  tabId: string | null;
  clientId: string | null;
  mesa: string;
  status: "delivered" | "cancelled";
  source: "qr" | "staff" | "test";
  criadoSeg: number;
  aceitoS: number | null;
  entregueS: number | null;
  canceladoS: number | null;
  canceladoPor: "client" | "staff" | null;
  motivo: string | null;
  itens: ItemGerado[];
};

type SessaoGerada = { id: string; mesa: string; abreSeg: number; fechaSeg: number; dia: string };
type FichaGerada = {
  id: string;
  mesa: string;
  sessao: string;
  numero: number;
  clientId: string;
  apelido: string | null;
  dia: string;
  abreSeg: number;
  fechaSeg: number;
};
type FaltaGerada = {
  id: string;
  mesa: string;
  sessao: string;
  tabId: string | null;
  orderId: string;
  orderItemId: string;
  clientId: string | null;
  reason: "missing" | "wrong_item";
  missingQuantity: number;
  note: string | null;
  dia: string;
  criadoSeg: number;
  resolvidoSeg: number;
};
type ChamadoGerado = {
  id: string;
  dia: string;
  mesa: string;
  tipo: "waiter" | "bill";
  criadoSeg: number;
  resolvidoS: number;
};

const MOTIVOS_DO_BALCAO = [
  "Bebida acabou",
  "Mesa vazia ou engano",
  "Fora do cardápio de hoje",
] as const;

const APELIDOS_DE_FICHA = [
  "João",
  "Ana",
  "Carlos",
  "Mari",
  "Lucas",
  "Bia",
  "Pedro",
  "Júlia",
  "Rafael",
  "Lari",
] as const;

const NOTAS_FALTA = ["Veio uma a menos", "Ainda não chegou na mesa", "Faltou na bandeja"] as const;

const NOTAS_ERRADO = ["Veio outra marca", "Era long neck e veio lata", "Veio sem gelo"] as const;

export type OpcoesDoExemplo = {
  /** O "agora" (só os testes passam; padrão: o relógio). */
  agora?: Date;
  dias?: number;
};

/** Grava (ou regrava) o histórico de exemplo. Tudo numa transação: se falhar, nada fica pela metade. */
export async function gerarPedidosDeExemplo(
  banco: BancoPrevia,
  opcoes: OpcoesDoExemplo = {},
): Promise<ResumoDoExemplo> {
  const agora = opcoes.agora ?? new Date();
  const dias = opcoes.dias ?? DIAS_DE_EXEMPLO;
  return banco.admin((q) => gravar(q, agora, dias));
}

async function gravar(q: Consulta, agora: Date, totalDeDias: number): Promise<ResumoDoExemplo> {
  const restaurante = (
    await q.query<{ id: string; timezone: string; cutoff: string }>(
      "select id, timezone, to_char(business_day_cutoff, 'HH24:MI') as cutoff from public.restaurants order by created_at limit 1",
    )
  ).rows[0];
  if (!restaurante) throw new Error("A prévia não tem restaurante (use 'Restaurar dados').");
  const rid = restaurante.id;
  const [hh, mm] = restaurante.cutoff.split(":").map(Number);
  const { hoje, segundos: agoraSeg } = agoraNoFuso(agora, restaurante.timezone, hh * 60 + mm);

  const bebidas = (
    await q.query<{ id: string; name: string; price_cents: number }>(
      `select p.id, p.name, p.price_cents
         from public.products p
         join public.categories c on c.id = p.category_id and c.restaurant_id = p.restaurant_id
        where p.restaurant_id = $1 and p.archived_at is null
        order by c.sort_order, p.sort_order, p.name, p.id`,
      [rid],
    )
  ).rows.map<Bebida>((b) => ({ id: b.id, nome: b.name, preco: b.price_cents }));
  const mesas = (
    await q.query<{ id: string; number: number }>(
      "select id, number from public.tables where restaurant_id = $1 and active and not is_technical order by number",
      [rid],
    )
  ).rows.map<Mesa>((m) => ({ id: m.id, numero: m.number }));
  if (bebidas.length < 4 || mesas.length === 0) {
    throw new Error("A prévia precisa de cardápio e de mesas ativas para gerar o exemplo.");
  }
  const equipe =
    (
      await q.query<{ id: string }>(
        "select id from public.profiles where restaurant_id = $1 and role = 'staff' and active order by created_at, id limit 1",
        [rid],
      )
    ).rows[0]?.id ?? null;

  // 1. apaga o exemplo anterior (só o que tem a marca) ------------------------------------------------
  await q.exec(`
    delete from public.missing_item_reports where id::text like '${PREFIXO}-%';
    delete from public.orders where id::text like '${PREFIXO}-%';
    delete from public.service_calls where id::text like '${PREFIXO}-%';
    delete from public.session_tabs where id::text like '${PREFIXO}-%';
    delete from public.table_sessions where id::text like '${PREFIXO}-%';
  `);

  // 2. a mesa técnica (onde ficam os pedidos de teste) ----------------------------------------------------
  let mesaTecnica = (
    await q.query<{ id: string }>(
      "select id from public.tables where restaurant_id = $1 and is_technical",
      [rid],
    )
  ).rows[0]?.id;
  if (!mesaTecnica) {
    mesaTecnica = (
      await q.query<{ id: string }>(
        `insert into public.tables (restaurant_id, area_id, number, is_technical, active, seats, x, y, w, h)
         values ($1, null, 0, true, false, 1, 0, 0, 1, 1) returning id`,
        [rid],
      )
    ).rows[0].id;
  }

  // 3. o histórico, na memória ------------------------------------------------------------------------------
  const sorteio = criarSorteio(SEMENTE);

  // popularidade: ordem embaralhada, peso decrescente, e o último quarto do cardápio nunca vende
  const embaralhadas = [...bebidas];
  for (let i = embaralhadas.length - 1; i > 0; i--) {
    const j = sorteio.inteiro(0, i);
    [embaralhadas[i], embaralhadas[j]] = [embaralhadas[j], embaralhadas[i]];
  }
  const vendaveis = Math.max(3, Math.floor(embaralhadas.length * 0.75));
  const pesoDaBebida = new Map<string, number>(
    embaralhadas.map((b, i) => [b.id, i < vendaveis ? 1 / Math.pow(i + 1, 0.85) : 0]),
  );
  const pesoDaMesa = mesas.map(() => 0.4 + sorteio.proximo() * 1.2);

  const pedidos: PedidoGerado[] = [];
  const sessoes: SessaoGerada[] = [];
  const fichas: FichaGerada[] = [];
  const chamados: ChamadoGerado[] = [];
  const faltas: FaltaGerada[] = [];
  const itensComFalta = new Set<string>();
  let numeroDeSessao = 0;
  let numeroDePedido = 0;
  let numeroDeChamado = 0;
  let numeroDeFicha = 0;
  let numeroDeAparelho = 0;
  let numeroDeItem = 0;
  let numeroDeFalta = 0;

  const escolherBebidas = (quantasLinhas: number) => {
    const linhas: { bebida: Bebida; quantidade: number }[] = [];
    const usadas = new Set<string>();
    for (let i = 0; i < quantasLinhas; i++) {
      const pesos = bebidas.map((b) => (usadas.has(b.id) ? 0 : (pesoDaBebida.get(b.id) ?? 0)));
      if (pesos.every((p) => p === 0)) break;
      const bebida = bebidas[sorteio.escolher(pesos)];
      usadas.add(bebida.id);
      linhas.push({ bebida, quantidade: [1, 2, 3][sorteio.escolher([0.6, 0.3, 0.1])] });
    }
    return linhas;
  };

  for (let i = totalDeDias - 1; i >= 0; i--) {
    const dia = somarDias(hoje, -i);
    const ehHoje = i === 0;

    // Hoje só vai até uns 16 minutos atrás (para tudo já ter sido entregue). Se ainda é cedo (de manhã),
    // o "hoje" ganha movimento de almoço, para a tela "Hoje" não aparecer vazia.
    const fimDeHoje = agoraSeg - 16 * 60;
    const diurno = ehHoje && fimDeHoje < HORA_DE_ABERTURA * 3600 + 30 * 60;
    const INICIO_DO_ALMOCO = 11 * 3600 + 30 * 60;
    if (diurno && fimDeHoje < INICIO_DO_ALMOCO + 10 * 60) continue; // recém passou da virada do dia

    const base = VISITAS_POR_DIA[diaDaSemana(dia)];
    let visitas = Math.max(2, Math.round(base * (0.8 + sorteio.proximo() * 0.4)));
    if (ehHoje) {
      const fracao = diurno
        ? 0.3
        : Math.min(1, Math.max(0.2, (fimDeHoje - HORA_DE_ABERTURA * 3600) / (9 * 3600)));
      visitas = Math.max(2, Math.round(visitas * fracao));
    }

    for (let v = 0; v < visitas; v++) {
      const mesa = mesas[sorteio.escolher(pesoDaMesa)];
      const chegada = diurno
        ? sorteio.inteiro(INICIO_DO_ALMOCO, fimDeHoje)
        : (HORA_DE_ABERTURA + sorteio.escolher(PESO_DA_HORA)) * 3600 + sorteio.inteiro(0, 3599);
      if (ehHoje && chegada > fimDeHoje) continue;

      const sessaoId = idDeExemplo(COMANDA, ++numeroDeSessao);
      const quantosPedidos = [1, 2, 3, 4][sorteio.escolher([0.45, 0.3, 0.15, 0.1])];
      let proximoPedido = chegada;
      let ultimaEntrega = chegada;
      let criouAlgum = false;
      const pedidosDaVisita: PedidoGerado[] = [];

      for (let p = 0; p < quantosPedidos; p++) {
        if (ehHoje && proximoPedido > fimDeHoje) break;
        const criado = proximoPedido;
        const origem = sorteio.proximo() < 0.15 ? "staff" : "qr";
        const escolhidas = escolherBebidas([1, 2, 3][sorteio.escolher([0.5, 0.35, 0.15])]);
        if (escolhidas.length === 0) continue;

        const itens: ItemGerado[] = escolhidas.map((l) => ({
          id: idDeExemplo(ITEM, ++numeroDeItem),
          bebida: l.bebida,
          quantidade: l.quantidade,
        }));
        const cancelado = sorteio.proximo() < 0.06;
        const aceito = sorteio.inteiro(20, 120);
        const atraso = sorteio.proximo() < 0.12 ? sorteio.inteiro(180, 420) : 0;
        const entregue = aceito + sorteio.inteiro(70, 230) + atraso;
        const base: Omit<
          PedidoGerado,
          "status" | "aceitoS" | "entregueS" | "canceladoS" | "canceladoPor" | "motivo"
        > = {
          id: idDeExemplo(ORDEM, ++numeroDePedido),
          dia,
          sessao: sessaoId,
          tabId: null,
          clientId: null,
          mesa: mesa.id,
          source: origem,
          criadoSeg: criado,
          itens,
        };
        if (cancelado) {
          const pelaMesa = sorteio.proximo() < 0.35;
          pedidosDaVisita.push({
            ...base,
            status: "cancelled",
            aceitoS: null,
            entregueS: null,
            canceladoS: sorteio.inteiro(40, 240),
            canceladoPor: pelaMesa ? "client" : "staff",
            motivo: pelaMesa ? null : MOTIVOS_DO_BALCAO[sorteio.escolher([0.5, 0.3, 0.2])],
          });
          ultimaEntrega = Math.max(ultimaEntrega, criado + 240);
        } else {
          pedidosDaVisita.push({
            ...base,
            status: "delivered",
            aceitoS: aceito,
            entregueS: entregue,
            canceladoS: null,
            canceladoPor: null,
            motivo: null,
          });
          ultimaEntrega = Math.max(ultimaEntrega, criado + entregue);
        }
        criouAlgum = true;
        proximoPedido = criado + sorteio.inteiro(20, 55) * 60;
      }

      if (!criouAlgum) {
        numeroDeSessao--; // a comanda ficou sem pedido: não existe
        continue;
      }

      const abreSeg = chegada - sorteio.inteiro(0, 120);
      const fechaSeg = Math.max(
        abreSeg,
        Math.min(
          ultimaEntrega + sorteio.inteiro(10, 25) * 60,
          ehHoje ? agoraSeg - 60 : Number.POSITIVE_INFINITY,
        ),
      );

      sessoes.push({
        id: sessaoId,
        mesa: mesa.id,
        dia,
        abreSeg,
        fechaSeg,
      });

      const qtdFichas = [1, 2, 3, 4][sorteio.escolher([0.4, 0.35, 0.18, 0.07])];
      const fichasDaVisita: FichaGerada[] = [];
      for (let f = 1; f <= qtdFichas; f++) {
        const ficha: FichaGerada = {
          id: idDeExemplo(FICHA, ++numeroDeFicha),
          mesa: mesa.id,
          sessao: sessaoId,
          numero: f,
          clientId: idDeExemplo(APARELHO, ++numeroDeAparelho),
          apelido:
            sorteio.proximo() < 0.45
              ? APELIDOS_DE_FICHA[sorteio.inteiro(0, APELIDOS_DE_FICHA.length - 1)]
              : null,
          dia,
          abreSeg,
          fechaSeg,
        };
        fichasDaVisita.push(ficha);
        fichas.push(ficha);
      }

      let indiceQr = 0;
      for (const pedido of pedidosDaVisita) {
        if (pedido.source === "qr") {
          const ficha =
            indiceQr < fichasDaVisita.length
              ? fichasDaVisita[indiceQr]
              : fichasDaVisita[sorteio.inteiro(0, fichasDaVisita.length - 1)];
          indiceQr++;
          pedido.tabId = ficha.id;
          pedido.clientId = ficha.clientId;
        }
        pedidos.push(pedido);

        if (pedido.source === "qr" && pedido.status === "delivered" && pedido.entregueS !== null) {
          if (sorteio.proximo() < 0.03) {
            const item = pedido.itens[sorteio.inteiro(0, pedido.itens.length - 1)];
            if (!itensComFalta.has(item.id)) {
              const entregueSeg = pedido.criadoSeg + pedido.entregueS;
              const minCriado = entregueSeg + 60;
              const maxCriado = Math.min(
                entregueSeg + 240,
                fechaSeg,
                ehHoje ? agoraSeg - 60 : Number.POSITIVE_INFINITY,
              );
              if (minCriado <= maxCriado) {
                const criadoFaltaSeg = sorteio.inteiro(minCriado, maxCriado);
                const minResolvido = criadoFaltaSeg + 45;
                const maxResolvido = Math.min(
                  criadoFaltaSeg + 240,
                  ehHoje ? agoraSeg : Number.POSITIVE_INFINITY,
                );
                const resolvidoFaltaSeg =
                  maxResolvido >= minResolvido
                    ? sorteio.inteiro(minResolvido, maxResolvido)
                    : criadoFaltaSeg;
                const reason = sorteio.proximo() < 0.75 ? "missing" : "wrong_item";
                const note =
                  reason === "missing"
                    ? sorteio.proximo() < 0.4
                      ? NOTAS_FALTA[sorteio.inteiro(0, NOTAS_FALTA.length - 1)]
                      : null
                    : sorteio.proximo() < 0.5
                      ? NOTAS_ERRADO[sorteio.inteiro(0, NOTAS_ERRADO.length - 1)]
                      : null;
                itensComFalta.add(item.id);
                faltas.push({
                  id: idDeExemplo(FALTA, ++numeroDeFalta),
                  mesa: pedido.mesa,
                  sessao: pedido.sessao,
                  tabId: pedido.tabId,
                  orderId: pedido.id,
                  orderItemId: item.id,
                  clientId: pedido.clientId,
                  reason,
                  missingQuantity: sorteio.inteiro(1, item.quantidade),
                  note,
                  dia,
                  criadoSeg: criadoFaltaSeg,
                  resolvidoSeg: resolvidoFaltaSeg,
                });
              }
            }
          }
        }
      }
    }

    // um pedido de TESTE em alguns dias, antes de abrir (treino do som, fora das estatísticas)
    if (sorteio.proximo() < 0.4 && (!ehHoje || fimDeHoje > 16 * 3600 + 50 * 60)) {
      const sessaoId = idDeExemplo(COMANDA, ++numeroDeSessao);
      const criado = 16 * 3600 + 40 * 60;
      sessoes.push({
        id: sessaoId,
        mesa: mesaTecnica,
        dia,
        abreSeg: criado - 60,
        fechaSeg: criado + 900,
      });
      pedidos.push({
        id: idDeExemplo(ORDEM, ++numeroDePedido),
        dia,
        sessao: sessaoId,
        tabId: null,
        clientId: null,
        mesa: mesaTecnica,
        status: "delivered",
        source: "test",
        criadoSeg: criado,
        aceitoS: 30,
        entregueS: 120,
        canceladoS: null,
        canceladoPor: null,
        motivo: null,
        itens: escolherBebidas(2).map((l) => ({
          id: idDeExemplo(ITEM, ++numeroDeItem),
          bebida: l.bebida,
          quantidade: l.quantidade,
        })),
      });
    }

    // chamados do dia
    const doDia = pedidos.filter((p) => p.dia === dia && p.source !== "test");
    const quantosChamados = Math.round(visitas * 0.5);
    for (let c = 0; c < quantosChamados && doDia.length > 0; c++) {
      const hora = sorteio.escolher(PESO_DA_HORA);
      const criado = (HORA_DE_ABERTURA + hora) * 3600 + sorteio.inteiro(0, 3599);
      if (ehHoje && criado > fimDeHoje) continue;
      const tipo = sorteio.proximo() < 0.7 ? "waiter" : "bill";
      chamados.push({
        id: idDeExemplo(CHAMADO, ++numeroDeChamado),
        dia,
        mesa: mesas[sorteio.escolher(pesoDaMesa)].id,
        tipo,
        criadoSeg: criado,
        resolvidoS: tipo === "waiter" ? sorteio.inteiro(40, 220) : sorteio.inteiro(60, 300),
      });
    }
  }

  // 4. números do dia: depois dos pedidos reais que já existem naquele dia ---------------------------------
  const existentes = new Map(
    (
      await q.query<{ dia: string; maior: number }>(
        `select business_day::text as dia, max(daily_number)::int as maior
           from public.orders
          where restaurant_id = $1 and daily_number < 9000
          group by business_day`,
        [rid],
      )
    ).rows.map((r) => [r.dia, r.maior] as const),
  );
  const numeroDoPedido = new Map<string, number>();
  const ultimoDoDia = new Map<string, number>();
  const porDia = new Map<string, PedidoGerado[]>();
  for (const p of pedidos) {
    if (p.source === "test") continue;
    (porDia.get(p.dia) ?? porDia.set(p.dia, []).get(p.dia)!).push(p);
  }
  for (const [dia, lista] of porDia) {
    lista.sort((a, b) => a.criadoSeg - b.criadoSeg || a.id.localeCompare(b.id));
    let n = existentes.get(dia) ?? 0;
    for (const p of lista) numeroDoPedido.set(p.id, ++n);
    ultimoDoDia.set(dia, n);
  }
  for (const p of pedidos) if (p.source === "test") numeroDoPedido.set(p.id, 9500);

  // 5. grava (sem os avisos em tempo real: são centenas de linhas de histórico) --------------------------
  await q.exec(`
    alter table public.orders disable trigger notify_balcao_insert;
    alter table public.service_calls disable trigger notify_balcao_insert;
    alter table public.session_tabs disable trigger notify_balcao_session_tab_insert;
    alter table public.missing_item_reports disable trigger notify_balcao_missing_item_insert;
  `);
  const lote = 400;
  const fuso = restaurante.timezone;

  for (let i = 0; i < sessoes.length; i += lote) {
    const parte = sessoes.slice(i, i + lote).map((s) => ({
      id: s.id,
      mesa: s.mesa,
      abre: relogio(s.dia, s.abreSeg),
      fecha: relogio(s.dia, s.fechaSeg),
    }));
    await q.query(
      `insert into public.table_sessions (id, restaurant_id, table_id, opened_at, closed_at)
       select x.id, $2::uuid, x.mesa, x.abre::timestamp at time zone $3, x.fecha::timestamp at time zone $3
         from jsonb_to_recordset($1::jsonb) as x(id uuid, mesa uuid, abre text, fecha text)`,
      [JSON.stringify(parte), rid, fuso],
    );
  }

  for (let i = 0; i < fichas.length; i += lote) {
    const parte = fichas.slice(i, i + lote).map((f) => ({
      id: f.id,
      mesa: f.mesa,
      sessao: f.sessao,
      numero: f.numero,
      aparelho: f.clientId,
      apelido: f.apelido,
      abre: relogio(f.dia, f.abreSeg),
      fecha: relogio(f.dia, f.fechaSeg),
    }));
    await q.query(
      `insert into public.session_tabs
         (id, restaurant_id, table_id, session_id, tab_number, client_id, label, opened_at, closed_at)
       select x.id, $2::uuid, x.mesa, x.sessao, x.numero, x.aparelho, x.apelido,
              x.abre::timestamp at time zone $3, x.fecha::timestamp at time zone $3
         from jsonb_to_recordset($1::jsonb)
              as x(id uuid, mesa uuid, sessao uuid, numero int, aparelho uuid, apelido text, abre text, fecha text)`,
      [JSON.stringify(parte), rid, fuso],
    );
  }

  for (let i = 0; i < pedidos.length; i += lote) {
    const parte = pedidos.slice(i, i + lote).map((p) => ({
      id: p.id,
      numero: numeroDoPedido.get(p.id),
      mesa: p.mesa,
      sessao: p.sessao,
      ficha: p.tabId,
      aparelho: p.clientId,
      status: p.status,
      origem: p.source,
      chave: p.id.replace(`${PREFIXO}-0001-`, `${PREFIXO}-0003-`),
      total: p.itens.reduce((t, l) => t + l.quantidade * l.bebida.preco, 0),
      criado: relogio(p.dia, p.criadoSeg),
      aceito: p.aceitoS,
      entregue: p.entregueS,
      cancelado: p.canceladoS,
      por: p.canceladoPor,
      motivo: p.motivo,
    }));
    await q.query(
      `insert into public.orders
         (id, restaurant_id, daily_number, table_id, session_id, tab_id, status, source, client_id, idempotency_key, total_cents,
          created_at, seen_at, accepted_at, delivered_at, cancelled_at, cancelled_by, cancel_reason, handled_by)
       select x.id, $2::uuid, x.numero, x.mesa, x.sessao, x.ficha,
              x.status::public.order_status, x.origem::public.order_source, x.aparelho, x.chave, x.total,
              c.t, c.t + make_interval(secs => 8),
              c.t + make_interval(secs => x.aceito),
              c.t + make_interval(secs => x.entregue),
              c.t + make_interval(secs => x.cancelado),
              x.por::public.order_cancelled_by, x.motivo,
              case when x.origem = 'test' then null else $4::uuid end
         from jsonb_to_recordset($1::jsonb)
              as x(id uuid, numero int, mesa uuid, sessao uuid, ficha uuid, aparelho uuid, status text, origem text, chave uuid, total int,
                   criado text, aceito int, entregue int, cancelado int, por text, motivo text)
         cross join lateral (select x.criado::timestamp at time zone $3 as t) c`,
      [JSON.stringify(parte), rid, fuso, equipe],
    );
  }

  const linhas = pedidos.flatMap((p) =>
    p.itens.map((l) => ({
      id: l.id,
      pedido: p.id,
      produto: l.bebida.id,
      nome: l.bebida.nome,
      preco: l.bebida.preco,
      quantidade: l.quantidade,
    })),
  );
  for (let i = 0; i < linhas.length; i += lote) {
    await q.query(
      `insert into public.order_items (id, restaurant_id, order_id, product_id, product_name, unit_price_cents, quantity)
       select x.id, $2::uuid, x.pedido, x.produto, x.nome, x.preco, x.quantidade
         from jsonb_to_recordset($1::jsonb)
              as x(id uuid, pedido uuid, produto uuid, nome text, preco int, quantidade int)`,
      [JSON.stringify(linhas.slice(i, i + lote)), rid],
    );
  }

  for (let i = 0; i < faltas.length; i += lote) {
    const parte = faltas.slice(i, i + lote).map((f) => ({
      id: f.id,
      mesa: f.mesa,
      sessao: f.sessao,
      ficha: f.tabId,
      pedido: f.orderId,
      item: f.orderItemId,
      aparelho: f.clientId,
      motivo: f.reason,
      quantidade: f.missingQuantity,
      nota: f.note,
      criado: relogio(f.dia, f.criadoSeg),
      resolvido: relogio(f.dia, f.resolvidoSeg),
    }));
    await q.query(
      `insert into public.missing_item_reports
         (id, restaurant_id, table_id, session_id, tab_id, order_id, order_item_id, client_id,
          reason, missing_quantity, note, status, created_at, resolved_at, resolved_by)
       select x.id, $2::uuid, x.mesa, x.sessao, x.ficha, x.pedido, x.item, x.aparelho,
              x.motivo::public.missing_item_reason, x.quantidade, x.nota, 'resolved'::public.missing_item_status,
              x.criado::timestamp at time zone $3, x.resolvido::timestamp at time zone $3, $4::uuid
         from jsonb_to_recordset($1::jsonb)
              as x(id uuid, mesa uuid, sessao uuid, ficha uuid, pedido uuid, item uuid, aparelho uuid,
                   motivo text, quantidade int, nota text, criado text, resolvido text)`,
      [JSON.stringify(parte), rid, fuso, equipe],
    );
  }

  for (let i = 0; i < chamados.length; i += lote) {
    const parte = chamados.slice(i, i + lote).map((c) => ({
      id: c.id,
      mesa: c.mesa,
      tipo: c.tipo,
      criado: relogio(c.dia, c.criadoSeg),
      resolvido: c.resolvidoS,
    }));
    await q.query(
      `insert into public.service_calls (id, restaurant_id, table_id, kind, status, created_at, resolved_at)
       select x.id, $2::uuid, x.mesa, x.tipo::public.service_call_kind, 'done',
              c.t, c.t + make_interval(secs => x.resolvido)
         from jsonb_to_recordset($1::jsonb) as x(id uuid, mesa uuid, tipo text, criado text, resolvido int)
         cross join lateral (select x.criado::timestamp at time zone $3 as t) c`,
      [JSON.stringify(parte), rid, fuso],
    );
  }

  // o contador do número do dia fica depois do último pedido de exemplo
  for (const [dia, ultimo] of ultimoDoDia) {
    await q.query(
      `insert into private.order_counters (restaurant_id, business_day, last_number)
       values ($1, $2::date, $3)
       on conflict (restaurant_id, business_day)
       do update set last_number = greatest(private.order_counters.last_number, excluded.last_number)`,
      [rid, dia, ultimo],
    );
  }

  await q.exec(`
    alter table public.orders enable trigger notify_balcao_insert;
    alter table public.service_calls enable trigger notify_balcao_insert;
    alter table public.session_tabs enable trigger notify_balcao_session_tab_insert;
    alter table public.missing_item_reports enable trigger notify_balcao_missing_item_insert;
  `);

  const reais = pedidos.filter((p) => p.source !== "test");
  return {
    dias: totalDeDias,
    pedidos: reais.length,
    entregues: reais.filter((p) => p.status === "delivered").length,
    cancelados: reais.filter((p) => p.status === "cancelled").length,
    testes: pedidos.length - reais.length,
    itens: linhas.length,
    comandas: sessoes.length,
    fichas: fichas.length,
    chamados: chamados.length,
    faltas: faltas.length,
  };
}
