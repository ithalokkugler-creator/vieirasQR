import Link from "next/link";
import { cn } from "@/lib/cn";
import {
  enderecoDoPeriodo,
  periodoDoAtalho,
  ROTULO_DO_ATALHO,
  type Atalho,
  type DataISO,
  type Periodo,
} from "@/lib/estatisticas/periodo";

const CAMINHO = "/dono";

const botao = (ativo: boolean) =>
  cn(
    "inline-flex min-h-btn items-center justify-center rounded-control border-2 px-4 text-body font-bold select-none",
    ativo
      ? "border-transparent bg-primary text-on-primary"
      : "border-line-strong bg-surface text-fg hover:bg-surface-2",
  );

/**
 * O seletor de período: Hoje, 7 dias, 30 dias e "Escolher datas". Tudo é link ou formulário simples
 * (GET), sem JavaScript: o período vai no endereço (`?de=...&ate=...`), então dá para recarregar a página
 * e mandar o link para outra pessoa. Quem escolhe datas vê dois campos de data e o botão "Ver".
 */
export function SeletorDePeriodo({
  atalho,
  periodo,
  hoje,
}: {
  atalho: Atalho;
  periodo: Periodo;
  hoje: DataISO;
}) {
  return (
    <nav aria-label="Período das estatísticas" data-testid="seletor-de-periodo">
      <ul className="flex flex-wrap items-start gap-2">
        {(["hoje", "7-dias", "30-dias"] as const).map((a) => (
          <li key={a}>
            <Link
              href={enderecoDoPeriodo(CAMINHO, periodoDoAtalho(a, hoje))}
              aria-current={atalho === a ? "true" : undefined}
              data-testid={`periodo-${a}`}
              className={botao(atalho === a)}
            >
              {ROTULO_DO_ATALHO[a]}
            </Link>
          </li>
        ))}
        <li>
          <details open={atalho === "datas"} className="group">
            <summary
              data-testid="periodo-datas"
              className={cn(botao(atalho === "datas"), "cursor-pointer list-none")}
            >
              {ROTULO_DO_ATALHO.datas}
            </summary>
            <form
              method="get"
              action={CAMINHO}
              className="mt-2 flex flex-wrap items-end gap-3 rounded-card border-2 border-line bg-surface p-3"
            >
              <label className="flex flex-col gap-1 text-desc font-bold text-fg">
                De
                <input
                  type="date"
                  name="de"
                  required
                  max={hoje}
                  defaultValue={periodo.de}
                  className="min-h-btn rounded-control border-2 border-line-strong bg-surface px-3 text-body font-normal text-fg"
                />
              </label>
              <label className="flex flex-col gap-1 text-desc font-bold text-fg">
                Até
                <input
                  type="date"
                  name="ate"
                  required
                  max={hoje}
                  defaultValue={periodo.ate}
                  className="min-h-btn rounded-control border-2 border-line-strong bg-surface px-3 text-body font-normal text-fg"
                />
              </label>
              <button
                type="submit"
                className="min-h-btn rounded-control border-2 border-transparent bg-primary px-5 text-body font-bold text-on-primary hover:brightness-95"
              >
                Ver
              </button>
            </form>
          </details>
        </li>
      </ul>
    </nav>
  );
}
