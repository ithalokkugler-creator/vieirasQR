import type { ReactNode } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { cn } from "@/lib/cn";
import type { Relatorio } from "@/lib/estatisticas/contratos";
import {
  compararQuantidade,
  compararTempo,
  formatarDuracao,
  larguraDaBarra,
  rotuloDoCancelamento,
  type Comparacao,
} from "@/lib/estatisticas/formato";
import {
  rotuloDoPeriodo,
  type Atalho,
  type DataISO,
  type Periodo,
} from "@/lib/estatisticas/periodo";
import { formatBRL, formatCount, formatPercent } from "@/lib/format";
import { drinkImageUrl } from "@/lib/pedidos/catalogo";
import { BebidasPorDia, MapaDeCalor } from "./graficos";
import { FotoPequena } from "./foto-pequena";
import { MaisVendidas } from "./mais-vendidas";
import { SeletorDePeriodo } from "./seletor-de-periodo";

/**
 * D1, Estatísticas (/dono). Componente de servidor: recebe o relatório do banco (stats_report) já
 * validado e só desenha. Linguagem para quem não é de informática: "Vendas registradas" com a nota de
 * que é estimativa (o pagamento acontece fora do sistema); a resposta vem antes do gráfico (quatro
 * números grandes no topo, com a comparação com o período anterior). No celular os blocos empilham.
 */

type Props = {
  relatorio: Relatorio;
  periodo: Periodo;
  atalho: Atalho;
  hoje: DataISO;
  /** Endereço do Supabase, para a foto pequena das bebidas. */
  supabaseUrl: string | undefined;
  /** Texto de aviso quando o endereço trazia datas que não servem. */
  aviso: string | null;
  /** Endereço da planilha deste período. */
  enderecoDaPlanilha: string;
};

export function TelaEstatisticas({
  relatorio,
  periodo,
  atalho,
  hoje,
  supabaseUrl,
  aviso,
  enderecoDaPlanilha,
}: Props) {
  const r = relatorio;
  const atual = r.overview.current;
  const vazio = atual.orders === 0;
  const foto = (caminho: string | null) => drinkImageUrl(caminho, supabaseUrl);

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6" data-testid="tela-estatisticas">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-table text-fg">Estatísticas</h1>
            <p className="text-body text-muted" data-testid="rotulo-do-periodo">
              {rotuloDoPeriodo(periodo, hoje)}
              {r.period.days > 1 ? ` · ${r.period.days} dias` : ""}
            </p>
          </div>
          <a
            href={enderecoDaPlanilha}
            download
            data-testid="baixar-planilha"
            className={buttonClasses({ variant: "secondary" })}
          >
            Baixar planilha (CSV)
          </a>
        </div>
        <SeletorDePeriodo atalho={atalho} periodo={periodo} hoje={hoje} />
        {aviso ? <Notice data-testid="aviso-do-periodo">{aviso}</Notice> : null}
        <p className="text-desc text-muted">
          O dia de operação vira às {r.restaurant.business_day_cutoff}: o que sai de madrugada conta
          no dia anterior. Os pedidos de teste e os cancelados ficam fora das vendas.
        </p>
      </header>

      {vazio ? <EstadoVazio cancelados={atual.cancelled} /> : null}

      {!vazio ? (
        <>
          <NumerosDoTopo r={r} />

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <Bloco titulo="Bebidas por dia" pergunta="Como foi o período?">
              <BebidasPorDia
                dias={r.by_day.map((d) => ({
                  dia: d.day,
                  bebidas: d.drinks,
                  vendasCentavos: d.sales_cents,
                  pedidos: d.orders,
                }))}
              />
            </Bloco>

            <Bloco titulo="Mais vendidas" pergunta="O que não pode faltar?">
              <MaisVendidas
                porQuantidade={r.top_by_quantity.map((p) => linhaDeRanking(p, foto))}
                porValor={r.top_by_value.map((p) => linhaDeRanking(p, foto))}
              />
            </Bloco>

            <Bloco titulo="Horários de pico" pergunta="Quando preciso de mais gente?">
              {r.by_hour.length > 0 ? (
                <MapaDeCalor
                  celulas={r.by_hour.map((h) => ({ dow: h.dow, hora: h.hour, bebidas: h.drinks }))}
                  horaDaVirada={r.restaurant.cutoff_hour}
                />
              ) : (
                <p className="text-body text-muted">Sem bebidas entregues neste período.</p>
              )}
            </Bloco>

            <Bloco titulo="Mesas que mais pedem" pergunta="Que parte do salão rende mais?">
              <MesasQueMaisPedem mesas={r.by_table} />
            </Bloco>

            <Bloco titulo="Menos vendidas" pergunta="O que posso tirar do cardápio?">
              <MenosVendidas itens={r.least_sold} foto={foto} />
            </Bloco>

            <Bloco titulo="Por categoria" pergunta="Quanto vem de cada tipo de bebida?">
              <PorCategoria categorias={r.by_category} total={atual.sales_cents} />
            </Bloco>

            <div className="grid min-w-0 grid-cols-1 content-start gap-4">
              <Bloco titulo="Atendimento" pergunta="Estamos atendendo rápido?">
                <Atendimento servico={r.service} />
              </Bloco>
              <Bloco
                titulo="Itens faltando"
                pergunta="Houve aviso de bebida que não chegou ou veio errada?"
              >
                <ItensFaltando faltas={r.missing_reports} foto={foto} />
              </Bloco>
            </div>

            <div className="grid min-w-0 grid-cols-1 content-start gap-4">
              <Bloco titulo="Ticket médio" pergunta="Quanto cada pedido, ficha e mesa gastam?">
                <TicketMedio ticket={r.ticket} />
              </Bloco>
              <Bloco titulo="Chamados" pergunta="Quantas vezes chamaram e quanto demoramos?">
                <Chamados chamados={r.calls} />
              </Bloco>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}

function linhaDeRanking(
  p: Relatorio["top_by_quantity"][number],
  foto: (caminho: string | null) => string | null,
) {
  return {
    id: p.product_id,
    nome: p.name,
    fotoUrl: foto(p.image_thumb_path),
    quantidade: p.quantity,
    valorCentavos: p.value_cents,
  };
}

// ------------------------------------------------------------------------------------------
function EstadoVazio({ cancelados }: { cancelados: number }) {
  return (
    <section
      data-testid="estado-vazio"
      className="rounded-card border-2 border-line bg-surface px-4 py-10 text-center"
    >
      <h2 className="text-item text-fg">Ainda não há pedidos entregues neste período</h2>
      <p className="mx-auto mt-2 max-w-prose text-body text-muted">
        Escolha outro período ou volte depois que o balcão marcar pedidos como entregues. Só os
        pedidos entregues entram nas vendas.
      </p>
      {cancelados > 0 ? (
        <p className="mt-3 text-body text-muted">
          Neste período houve {formatCount(cancelados)}{" "}
          {cancelados === 1 ? "pedido cancelado" : "pedidos cancelados"}.
        </p>
      ) : null}
    </section>
  );
}

function Bloco({
  titulo,
  pergunta,
  children,
}: {
  titulo: string;
  pergunta: string;
  children: ReactNode;
}) {
  const id = `bloco-${titulo
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z]+/g, "-")}`;
  return (
    <section
      aria-labelledby={id}
      data-testid={id}
      className="rounded-card border-2 border-line bg-surface p-4"
    >
      <h2 id={id} className="text-item text-fg">
        {titulo}
      </h2>
      <p className="mb-3 text-desc text-muted">{pergunta}</p>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------------------------------
function CartaoDeNumero({
  titulo,
  valor,
  detalhe,
  comparacao,
  testid,
}: {
  titulo: string;
  valor: string;
  detalhe?: ReactNode;
  comparacao: Comparacao;
  testid: string;
}) {
  return (
    <div
      data-testid={testid}
      className="rounded-card border-2 border-line bg-surface p-4"
      role="group"
      aria-label={titulo}
    >
      <p className="text-desc font-bold tracking-wide text-muted uppercase">{titulo}</p>
      <p className="text-table text-fg tabular-nums" data-testid={`${testid}-valor`}>
        {valor}
      </p>
      {detalhe ? <p className="text-desc text-muted">{detalhe}</p> : null}
      <p
        className={cn(
          "mt-1 text-desc font-bold",
          comparacao.boa === true && "text-primary",
          comparacao.boa === false && "text-danger",
          comparacao.boa === null && "text-muted",
        )}
      >
        {comparacao.texto}
      </p>
    </div>
  );
}

function NumerosDoTopo({ r }: { r: Relatorio }) {
  const a = r.overview.current;
  const p = r.overview.previous;
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      data-testid="numeros-do-topo"
    >
      <CartaoDeNumero
        testid="numero-bebidas"
        titulo="Bebidas vendidas"
        valor={formatCount(a.drinks)}
        comparacao={compararQuantidade(a.drinks, p.drinks)}
      />
      <CartaoDeNumero
        testid="numero-vendas"
        titulo="Vendas registradas"
        valor={formatBRL(a.sales_cents)}
        detalhe={
          <>
            Celular {formatBRL(a.sales_qr_cents)} · Balcão {formatBRL(a.sales_staff_cents)}
            <br />
            Estimativa: o pagamento acontece fora do sistema.
          </>
        }
        comparacao={compararQuantidade(a.sales_cents, p.sales_cents)}
      />
      <CartaoDeNumero
        testid="numero-pedidos"
        titulo="Pedidos entregues"
        valor={formatCount(a.orders)}
        detalhe={`${formatCount(a.orders_qr)} pelo celular · ${formatCount(a.orders_staff)} no balcão`}
        comparacao={compararQuantidade(a.orders, p.orders)}
      />
      <CartaoDeNumero
        testid="numero-tempo"
        titulo="Tempo até entregar"
        valor={formatarDuracao(a.avg_deliver_s)}
        detalhe="Do envio até o clique em “Entregue”"
        comparacao={compararTempo(a.avg_deliver_s, p.avg_deliver_s)}
      />
    </div>
  );
}

// ------------------------------------------------------------------------------------------
function MesasQueMaisPedem({ mesas }: { mesas: Relatorio["by_table"] }) {
  if (mesas.length === 0) return <p className="text-body text-muted">Sem pedidos por mesa.</p>;
  const maximo = Math.max(...mesas.map((m) => m.drinks));
  return (
    <div className="space-y-3">
      <ol className="space-y-2" data-testid="lista-de-mesas">
        {mesas.slice(0, 10).map((m, i) => {
          const fichas = m.tabs ?? 0;
          return (
            <li key={m.table_number} className="flex items-center gap-3">
              <span className="w-6 shrink-0 text-right text-desc font-bold text-muted tabular-nums">
                {i + 1}.
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-body font-bold text-fg">Mesa {m.table_number}</span>
                  <span className="text-body text-fg tabular-nums">
                    {formatCount(m.drinks)} {m.drinks === 1 ? "bebida" : "bebidas"}
                  </span>
                </div>
                <div className="mt-1 h-2.5 rounded-full bg-surface-2" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${larguraDaBarra(m.drinks, maximo)}%` }}
                  />
                </div>
                <p className="mt-0.5 text-desc text-muted tabular-nums">
                  {formatCount(m.orders)} {m.orders === 1 ? "pedido" : "pedidos"} ·{" "}
                  {fichas > 0 ? (
                    <>
                      {formatCount(fichas)} {fichas === 1 ? "ficha" : "fichas"} ·{" "}
                    </>
                  ) : null}
                  {formatBRL(m.value_cents)}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="text-desc text-muted">
        Quando a planta do salão estiver pronta, estas mesas aparecem pintadas num mapa, da mais
        clara à mais escura.
      </p>
    </div>
  );
}

function MenosVendidas({
  itens,
  foto,
}: {
  itens: Relatorio["least_sold"];
  foto: (caminho: string | null) => string | null;
}) {
  if (itens.length === 0) {
    return <p className="text-body text-muted">O cardápio ainda não tem bebidas.</p>;
  }
  return (
    <ul className="space-y-2" data-testid="lista-menos-vendidas">
      {itens.map((b) => (
        <li key={b.product_id} className="flex items-center gap-3">
          <FotoPequena url={foto(b.image_thumb_path)} nome={b.name} />
          <span className="min-w-0 flex-1 truncate text-body text-fg">{b.name}</span>
          <span className="shrink-0 text-body font-bold text-fg tabular-nums">
            {b.quantity === 0 ? "não vendeu" : formatCount(b.quantity)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PorCategoria({
  categorias,
  total,
}: {
  categorias: Relatorio["by_category"];
  total: number;
}) {
  if (categorias.length === 0)
    return <p className="text-body text-muted">Sem vendas por categoria.</p>;
  return (
    <ul className="space-y-3" data-testid="lista-de-categorias">
      {categorias.map((c) => {
        const parte = total > 0 ? (c.value_cents / total) * 100 : 0;
        return (
          <li key={c.category_id}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-body font-bold text-fg">{c.name}</span>
              <span className="text-body text-fg tabular-nums">{formatBRL(c.value_cents)}</span>
            </div>
            <div className="mt-1 h-2.5 rounded-full bg-surface-2" aria-hidden="true">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.round(parte)}%` }}
              />
            </div>
            <p className="mt-0.5 text-desc text-muted tabular-nums">
              {formatPercent(Math.round(parte))}% das vendas · {formatCount(c.drinks)}{" "}
              {c.drinks === 1 ? "bebida" : "bebidas"}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-2 last:border-b-0">
      <dt className="text-body text-muted">{rotulo}</dt>
      <dd className="text-right text-body font-bold text-fg tabular-nums">{children}</dd>
    </div>
  );
}

function Atendimento({ servico: s }: { servico: Relatorio["service"] }) {
  // agrupa os motivos pelo texto que o dono lê (vários textos livres iguais viram um só)
  const motivos = new Map<string, number>();
  for (const m of s.cancel_reasons) {
    const rotulo = rotuloDoCancelamento(m.cancelled_by, m.reason);
    motivos.set(rotulo, (motivos.get(rotulo) ?? 0) + m.count);
  }
  return (
    <div className="space-y-3" data-testid="atendimento">
      <dl>
        <Linha rotulo="Tempo até começar o preparo">{formatarDuracao(s.avg_accept_s)}</Linha>
        <Linha rotulo="Tempo até entregar">{formatarDuracao(s.avg_deliver_s)}</Linha>
        <Linha rotulo={`Atrasados (mais de ${formatarDuracao(s.late_after_s)})`}>
          {formatCount(s.late)} de {formatCount(s.delivered)}
        </Linha>
        <Linha rotulo="Cancelados">
          {formatCount(s.cancelled)}
          {s.cancelled > 0 ? (
            <span className="block text-desc font-normal text-muted">
              {formatCount(s.cancelled_by_client)} pelo cliente ·{" "}
              {formatCount(s.cancelled_by_staff)} pelo balcão
            </span>
          ) : null}
        </Linha>
      </dl>
      {motivos.size > 0 ? (
        <div>
          <h3 className="text-body font-bold text-fg">Motivos dos cancelamentos</h3>
          <ul className="mt-1 space-y-1 text-body text-fg">
            {[...motivos].map(([motivo, n]) => (
              <li key={motivo} className="flex justify-between gap-4">
                <span>{motivo}</span>
                <span className="font-bold tabular-nums">{formatCount(n)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

const mediaDeFichasFormato = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function formatarMediaDeFichas(valor: number): string {
  const texto = mediaDeFichasFormato.format(valor);
  return `${texto} ${texto === "1" ? "ficha" : "fichas"}`;
}

function TicketMedio({ ticket: t }: { ticket: Relatorio["ticket"] }) {
  const tabs = t.tabs ?? 0;
  return (
    <div className="space-y-2" data-testid="ticket-medio">
      <dl>
        <Linha rotulo="Por pedido">
          {t.per_order_cents === null ? "—" : formatBRL(t.per_order_cents)}
        </Linha>
        <Linha rotulo="Por ficha (celular)">
          {t.per_tab_cents == null ? "—" : formatBRL(t.per_tab_cents)}
          {tabs > 0 ? (
            <span className="block text-desc font-normal text-muted">
              {formatCount(tabs)} {tabs === 1 ? "ficha" : "fichas"}
            </span>
          ) : null}
        </Linha>
        <Linha rotulo="Por comanda (mesa)">
          {t.per_session_cents === null ? "—" : formatBRL(t.per_session_cents)}
        </Linha>
        <Linha rotulo="Média de fichas por mesa">
          {t.avg_tabs_per_session != null ? formatarMediaDeFichas(t.avg_tabs_per_session) : "—"}
        </Linha>
        <Linha rotulo="Mesas com mais de 1 ficha">
          {t.shared_sessions != null && t.sessions > 0 ? (
            <>
              {formatCount(t.shared_sessions)} de {formatCount(t.sessions)}
              <span className="block text-desc font-normal text-muted">
                {formatPercent(Math.round((t.shared_sessions / t.sessions) * 100))}% das comandas
              </span>
            </>
          ) : (
            "—"
          )}
        </Linha>
      </dl>
      <p className="text-desc text-muted">
        Comanda é tudo o que a mesa pediu até o balcão fechar ({formatCount(t.sessions)}{" "}
        {t.sessions === 1 ? "comanda" : "comandas"}); ficha é cada celular separado na mesma mesa (
        {formatCount(tabs)} {tabs === 1 ? "ficha" : "fichas"} neste período).
      </p>
    </div>
  );
}

function ItensFaltando({
  faltas,
  foto,
}: {
  faltas: Relatorio["missing_reports"];
  foto: (caminho: string | null) => string | null;
}) {
  if (!faltas || faltas.total === 0) {
    return <p className="text-body text-muted">Nenhum aviso de item faltando neste período.</p>;
  }
  return (
    <div className="space-y-3" data-testid="itens-faltando">
      <dl>
        <Linha rotulo="Total de avisos">
          {formatCount(faltas.total)}
          <span className="block text-desc font-normal text-muted">
            {formatCount(faltas.missing_count)} não chegou · {formatCount(faltas.wrong_item_count)}{" "}
            veio errado
          </span>
        </Linha>
        <Linha rotulo="Resolvidos">
          {formatCount(faltas.resolved)} de {formatCount(faltas.total)}
          {faltas.resolved > 0 ? (
            <span className="block text-desc font-normal text-muted">
              em {formatarDuracao(faltas.avg_resolve_s)}, em média
            </span>
          ) : null}
        </Linha>
      </dl>
      {faltas.open > 0 ? (
        <p className="text-desc text-muted">
          {formatCount(faltas.open)}{" "}
          {faltas.open === 1 ? "aviso ainda aberto" : "avisos ainda abertos"}.
        </p>
      ) : null}
      {faltas.top_products.length > 0 ? (
        <div>
          <h3 className="text-body font-bold text-fg">Bebidas com mais avisos</h3>
          <ul className="mt-2 space-y-2" data-testid="lista-itens-faltando">
            {faltas.top_products.map((p) => (
              <li key={p.product_id} className="flex items-center gap-3">
                <FotoPequena url={foto(p.image_thumb_path)} nome={p.name} />
                <span className="min-w-0 flex-1 truncate text-body text-fg">{p.name}</span>
                <span className="shrink-0 text-desc font-bold text-muted tabular-nums">
                  {formatCount(p.reports)} {p.reports === 1 ? "aviso" : "avisos"} ·{" "}
                  {formatCount(p.missing_quantity)} un.
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Chamados({ chamados: c }: { chamados: Relatorio["calls"] }) {
  if (c.total === 0) return <p className="text-body text-muted">Ninguém chamou neste período.</p>;
  const tipo = (rotulo: string, d: Relatorio["calls"]["waiter"]) => (
    <Linha rotulo={rotulo}>
      {formatCount(d.count)}
      <span className="block text-desc font-normal text-muted">
        {d.resolved === 0
          ? "nenhum atendido"
          : `atendidos em ${formatarDuracao(d.avg_resolve_s)}, em média`}
      </span>
    </Linha>
  );
  return (
    <div className="space-y-2" data-testid="chamados">
      <dl>
        {tipo("Chamar atendente", c.waiter)}
        {tipo("Quero a conta", c.bill)}
      </dl>
      {c.open > 0 ? (
        <p className="text-desc text-muted">
          {formatCount(c.open)} {c.open === 1 ? "chamado ainda aberto" : "chamados ainda abertos"}.
        </p>
      ) : null}
    </div>
  );
}
