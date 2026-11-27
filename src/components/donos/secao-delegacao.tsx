"use client";

import { useState } from "react";
import { definirDelegacaoAction, lerDelegacoesAction } from "@/app/(painel)/dono/equipe/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { DelegationArea } from "@/lib/donos/contratos";
import { MENSAGENS_DONOS } from "@/lib/donos/mensagens";
import type { EstadoDelegacao } from "@/lib/donos/servidor";

type Aviso = { tom: "ok" | "erro"; texto: string };

type AreaConfig = {
  area: DelegationArea;
  chave: "menu" | "tablesQr";
  titulo: string;
  descricao: string;
};

const AREAS: ReadonlyArray<AreaConfig> = [
  {
    area: "menu",
    chave: "menu",
    titulo: "Edição do cardápio",
    descricao:
      "Criar, editar, ordenar e arquivar bebidas e categorias, preços, fotos e aviso do topo.",
  },
  {
    area: "tables_qr",
    chave: "tablesQr",
    titulo: "Mesas e QR codes",
    descricao:
      "Criar mesas, mudar lugares, ativar ou desativar mesas, gerar novo QR e imprimir QR codes.",
  },
];

function formatarHoraNoFuso(ate: string, timeZone: string): string | null {
  const ms = Date.parse(ate);
  if (!Number.isFinite(ms)) return null;
  const opcoes: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  try {
    return new Intl.DateTimeFormat("pt-BR", { ...opcoes, timeZone }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat("pt-BR", opcoes).format(new Date(ms));
  }
}

/**
 * Seção de permissões temporárias do balcão (/dono/equipe#permissoes-balcao).
 * Permite ao dono liberar ou revogar na hora o acesso da equipe ao cardápio e às mesas/QR.
 */
export function SecaoDelegacao({ inicial }: { inicial: EstadoDelegacao }) {
  const [estado, setEstado] = useState(inicial);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function alterar(area: DelegationArea, liberado: boolean, duracaoMinutos: 60 | 240 | null) {
    setOcupado(true);
    setAviso(null);
    try {
      const r = await definirDelegacaoAction({ area, liberado, duracaoMinutos });
      if (r.ok) {
        if (r.dados) {
          const chave = r.dados.area === "menu" ? "menu" : "tablesQr";
          setEstado((anterior) => ({
            ...anterior,
            [chave]: { liberado: r.dados.liberado, ate: r.dados.ate },
          }));
        }
        if (r.mensagem) setAviso({ tom: "ok", texto: r.mensagem });
        const atualizado = await lerDelegacoesAction();
        if (atualizado.ok) setEstado(atualizado.delegacoes);
      } else {
        setAviso({ tom: "erro", texto: r.mensagem });
        if (r.rebuscar) {
          const atualizado = await lerDelegacoesAction();
          if (atualizado.ok) setEstado(atualizado.delegacoes);
        }
      }
    } catch {
      setAviso({ tom: "erro", texto: MENSAGENS_DONOS.falhaInterna });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section
      id="permissoes-balcao"
      aria-labelledby="titulo-permissoes-balcao"
      data-testid="secao-delegacao"
      className="scroll-mt-4 space-y-3"
    >
      <div className="space-y-1">
        <h2 id="titulo-permissoes-balcao" className="text-category text-fg">
          Permissões temporárias do balcão
        </h2>
        <p className="text-body text-muted">
          Por padrão, funcionários usam apenas o balcão. Quando você libera uma área abaixo, a
          alteração vale na hora para os funcionários logados. O botão <strong>Esgotados</strong> no
          balcão já é sempre liberado.
        </p>
      </div>

      <p
        role={aviso?.tom === "erro" ? "alert" : "status"}
        data-testid="aviso-delegacao"
        className={cn(
          "min-h-6 text-body",
          aviso?.tom === "erro" ? "font-bold text-danger" : "text-fg",
        )}
      >
        {aviso?.texto}
      </p>

      <div className="space-y-3">
        {AREAS.map((item) => {
          const atual = estado[item.chave];
          const hora =
            atual.liberado && atual.ate ? formatarHoraNoFuso(atual.ate, estado.timezone) : null;

          return (
            <article
              key={item.area}
              data-testid={`cartao-delegacao-${item.area}`}
              className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <h3 className="text-item text-fg">{item.titulo}</h3>
                  <p className="text-body text-muted">{item.descricao}</p>
                </div>
                <Badge
                  tone={atual.liberado ? "delivered" : "neutral"}
                  data-testid={`status-delegacao-${item.area}`}
                >
                  {atual.liberado ? "Liberado" : "Bloqueado (padrão)"}
                </Badge>
              </div>

              {atual.liberado ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p
                    className="text-body font-bold text-fg"
                    data-testid={`prazo-delegacao-${item.area}`}
                  >
                    {hora ? `Liberado até ${hora}` : "Liberado até você desligar"}
                  </p>
                  <Button
                    variant="danger"
                    disabled={ocupado}
                    data-testid={`bloquear-delegacao-${item.area}`}
                    onClick={() => void alterar(item.area, false, null)}
                  >
                    Bloquear agora
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={ocupado}
                    data-testid={`liberar-1h-${item.area}`}
                    onClick={() => void alterar(item.area, true, 60)}
                  >
                    Liberar 1 h
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={ocupado}
                    data-testid={`liberar-4h-${item.area}`}
                    onClick={() => void alterar(item.area, true, 240)}
                  >
                    Liberar 4 h
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={ocupado}
                    data-testid={`liberar-continuo-${item.area}`}
                    onClick={() => void alterar(item.area, true, null)}
                  >
                    Liberar até eu desligar
                  </Button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
