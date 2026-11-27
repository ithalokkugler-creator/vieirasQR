import { cn } from "@/lib/cn";
import {
  DIAS_DA_SEMANA_CURTOS,
  diaCurto,
  diaDaSemanaDe,
  horaCurta,
  nivelDoCalor,
  ORDEM_DOS_DIAS,
} from "@/lib/estatisticas/formato";
import { formatBRL, formatCount } from "@/lib/format";

/**
 * Gráficos feitos à mão (sem biblioteca): barras em CSS e mapa de calor em grade. Cores só dos tokens do
 * design system (`primary`, `surface-2`...), então valem no claro e no escuro. Cada gráfico é anunciado
 * por `role="img"` + `aria-label` e tem uma tabela com os mesmos números (aberta com "Ver como
 * tabela"), para quem usa leitor de tela ou quer o número exato.
 */

export type DiaDoGrafico = {
  dia: string;
  bebidas: number;
  vendasCentavos: number;
  pedidos: number;
};

export function BebidasPorDia({ dias }: { dias: DiaDoGrafico[] }) {
  const maximo = Math.max(0, ...dias.map((d) => d.bebidas));
  const comNumero = dias.length <= 10; // poucas barras: o número vai em cima de cada uma
  const passo = dias.length <= 10 ? 1 : dias.length <= 16 ? 2 : dias.length <= 31 ? 5 : 30;
  const melhor = dias.reduce<DiaDoGrafico | null>(
    (m, d) => (d.bebidas > (m?.bebidas ?? 0) ? d : m),
    null,
  );
  const resumo = `Bebidas por dia, de ${diaCurto(dias[0].dia)} a ${diaCurto(dias[dias.length - 1].dia)}: ${dias
    .map((d) => `${diaCurto(d.dia)} ${d.bebidas}`)
    .join(", ")}.`;

  return (
    <div className="space-y-3">
      <div
        role="img"
        aria-label={resumo}
        data-testid="grafico-por-dia"
        className="flex h-48 items-end gap-1 border-b-2 border-line-strong"
      >
        {dias.map((d, i) => {
          const altura =
            maximo > 0 ? Math.max(d.bebidas > 0 ? 3 : 0, (d.bebidas / maximo) * 100) : 0;
          const mostraRotulo = i % passo === 0;
          return (
            <div
              key={d.dia}
              className="relative flex h-full min-w-0 flex-1 flex-col justify-end"
              title={`${diaCurto(d.dia)}: ${d.bebidas} bebidas`}
            >
              {comNumero && d.bebidas > 0 ? (
                <span className="mb-1 text-center text-desc font-bold text-fg tabular-nums">
                  {d.bebidas}
                </span>
              ) : null}
              <div
                className={cn("w-full rounded-t-sm", d.bebidas > 0 ? "bg-primary" : "bg-line")}
                style={{ height: d.bebidas > 0 ? `${altura}%` : "2px" }}
              />
              {mostraRotulo ? (
                <span className="absolute top-full left-1/2 mt-1 -translate-x-1/2 text-desc whitespace-nowrap text-muted tabular-nums">
                  {diaCurto(d.dia)}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="h-6" aria-hidden="true" />
      {melhor ? (
        <p className="text-desc text-muted">
          Dia mais movimentado:{" "}
          <strong className="text-fg">
            {DIAS_DA_SEMANA_CURTOS[diaDaSemanaDe(melhor.dia)]} {diaCurto(melhor.dia)}
          </strong>{" "}
          ({formatCount(melhor.bebidas)} bebidas).
        </p>
      ) : null}
      <details className="text-desc">
        <summary className="inline-flex min-h-btn cursor-pointer items-center font-bold text-fg">
          Ver como tabela
        </summary>
        <div className="overflow-x-auto">
          <table className="w-full text-left" data-testid="tabela-por-dia">
            <caption className="sr-only">Bebidas, vendas e pedidos por dia de operação</caption>
            <thead>
              <tr className="border-b-2 border-line text-muted">
                <th scope="col" className="py-1 pr-3 font-bold">
                  Dia
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-bold">
                  Bebidas
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-bold">
                  Pedidos
                </th>
                <th scope="col" className="py-1 text-right font-bold">
                  Vendas registradas
                </th>
              </tr>
            </thead>
            <tbody>
              {dias.map((d) => (
                <tr key={d.dia} className="border-b border-line">
                  <th scope="row" className="py-1 pr-3 font-normal text-fg">
                    {DIAS_DA_SEMANA_CURTOS[diaDaSemanaDe(d.dia)]} {diaCurto(d.dia)}
                  </th>
                  <td className="py-1 pr-3 text-right tabular-nums">{formatCount(d.bebidas)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{formatCount(d.pedidos)}</td>
                  <td className="py-1 text-right tabular-nums">{formatBRL(d.vendasCentavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export type CelulaDeCalor = { dow: number; hora: number; bebidas: number };

/** Cor de cada nível do mapa de calor. Os pares texto/fundo passam de 4,5:1 nos dois temas (veja o teste). */
export const CLASSES_DO_CALOR = [
  "bg-surface-2 text-muted",
  "bg-primary-soft text-on-primary-soft",
  "bg-[color-mix(in_srgb,var(--primary)_40%,var(--primary-soft))] text-fg",
  "bg-primary text-on-primary",
] as const;

export function MapaDeCalor({
  celulas,
  horaDaVirada,
}: {
  celulas: CelulaDeCalor[];
  /** Hora em que o dia de operação vira (5): as colunas começam por ela, e a 1h fica depois das 23h. */
  horaDaVirada: number;
}) {
  const posicao = (hora: number) => (hora - horaDaVirada + 24) % 24;
  const posicoes = celulas.map((c) => posicao(c.hora));
  const primeira = Math.min(...posicoes);
  const ultima = Math.max(...posicoes);
  const horas = Array.from(
    { length: ultima - primeira + 1 },
    (_, i) => (horaDaVirada + primeira + i) % 24,
  );
  const diasComVenda = ORDEM_DOS_DIAS.filter((dow) => celulas.some((c) => c.dow === dow));
  const maximo = Math.max(...celulas.map((c) => c.bebidas));
  const valor = (dow: number, hora: number) =>
    celulas.find((c) => c.dow === dow && c.hora === hora)?.bebidas ?? 0;
  const maior = celulas.reduce((m, c) => (c.bebidas > m.bebidas ? c : m), celulas[0]);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table
          data-testid="mapa-de-calor"
          className="w-full min-w-max border-separate border-spacing-1 text-center"
        >
          <caption className="sr-only">
            Bebidas por dia da semana e hora. O dia da semana é o do dia de operação: depois da
            meia-noite vale o dia anterior.
          </caption>
          <thead>
            <tr>
              <td />
              {horas.map((h) => (
                <th key={h} scope="col" className="text-desc font-bold text-muted tabular-nums">
                  {horaCurta(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {diasComVenda.map((dow) => (
              <tr key={dow}>
                <th scope="row" className="pr-2 text-left text-desc font-bold text-fg">
                  {DIAS_DA_SEMANA_CURTOS[dow]}
                </th>
                {horas.map((h) => {
                  const v = valor(dow, h);
                  return (
                    <td
                      key={h}
                      title={`${DIAS_DA_SEMANA_CURTOS[dow]}, ${horaCurta(h)}: ${v} bebidas`}
                      className={cn(
                        "h-9 min-w-7 rounded-sm text-desc font-bold tabular-nums",
                        CLASSES_DO_CALOR[nivelDoCalor(v, maximo)],
                      )}
                    >
                      {v > 0 ? v : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-desc text-muted">
        Quanto mais escuro, mais bebidas. Pico:{" "}
        <strong className="text-fg">
          {DIAS_DA_SEMANA_CURTOS[maior.dow]}, {horaCurta(maior.hora)}
        </strong>{" "}
        ({formatCount(maior.bebidas)} bebidas). O dia da semana é o do dia de operação: o que sai
        depois da meia-noite conta no dia anterior.
      </p>
    </div>
  );
}
