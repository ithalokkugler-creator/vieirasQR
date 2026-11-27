"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { alterarDisponibilidadeDaBebidaAction } from "@/app/(painel)/(equipe)/gestao/actions";
import {
  criarPedidoDeTesteAction,
  pausarPedidosAction,
} from "@/app/(painel)/(equipe)/balcao/actions";
import { Button } from "@/components/ui/button";
import { Interruptor } from "@/components/ui/interruptor";
import { SearchIcon } from "@/components/ui/icons";
import { todasAsBebidas } from "@/lib/balcao/catalogo";
import { casaComBusca } from "@/lib/balcao/busca";
import { PAUSE_MINUTES } from "@/lib/balcao/contratos";
import { formatBRL } from "@/lib/format";
import { aoTeclarNaBusca, Folha } from "./folha";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";
import { useMinutosDeSilencio } from "./tique";

/**
 * As folhas que a barra do topo abre: Som, Pausar pedidos e Esgotados. O estado "qual está aberta"
 * fica aqui para outras telas (o resumo do turno) poderem abrir a mesma folha.
 */
export type NomeDaFolha = "som" | "pausa" | "esgotados" | "encerrar" | "assumir_balcao";

const FolhasContext = createContext<{
  abrir(nome: NomeDaFolha): void;
  fechar(): void;
} | null>(null);

export function useFolhas() {
  const valor = useContext(FolhasContext);
  if (!valor) throw new Error("useFolhas fora do FolhasProvider");
  return valor;
}

export function FolhasProvider({ children }: { children: ReactNode }) {
  const [aberta, setAberta] = useState<NomeDaFolha | null>(null);
  const fechar = useCallback(() => setAberta(null), []);
  const valor = useMemo(() => ({ abrir: setAberta, fechar }), [fechar]);

  return (
    <FolhasContext.Provider value={valor}>
      {children}
      <FolhaSom aberta={aberta === "som"} aoFechar={fechar} />
      <FolhaPausa aberta={aberta === "pausa"} aoFechar={fechar} />
      <FolhaEsgotados aberta={aberta === "esgotados"} aoFechar={fechar} />
      <FolhaEncerrar aberta={aberta === "encerrar"} aoFechar={fechar} />
      <FolhaAssumirBalcao aberta={aberta === "assumir_balcao"} aoFechar={fechar} />
    </FolhasContext.Provider>
  );
}

// ---------------------------------------------------------------------------------------
// Som
// ---------------------------------------------------------------------------------------
function FolhaSom({ aberta, aoFechar }: { aberta: boolean; aoFechar: () => void }) {
  const { som } = usePainelDoBalcao();
  const { executar, ocupado } = useAcoes();
  const minutos = useMinutosDeSilencio(som.silenciadoAteMs);

  return (
    <Folha aberta={aberta} aoFechar={aoFechar} titulo="Som do painel" testId="folha-som">
      <div className="space-y-5">
        <p className="text-body text-fg" data-testid="som-situacao">
          {som.silenciado
            ? `Em silêncio por mais ${minutos <= 1 ? "menos de 1 min" : `${minutos} min`}. O som volta sozinho.`
            : som.situacao === "ligado"
              ? "O som está ligado: pedido novo toca dois tons e chamado toca um."
              : "O som está desligado neste navegador."}
        </p>

        {som.silenciado ? (
          <Button
            size="lg"
            fullWidth
            data-testid="voltar-som"
            onClick={() => {
              som.voltarAoSom();
              aoFechar();
            }}
          >
            Voltar o som agora
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {([5, 15] as const).map((min) => (
              <Button
                key={min}
                size="lg"
                variant="secondary"
                data-testid={`silenciar-${min}`}
                onClick={() => {
                  som.silenciar(min);
                  aoFechar();
                }}
              >
                Silenciar {min} min
              </Button>
            ))}
          </div>
        )}

        <div className="space-y-2 border-t-2 border-line pt-4">
          <p className="text-desc text-muted">
            Para conferir o som, crie um pedido de teste: ele aparece como Mesa 0, toca o alerta e
            não entra nas estatísticas.
          </p>
          <Button
            variant="secondary"
            fullWidth
            disabled={ocupado}
            data-testid="pedido-de-teste-som"
            onClick={() => {
              aoFechar();
              void executar(() => criarPedidoDeTesteAction());
            }}
          >
            Pedido de teste
          </Button>
        </div>
      </div>
    </Folha>
  );
}

// ---------------------------------------------------------------------------------------
// Pausar pedidos
// ---------------------------------------------------------------------------------------
function FolhaPausa({ aberta, aoFechar }: { aberta: boolean; aoFechar: () => void }) {
  const { executar, ocupado } = useAcoes();

  return (
    <Folha
      aberta={aberta}
      aoFechar={aoFechar}
      titulo="Pausar pedidos pelo celular"
      testId="folha-pausa"
    >
      <div className="space-y-5">
        <p className="text-body text-fg">
          Durante a pausa os clientes veem o cardápio, mas não conseguem enviar pedidos. Os pedidos
          que já chegaram continuam na fila.
        </p>
        <div className="grid grid-cols-3 gap-3">
          {PAUSE_MINUTES.map((min) => (
            <Button
              key={min}
              size="lg"
              disabled={ocupado}
              data-testid={`pausar-${min}`}
              onClick={() => {
                aoFechar();
                void executar(() => pausarPedidosAction({ minutos: min }));
              }}
            >
              Pausar {min} min
            </Button>
          ))}
        </div>
      </div>
    </Folha>
  );
}

// ---------------------------------------------------------------------------------------
// Esgotados
// ---------------------------------------------------------------------------------------
function FolhaEsgotados({ aberta, aoFechar }: { aberta: boolean; aoFechar: () => void }) {
  const { categorias } = useInfoDoBalcao();
  const { snapshot } = usePainelDoBalcao();
  const { executar } = useAcoes();
  const [busca, setBusca] = useState("");
  const [trocando, setTrocando] = useState<ReadonlySet<string>>(new Set());
  const [mensagem, setMensagem] = useState<{ texto: string; ok: boolean } | null>(null);

  const esgotados = useMemo(
    () => new Set(snapshot?.sold_out.map((b) => b.id) ?? []),
    [snapshot?.sold_out],
  );

  // Bebidas do cardápio + qualquer esgotada que o cardápio em cache ainda não conheça.
  const linhas = useMemo(() => {
    const conhecidas = todasAsBebidas(categorias);
    const ids = new Set(conhecidas.map((b) => b.id));
    const extras = (snapshot?.sold_out ?? [])
      .filter((b) => !ids.has(b.id))
      .map((b) => ({ id: b.id, name: b.name, priceCents: null as number | null }));
    return [
      ...conhecidas.map((b) => ({
        id: b.id,
        name: b.name,
        priceCents: b.priceCents as number | null,
      })),
      ...extras,
    ];
  }, [categorias, snapshot?.sold_out]);

  const visiveis = linhas.filter((l) => casaComBusca(l.name, busca));

  async function alternar(id: string, esgotar: boolean) {
    setTrocando((atual) => new Set(atual).add(id));
    const r = await executar(
      // A mesma função oficial da gestão (G1): auditoria, cardápio do cliente atualizado e aviso aos outros painéis.
      () => alterarDisponibilidadeDaBebidaAction({ id, disponivel: !esgotar }),
      {
        semAviso: true,
      },
    );
    setMensagem({ texto: r.mensagem ?? "", ok: r.ok });
    setTrocando((atual) => {
      const proximo = new Set(atual);
      proximo.delete(id);
      return proximo;
    });
  }

  return (
    <Folha
      aberta={aberta}
      aoFechar={aoFechar}
      titulo={`Esgotados (${esgotados.size})`}
      posicao="direita"
      testId="folha-esgotados"
    >
      <div className="space-y-4">
        <label className="relative block">
          <span className="sr-only">Buscar bebida</span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            onKeyDown={aoTeclarNaBusca(busca, () => setBusca(""))}
            placeholder="Buscar bebida"
            autoComplete="off"
            data-testid="busca-esgotados"
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface pr-4 pl-11 text-body text-fg"
          />
        </label>

        <p
          role="status"
          data-testid="aviso-esgotados"
          className={
            mensagem && !mensagem.ok
              ? "min-h-6 text-body font-bold text-danger"
              : "min-h-6 text-body text-fg"
          }
        >
          {mensagem?.texto}
        </p>

        <ul className="divide-y-2 divide-line">
          {visiveis.map((linha) => {
            const esgotada = esgotados.has(linha.id);
            return (
              <li
                key={linha.id}
                data-testid="linha-bebida"
                className="flex items-center justify-between gap-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block text-item text-fg">{linha.name}</span>
                  {linha.priceCents !== null ? (
                    <span className="block text-desc text-muted tabular-nums">
                      {formatBRL(linha.priceCents)}
                    </span>
                  ) : null}
                </span>
                <Interruptor
                  aria-label={linha.name}
                  ligado={!esgotada}
                  disabled={trocando.has(linha.id)}
                  onChange={(disponivel) => void alternar(linha.id, !disponivel)}
                  rotuloLigado="Disponível"
                  rotuloDesligado="ESGOTADO"
                  desligadoEhAlerta
                />
              </li>
            );
          })}
        </ul>
        {visiveis.length === 0 ? (
          <p className="text-body text-muted">Nenhuma bebida com esse nome.</p>
        ) : null}
      </div>
    </Folha>
  );
}

// ---------------------------------------------------------------------------------------
// Encerrar turno
// ---------------------------------------------------------------------------------------
function FolhaEncerrar({ aberta, aoFechar }: { aberta: boolean; aoFechar: () => void }) {
  const { encerrarTurno } = useAcoes();
  return (
    <Folha
      aberta={aberta}
      aoFechar={aoFechar}
      titulo="Encerrar o turno?"
      testId="folha-encerrar"
      rodape={
        <div className="flex flex-wrap gap-3">
          <Button
            variant="danger"
            data-testid="confirmar-encerrar-turno"
            onClick={() => {
              aoFechar();
              encerrarTurno();
            }}
          >
            Encerrar turno
          </Button>
          <Button variant="secondary" onClick={aoFechar}>
            Voltar
          </Button>
        </div>
      }
    >
      <p className="text-body text-fg">
        Sem o painel aberto, o cardápio deixa de aceitar pedidos pelo celular em até 2 minutos. Para
        voltar, inicie o turno de novo.
      </p>
    </Folha>
  );
}

// ---------------------------------------------------------------------------------------
// Assumir balcão neste aparelho (dono)
// ---------------------------------------------------------------------------------------
function FolhaAssumirBalcao({ aberta, aoFechar }: { aberta: boolean; aoFechar: () => void }) {
  const painel = usePainelDoBalcao();
  const { avisar } = useAcoes();
  const [confirmando, setConfirmando] = useState(false);

  async function confirmar() {
    if (confirmando) return;
    setConfirmando(true);
    try {
      const { somLigado } = await painel.turno.iniciar();
      aoFechar();
      avisar(
        somLigado
          ? "Você está atendendo como balcão neste aparelho."
          : "Atendimento ativo neste aparelho, mas o navegador bloqueou o som.",
        somLigado ? "ok" : "erro",
      );
    } catch {
      aoFechar();
      avisar("Atendimento ativo neste aparelho, mas o navegador bloqueou o som.", "erro");
    } finally {
      setConfirmando(false);
    }
  }

  return (
    <Folha
      aberta={aberta}
      aoFechar={aoFechar}
      titulo="Atender como balcão neste aparelho"
      testId="folha-assumir-balcao"
      rodape={
        <div className="flex flex-wrap gap-3">
          <Button
            disabled={confirmando}
            data-testid="confirmar-assumir-balcao"
            onClick={() => void confirmar()}
          >
            Confirmar e ligar som
          </Button>
          <Button variant="secondary" disabled={confirmando} onClick={aoFechar}>
            Cancelar
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-body text-fg">
        <p>
          Ao confirmar, este aparelho passa a atuar como balcão: ativa o alerta sonoro de novos
          pedidos, mantém a tela acesa e faz o cardápio aceitar pedidos pelo celular enquanto este
          aparelho estiver ativo.
        </p>
        <p className="text-desc text-muted">
          Você pode parar de atender como balcão a qualquer momento pela faixa do topo ou pelo
          resumo do turno.
        </p>
      </div>
    </Folha>
  );
}
