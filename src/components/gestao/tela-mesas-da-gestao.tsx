"use client";

import { useCallback, useId, useState, type FormEvent } from "react";
import {
  alterarLugaresAction,
  ativarMesaAction,
  criarMesaAction,
  gerarNovoQrAction,
  lerMesasDaGestaoAction,
} from "@/app/(painel)/(equipe)/gestao/actions";
import { Folha } from "@/components/balcao/folha";
import { useAcoes, usePainelDoBalcao } from "@/components/balcao/painel-contexto";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { MapIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import type { ResultadoAcao } from "@/lib/gestao/acoes";
import { LIMITES } from "@/lib/gestao/contratos";
import type { MesaDaTela } from "@/lib/gestao/servidor";
import { AcessoRevogado } from "./acesso-revogado";
import { FolhaDeConfirmacao } from "./folhas-da-gestao";

/**
 * G3, Mesas (/gestao/mesas, só dono), SEM o editor de planta (adiado): a lista das mesas com número,
 * lugares e situação, os botões de editar lugares, desativar ou ativar (o banco recusa se houver
 * pedido aberto, e a frase diz isso), "Gerar novo QR" (com a confirmação de que o QR impresso vai parar
 * de funcionar) e "+ Nova mesa" (o próximo número livre). Um quadro reservado marca o lugar do editor
 * da planta 2D. De cada mesa e de todas: o link para imprimir o QR (G4).
 */

export const TEXTO_PLANTA_DO_EDITOR = "Aqui terá o editor da planta 2D do salão";
export const CONFIRMACAO_NOVO_QR = "O QR code impresso desta mesa vai parar de funcionar.";

/** `imprimir`: a mesa cujo QR acabou de ser criado ou trocado (aparece o link para imprimir). */
type Estado = { tipo: "ok" | "erro"; texto: string; imprimir?: number };

export function TelaMesasDaGestao({ inicial }: { inicial: MesaDaTela[] }) {
  const { executar } = useAcoes();
  const { snapshot } = usePainelDoBalcao();
  const acessoRevogado = Boolean(
    snapshot?.permissions && !snapshot.permissions.can_manage_tables_qr,
  );
  const [mesas, setMesas] = useState(inicial);
  const [estado, setEstado] = useState<Estado | null>(null);
  const [ocupada, setOcupada] = useState<string | null>(null); // "nova" ou o id da mesa
  const [lugares, setLugares] = useState<MesaDaTela | null>(null);
  const [novoQr, setNovoQr] = useState<MesaDaTela | null>(null);

  const recarregar = useCallback(async () => {
    try {
      const r = await lerMesasDaGestaoAction();
      if (r.ok) setMesas(r.mesas);
      else setEstado({ tipo: "erro", texto: r.mensagem });
    } catch {
      setEstado({ tipo: "erro", texto: "Não conseguimos atualizar as mesas." });
    }
  }, []);

  /** Roda uma ação do dono, mostra a frase pronta (ao lado da lista) e relê as mesas. */
  async function rodar<D>(
    quem: string,
    acao: () => Promise<ResultadoAcao<D>>,
  ): Promise<ResultadoAcao<D>> {
    setOcupada(quem);
    setEstado(null);
    try {
      const r = await executar(acao, { semAviso: true });
      setEstado({ tipo: r.ok ? "ok" : "erro", texto: r.mensagem ?? "Feito." });
      if (r.ok || r.rebuscar) await recarregar();
      return r;
    } finally {
      setOcupada(null);
    }
  }

  const abertos = (id: string) =>
    snapshot?.tables.find((t) => t.id === id)?.session?.open_orders ?? 0;
  const ativas = mesas.filter((m) => m.ativa).length;

  if (acessoRevogado) {
    return (
      <AcessoRevogado
        testId="acesso-revogado-mesas"
        titulo="Acesso às mesas e QR codes encerrado"
        mensagem="O acesso às mesas e QR codes foi encerrado pelo dono. Se ainda precisar mexer aqui, peça ao dono para liberar novamente."
      />
    );
  }

  return (
    <main className="h-full overflow-y-auto" data-testid="tela-mesas-da-gestao">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-table text-fg">Mesas e QR codes</h1>
            <p className="text-body text-muted" data-testid="gestao-resumo">
              {mesas.length} {mesas.length === 1 ? "mesa" : "mesas"}, {ativas}{" "}
              {ativas === 1 ? "ativa" : "ativas"}.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              data-testid="nova-mesa"
              disabled={ocupada !== null}
              onClick={() =>
                void rodar("nova", () => criarMesaAction({})).then((r) => {
                  const criada = r.ok ? r.dados?.numero : undefined;
                  if (criada !== undefined) {
                    setEstado((e) => (e ? { ...e, imprimir: criada } : e));
                  }
                })
              }
            >
              + Nova mesa
            </Button>
            <a
              href="/gestao/mesas/qr"
              target="_blank"
              rel="noopener"
              data-testid="imprimir-todos-os-qr"
              className={buttonClasses({ variant: "secondary" })}
            >
              Imprimir QR de todas as mesas
            </a>
          </div>
        </div>

        <section
          aria-label="Planta do salão"
          data-testid="planta-editor-espaco"
          className="flex min-h-28 flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-line-strong p-4 text-center text-body text-muted"
        >
          <MapIcon width="3rem" height="3rem" />
          {TEXTO_PLANTA_DO_EDITOR}
        </section>

        <p
          role={estado?.tipo === "erro" ? "alert" : "status"}
          data-testid="estado-das-mesas"
          className={cn(
            "min-h-6 text-body",
            estado?.tipo === "erro" ? "font-bold text-danger" : "text-fg",
          )}
        >
          {estado?.texto}
          {estado?.tipo === "ok" && estado.imprimir !== undefined ? (
            <>
              {" "}
              <a
                href={`/gestao/mesas/qr?mesa=${estado.imprimir}`}
                target="_blank"
                rel="noopener"
                data-testid="imprimir-o-novo-qr"
                className="font-bold text-primary underline"
              >
                Imprimir o QR da Mesa {estado.imprimir}
              </a>
            </>
          ) : null}
        </p>

        {mesas.length === 0 ? (
          <p className="text-body text-muted" data-testid="sem-mesas-na-gestao">
            Ainda não há mesas. Toque em “+ Nova mesa”.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-card border-2 border-line bg-surface">
            <table
              className="w-full min-w-[44rem] border-collapse text-left"
              data-testid="lista-de-mesas"
            >
              <caption className="sr-only">Mesas do salão</caption>
              <thead>
                <tr className="border-b-2 border-line text-desc text-muted">
                  <th scope="col" className="px-4 py-3 font-bold">
                    Mesa
                  </th>
                  <th scope="col" className="px-4 py-3 font-bold">
                    Lugares
                  </th>
                  <th scope="col" className="px-4 py-3 font-bold">
                    Situação
                  </th>
                  <th scope="col" className="px-4 py-3 font-bold">
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-line">
                {mesas.map((m) => (
                  <LinhaDaMesa
                    key={m.id}
                    mesa={m}
                    pedidosAbertos={abertos(m.id)}
                    travada={ocupada !== null}
                    aoEditarLugares={() => setLugares(m)}
                    aoAlternar={() =>
                      void rodar(m.id, () => ativarMesaAction({ mesaId: m.id, ativa: !m.ativa }))
                    }
                    aoGerarQr={() => setNovoQr(m)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <FolhaDeLugares
        mesa={lugares}
        aoFechar={() => setLugares(null)}
        aoSalvar={async (mesa, valor) => {
          setLugares(null);
          await rodar(mesa.id, () => alterarLugaresAction({ mesaId: mesa.id, lugares: valor }));
        }}
      />

      <FolhaDeConfirmacao
        aberta={novoQr !== null}
        testId="confirmar-novo-qr"
        titulo={
          novoQr ? `Gerar um novo QR code para a Mesa ${novoQr.numero}?` : "Gerar novo QR code?"
        }
        texto={CONFIRMACAO_NOVO_QR}
        rotuloDeConfirmar="Gerar novo QR"
        perigo
        aoFechar={() => setNovoQr(null)}
        aoConfirmar={() => {
          const mesa = novoQr;
          setNovoQr(null);
          if (!mesa) return;
          void rodar(mesa.id, () => gerarNovoQrAction({ mesaId: mesa.id })).then((r) => {
            if (r.ok) setEstado((e) => (e ? { ...e, imprimir: mesa.numero } : e));
          });
        }}
      />
    </main>
  );
}

function LinhaDaMesa({
  mesa,
  pedidosAbertos,
  travada,
  aoEditarLugares,
  aoAlternar,
  aoGerarQr,
}: {
  mesa: MesaDaTela;
  pedidosAbertos: number;
  travada: boolean;
  aoEditarLugares(): void;
  aoAlternar(): void;
  aoGerarQr(): void;
}) {
  return (
    <tr data-testid="linha-da-mesa" data-mesa={mesa.numero} data-ativa={String(mesa.ativa)}>
      <th scope="row" className="px-4 py-3 text-item text-fg">
        Mesa {mesa.numero}
      </th>
      <td className="px-4 py-3 text-body text-fg tabular-nums" data-testid="lugares-da-mesa">
        {mesa.lugares} {mesa.lugares === 1 ? "lugar" : "lugares"}
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={mesa.ativa ? "delivered" : "neutral"} data-testid="situacao-da-mesa">
            {mesa.ativa ? "Ativa" : "Desativada"}
          </Badge>
          {pedidosAbertos > 0 ? (
            <span className="text-desc text-muted">
              {pedidosAbertos} {pedidosAbertos === 1 ? "pedido em aberto" : "pedidos em aberto"}
            </span>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            aria-label={`Editar lugares da Mesa ${mesa.numero}`}
            data-testid="editar-lugares"
            disabled={travada}
            onClick={aoEditarLugares}
          >
            Editar lugares
          </Button>
          <Button
            variant="secondary"
            aria-label={`${mesa.ativa ? "Desativar" : "Ativar"} a Mesa ${mesa.numero}`}
            data-testid="alternar-mesa"
            disabled={travada}
            onClick={aoAlternar}
          >
            {mesa.ativa ? "Desativar" : "Ativar"}
          </Button>
          <Button
            variant="secondary"
            aria-label={`Gerar novo QR da Mesa ${mesa.numero}`}
            data-testid="gerar-novo-qr"
            disabled={travada}
            onClick={aoGerarQr}
          >
            Gerar novo QR
          </Button>
          {mesa.ativa ? (
            <a
              href={`/gestao/mesas/qr?mesa=${mesa.numero}`}
              target="_blank"
              rel="noopener"
              aria-label={`Imprimir QR da Mesa ${mesa.numero}`}
              data-testid="imprimir-qr-da-mesa"
              className={buttonClasses({ variant: "secondary" })}
            >
              Imprimir QR
            </a>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

function FolhaDeLugares({
  mesa,
  aoFechar,
  aoSalvar,
}: {
  mesa: MesaDaTela | null;
  aoFechar(): void;
  aoSalvar(mesa: MesaDaTela, lugares: number): Promise<void>;
}) {
  return (
    <Folha
      aberta={mesa !== null}
      aoFechar={aoFechar}
      titulo={mesa ? `Lugares da Mesa ${mesa.numero}` : "Lugares da mesa"}
      testId="folha-de-lugares"
    >
      {mesa ? <FormularioDeLugares mesa={mesa} aoFechar={aoFechar} aoSalvar={aoSalvar} /> : null}
    </Folha>
  );
}

function FormularioDeLugares({
  mesa,
  aoFechar,
  aoSalvar,
}: {
  mesa: MesaDaTela;
  aoFechar(): void;
  aoSalvar(mesa: MesaDaTela, lugares: number): Promise<void>;
}) {
  const campoId = useId();
  const [valor, setValor] = useState(String(mesa.lugares));
  const [erro, setErro] = useState<string | null>(null);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 1 || n > LIMITES.lugaresMaximo) {
      setErro(`A mesa precisa ter de 1 a ${LIMITES.lugaresMaximo} lugares.`);
      return;
    }
    void aoSalvar(mesa, n);
  }

  return (
    <form onSubmit={enviar} className="space-y-4" noValidate>
      <div className="space-y-1">
        <label htmlFor={campoId} className="block text-body font-bold text-fg">
          Quantos lugares tem a Mesa {mesa.numero}?
        </label>
        <input
          id={campoId}
          type="number"
          inputMode="numeric"
          min={1}
          max={LIMITES.lugaresMaximo}
          data-testid="campo-lugares"
          value={valor}
          onChange={(e) => {
            setValor(e.target.value);
            setErro(null);
          }}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? `${campoId}-erro` : undefined}
          className="block min-h-btn w-32 rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg"
        />
        {erro ? (
          <p
            id={`${campoId}-erro`}
            role="alert"
            data-testid="erro-lugares"
            className="text-body font-bold text-danger"
          >
            {erro}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" data-testid="salvar-lugares">
          Salvar
        </Button>
        <Button variant="secondary" onClick={aoFechar}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
