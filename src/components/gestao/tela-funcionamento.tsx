"use client";

import { useId, useMemo, useState } from "react";
import { aceitarPedidosAction, salvarHorarioAction } from "@/app/(painel)/(equipe)/gestao/actions";
import { useAcoes, usePainelDoBalcao } from "@/components/balcao/painel-contexto";
import { Button } from "@/components/ui/button";
import { Interruptor } from "@/components/ui/interruptor";
import { cn } from "@/lib/cn";
import { DIAS_DA_SEMANA, type DiaDaSemana, type Horario } from "@/lib/gestao/contratos";
import {
  abrirDia,
  adicionarFaixa,
  copiarParaTodosOsDias,
  diaDaSemanaEm,
  EFEITO_DE_DESLIGAR,
  estadoEmFrase,
  fecharDia,
  horarioParaEdicao,
  MAX_FAIXAS_POR_DIA,
  mesmoHorario,
  mudarFaixa,
  removerFaixa,
  ROTULO_DO_DIA,
  validarHorario,
  type HorarioEmEdicao,
} from "@/lib/gestao/funcionamento";
import type { FuncionamentoDoRestaurante } from "@/lib/gestao/servidor";
import { FolhaDeConfirmacao } from "./folhas-da-gestao";

/**
 * G5, Funcionamento (/gestao/funcionamento, só dono): o interruptor geral "Aceitar pedidos pelo
 * celular" (com confirmação ao desligar) e o horário por dia da semana (até 3 faixas por dia, com os
 * atalhos "copiar para todos os dias" e "fechado neste dia"). No alto, em uma frase, o que o cliente
 * enxerga AGORA (o mesmo estado que o banco calcula para o cardápio e para o pedido; vem no retrato do
 * painel e se atualiza sozinho).
 */

type Estado =
  { tipo: "salvando" } | { tipo: "ok"; texto: string } | { tipo: "erro"; texto: string };

export function TelaFuncionamento({ inicial }: { inicial: FuncionamentoDoRestaurante }) {
  const { snapshot } = usePainelDoBalcao();

  const agora = useMemo(() => (snapshot ? new Date(snapshot.server_time) : null), [snapshot]);
  const estadoAgora = agora
    ? estadoEmFrase(snapshot?.restaurant.ordering, inicial.fuso, agora)
    : null;
  const hoje: DiaDaSemana | null = agora ? diaDaSemanaEm(agora, inicial.fuso) : null;

  return (
    <main className="h-full overflow-y-auto" data-testid="tela-funcionamento">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <h1 className="text-table text-fg">Funcionamento</h1>

        <p
          role="status"
          data-testid="estado-do-cardapio"
          data-aceitando={estadoAgora ? String(estadoAgora.aceitando) : undefined}
          className={cn(
            "rounded-control border-2 px-4 py-3 text-body font-bold",
            estadoAgora?.aceitando === false
              ? "border-transparent bg-warning text-on-warning"
              : "border-transparent bg-primary-soft text-on-primary-soft",
          )}
        >
          {estadoAgora?.frase ?? "Lendo o estado do cardápio..."}
        </p>

        <AceitarPedidos inicial={inicial.aceitaPedidos} />
        <HorarioPorDia inicial={inicial.horario} hoje={hoje} />
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------------------
// Aceitar pedidos pelo celular
// ---------------------------------------------------------------------------------------
function AceitarPedidos({ inicial }: { inicial: boolean }) {
  const { executar } = useAcoes();
  const [aceita, setAceita] = useState(inicial);
  const [confirmando, setConfirmando] = useState(false);
  const [estado, setEstado] = useState<Estado | null>(null);

  async function aplicar(aceitar: boolean) {
    setEstado({ tipo: "salvando" });
    const r = await executar(() => aceitarPedidosAction({ aceitar }), { semAviso: true });
    if (r.ok) {
      setAceita(aceitar);
      setEstado({ tipo: "ok", texto: r.mensagem ?? "Salvo." });
    } else {
      setEstado({ tipo: "erro", texto: r.mensagem });
    }
  }

  return (
    <section
      aria-labelledby="titulo-aceitar"
      className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
    >
      <h2 id="titulo-aceitar" className="text-category text-fg">
        Aceitar pedidos pelo celular
      </h2>
      <p className="text-body text-muted">
        Ligado, o cliente pede pelo celular enquanto houver atendente no balcão e o horário
        permitir. Desligado, o cardápio continua aparecendo, mas ninguém consegue pedir por ele.
      </p>

      <Interruptor
        aria-label="Aceitar pedidos pelo celular"
        data-testid="interruptor-aceitar-pedidos"
        ligado={aceita}
        disabled={estado?.tipo === "salvando"}
        onChange={(ligar) => {
          if (ligar) void aplicar(true);
          else setConfirmando(true);
        }}
        rotuloLigado="Ligado"
        rotuloDesligado="Desligado"
      />

      <p
        role={estado?.tipo === "erro" ? "alert" : "status"}
        data-testid="estado-aceitar-pedidos"
        className={cn(
          "min-h-6 text-body",
          estado?.tipo === "erro" ? "font-bold text-danger" : "text-fg",
        )}
      >
        {estado?.tipo === "salvando" ? "Salvando..." : estado?.texto}
      </p>

      <FolhaDeConfirmacao
        aberta={confirmando}
        testId="confirmar-desligar-pedidos"
        titulo="Parar de aceitar pedidos pelo celular?"
        texto={EFEITO_DE_DESLIGAR}
        rotuloDeConfirmar="Parar de aceitar"
        rotuloDeVoltar="Voltar"
        perigo
        aoFechar={() => setConfirmando(false)}
        aoConfirmar={() => {
          setConfirmando(false);
          void aplicar(false);
        }}
      />
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Horário por dia da semana
// ---------------------------------------------------------------------------------------
function HorarioPorDia({ inicial, hoje }: { inicial: Horario | null; hoje: DiaDaSemana | null }) {
  const { executar } = useAcoes();
  const [salvo, setSalvo] = useState<Horario | null>(inicial);
  const [edicao, setEdicao] = useState<HorarioEmEdicao>(() => horarioParaEdicao(inicial));
  const [tentou, setTentou] = useState(false);
  const [estado, setEstado] = useState<Estado | null>(null);
  const grupoId = useId();

  const validacao = useMemo(() => validarHorario(edicao), [edicao]);
  const alterado = !validacao.ok || !mesmoHorario(validacao.horario, salvo);
  const erros = tentou && !validacao.ok ? validacao : null;
  const salvando = estado?.tipo === "salvando";

  function mudar(proximo: HorarioEmEdicao) {
    setEdicao(proximo);
    setEstado(null);
  }

  async function salvar() {
    setTentou(true);
    if (!validacao.ok) {
      setEstado({ tipo: "erro", texto: "Confira os horários marcados em vermelho." });
      return;
    }
    setEstado({ tipo: "salvando" });
    const r = await executar(() => salvarHorarioAction({ horario: validacao.horario }), {
      semAviso: true,
    });
    if (r.ok) {
      setSalvo(validacao.horario);
      setEstado({ tipo: "ok", texto: r.mensagem ?? "Horário salvo." });
    } else {
      setEstado({ tipo: "erro", texto: r.mensagem });
    }
  }

  function descartar() {
    setEdicao(horarioParaEdicao(salvo));
    setTentou(false);
    setEstado(null);
  }

  return (
    <section
      aria-labelledby="titulo-horario"
      className="space-y-4 rounded-card border-2 border-line bg-surface p-4"
    >
      <h2 id="titulo-horario" className="text-category text-fg">
        Horário em que o cardápio aceita pedidos
      </h2>

      <fieldset className="space-y-2" aria-labelledby={`${grupoId}-legenda`}>
        <legend id={`${grupoId}-legenda`} className="sr-only">
          Quando o cardápio aceita pedidos
        </legend>
        {(
          [
            ["livre", "O dia todo (enquanto houver atendente no balcão)"],
            ["horarios", "Só nos horários abaixo"],
          ] as const
        ).map(([modo, rotulo]) => (
          <label
            key={modo}
            className="flex min-h-btn cursor-pointer items-center gap-3 text-body font-bold text-fg"
          >
            <input
              type="radio"
              name={`${grupoId}-modo`}
              data-testid={`horario-${modo}`}
              checked={edicao.modo === modo}
              onChange={() => mudar({ ...edicao, modo })}
              className="size-6 accent-[var(--primary)]"
            />
            {rotulo}
          </label>
        ))}
      </fieldset>

      {edicao.modo === "horarios" ? (
        <ul className="divide-y-2 divide-line" data-testid="dias-da-semana">
          {DIAS_DA_SEMANA.map((dia) => (
            <LinhaDoDia
              key={dia}
              dia={dia}
              faixas={edicao.dias[dia]}
              ehHoje={hoje === dia}
              erro={erros?.dias[dia] ?? null}
              aoMudar={(dias) => mudar({ ...edicao, dias })}
              dias={edicao.dias}
            />
          ))}
        </ul>
      ) : null}

      {erros?.geral ? (
        <p
          role="alert"
          data-testid="erro-geral-horario"
          className="text-body font-bold text-danger"
        >
          {erros.geral}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          data-testid="salvar-horario"
          disabled={!alterado || salvando}
          onClick={() => void salvar()}
        >
          {salvando ? "Salvando..." : "Salvar horário"}
        </Button>
        <Button
          variant="secondary"
          data-testid="descartar-horario"
          disabled={!alterado || salvando}
          onClick={descartar}
        >
          Descartar mudanças
        </Button>
        <p
          role={estado?.tipo === "erro" ? "alert" : "status"}
          data-testid="estado-do-horario"
          className={cn(
            "min-h-6 text-body",
            estado?.tipo === "erro" ? "font-bold text-danger" : "text-fg",
          )}
        >
          {estado?.tipo === "salvando"
            ? null
            : (estado?.texto ?? (alterado ? "Ainda não salvo." : null))}
        </p>
      </div>
    </section>
  );
}

function LinhaDoDia({
  dia,
  dias,
  faixas,
  ehHoje,
  erro,
  aoMudar,
}: {
  dia: DiaDaSemana;
  dias: HorarioEmEdicao["dias"];
  faixas: HorarioEmEdicao["dias"][DiaDaSemana];
  ehHoje: boolean;
  erro: string | null;
  aoMudar(dias: HorarioEmEdicao["dias"]): void;
}) {
  const rotulo = ROTULO_DO_DIA[dia];
  const fechado = faixas.length === 0;

  return (
    <li data-testid={`dia-${dia}`} className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="w-40 text-item text-fg">
          {rotulo}
          {ehHoje ? <span className="ml-2 text-desc font-normal text-muted">hoje</span> : null}
        </p>

        {fechado ? (
          <p
            className="min-h-btn flex-1 content-center text-body text-muted"
            data-testid={`fechado-${dia}`}
          >
            Fechado neste dia
          </p>
        ) : (
          <ul className="flex flex-1 flex-col gap-2">
            {faixas.map((faixa, indice) => (
              <li key={indice} className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-body text-fg">
                  <span>Abre às</span>
                  <input
                    type="time"
                    data-testid={`abre-${dia}-${indice}`}
                    aria-label={`${rotulo}, horário ${indice + 1}: abre às`}
                    value={faixa.open}
                    onChange={(e) => aoMudar(mudarFaixa(dias, dia, indice, "open", e.target.value))}
                    className="min-h-btn rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg"
                  />
                </label>
                <label className="flex items-center gap-2 text-body text-fg">
                  <span>fecha às</span>
                  <input
                    type="time"
                    data-testid={`fecha-${dia}-${indice}`}
                    aria-label={`${rotulo}, horário ${indice + 1}: fecha às`}
                    value={faixa.close}
                    onChange={(e) =>
                      aoMudar(mudarFaixa(dias, dia, indice, "close", e.target.value))
                    }
                    className="min-h-btn rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg"
                  />
                </label>
                {faixas.length > 1 ? (
                  <Button
                    variant="secondary"
                    aria-label={`Tirar o horário ${indice + 1} de ${rotulo}`}
                    data-testid={`tirar-${dia}-${indice}`}
                    onClick={() => aoMudar(removerFaixa(dias, dia, indice))}
                  >
                    Tirar
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {fechado ? (
          <Button
            variant="secondary"
            aria-label={`Abrir neste dia: ${rotulo}`}
            data-testid={`abrir-${dia}`}
            onClick={() => aoMudar(abrirDia(dias, dia))}
          >
            Abrir neste dia
          </Button>
        ) : (
          <>
            {faixas.length < MAX_FAIXAS_POR_DIA ? (
              <Button
                variant="secondary"
                aria-label={`Adicionar outro horário em ${rotulo}`}
                data-testid={`mais-${dia}`}
                onClick={() => aoMudar(adicionarFaixa(dias, dia))}
              >
                + Outro horário
              </Button>
            ) : null}
            <Button
              variant="secondary"
              aria-label={`Fechado neste dia: ${rotulo}`}
              data-testid={`fechar-${dia}`}
              onClick={() => aoMudar(fecharDia(dias, dia))}
            >
              Fechado neste dia
            </Button>
            <Button
              variant="secondary"
              aria-label={`Copiar para todos os dias o horário de ${rotulo}`}
              data-testid={`copiar-${dia}`}
              onClick={() => aoMudar(copiarParaTodosOsDias(dias, dia))}
            >
              Copiar para todos os dias
            </Button>
          </>
        )}
      </div>

      {erro ? (
        <p role="alert" data-testid={`erro-${dia}`} className="text-body font-bold text-danger">
          {erro}
        </p>
      ) : null}
    </li>
  );
}
