"use client";

import Link from "next/link";
import { useId, useMemo, useState, type FormEvent } from "react";
import { salvarConfiguracoesAction } from "@/app/(painel)/dono/configuracoes/actions";
import { Button, buttonClasses } from "@/components/ui/button";
import { Interruptor } from "@/components/ui/interruptor";
import { TextField } from "@/components/ui/text-field";
import { cn } from "@/lib/cn";
import {
  configuracoesParaEdicao,
  fraseDaVirada,
  mesmaConfiguracao,
  opcoesDeVirada,
  validarConfiguracoes,
  type ConfiguracoesDoBar,
  type ConfiguracoesEmEdicao,
} from "@/lib/donos/formularios";
import { LIMITES_DONOS } from "@/lib/donos/contratos";

/**
 * D3, Configurações (/dono/configuracoes, só dono): nome do bar, virada do dia de operação, tempos de
 * atenção e de atraso (em minutos na tela, em segundos no banco) e o modo simples. Salvou, o banco avisa os
 * balcões abertos, que se atualizam sozinhos (nada para recarregar). O horário de funcionamento e o
 * "Aceitar pedidos" moram em Funcionamento, e o aviso do topo, no Cardápio: aqui só há links.
 *
 * Logo e cor de destaque ficam para depois (mexem no visual inteiro e pedem teste de contraste nos dois temas).
 */

type Estado =
  { tipo: "salvando" } | { tipo: "ok"; texto: string } | { tipo: "erro"; texto: string };

export function TelaConfiguracoes({ inicial }: { inicial: ConfiguracoesDoBar }) {
  const [salvo, setSalvo] = useState(inicial);
  const [edicao, setEdicao] = useState<ConfiguracoesEmEdicao>(() =>
    configuracoesParaEdicao(inicial),
  );
  const [tentou, setTentou] = useState(false);
  const [estado, setEstado] = useState<Estado | null>(null);
  const idDaVirada = useId();

  const validacao = useMemo(() => validarConfiguracoes(edicao), [edicao]);
  const alterado = !validacao.ok || !mesmaConfiguracao(salvo, validacao.valores);
  const erros = tentou && !validacao.ok ? validacao.erros : {};
  const salvando = estado?.tipo === "salvando";

  function mudar(parte: Partial<ConfiguracoesEmEdicao>) {
    setEdicao((e) => ({ ...e, ...parte }));
    setEstado(null);
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    setTentou(true);
    if (!validacao.ok) {
      setEstado({ tipo: "erro", texto: "Confira os campos marcados em vermelho." });
      return;
    }
    const v = validacao.valores;
    setEstado({ tipo: "salvando" });
    try {
      const r = await salvarConfiguracoesAction({
        nome: v.nome,
        virada: v.virada,
        atencaoMinutos: v.atencaoSegundos / 60,
        atrasoMinutos: v.atrasoSegundos / 60,
        modoSimples: v.modoSimples,
      });
      if (r.ok) {
        const novo: ConfiguracoesDoBar = r.dados;
        setSalvo(novo);
        setEdicao(configuracoesParaEdicao(novo));
        setTentou(false);
        setEstado({ tipo: "ok", texto: r.mensagem ?? "Salvo." });
      } else {
        setEstado({ tipo: "erro", texto: r.mensagem });
      }
    } catch {
      setEstado({
        tipo: "erro",
        texto: "Não conseguimos salvar agora. Confira a conexão e tente de novo.",
      });
    }
  }

  function descartar() {
    setEdicao(configuracoesParaEdicao(salvo));
    setTentou(false);
    setEstado(null);
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-6" data-testid="tela-configuracoes">
      <h1 className="text-table text-fg">Configurações</h1>

      <form
        noValidate
        onSubmit={(e) => void salvar(e)}
        className="space-y-5"
        data-testid="formulario-configuracoes"
      >
        <section
          aria-labelledby="titulo-bar"
          className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
        >
          <h2 id="titulo-bar" className="text-category text-fg">
            Nome do bar
          </h2>
          <TextField
            label="Nome"
            name="nome-do-bar"
            value={edicao.nome}
            maxLength={LIMITES_DONOS.nomeDoBar + 20}
            error={erros.nome}
            autoComplete="off"
            onChange={(e) => mudar({ nome: e.target.value })}
          />
          <p className="text-desc text-muted">
            Aparece no topo do painel e no cardápio que o cliente vê.
          </p>
        </section>

        <section
          aria-labelledby="titulo-virada"
          className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
        >
          <h2 id="titulo-virada" className="text-category text-fg">
            Virada do dia
          </h2>
          <p className="text-body text-muted">
            A hora em que um novo dia de trabalho começa. As estatísticas e a numeração dos pedidos
            seguem este dia, não a meia-noite.
          </p>
          <div className="space-y-1.5">
            <label htmlFor={idDaVirada} className="block text-body font-bold text-fg">
              O dia vira às
            </label>
            <select
              id={idDaVirada}
              data-testid="campo-virada"
              value={edicao.virada}
              aria-invalid={erros.virada ? true : undefined}
              onChange={(e) => mudar({ virada: e.target.value })}
              className={cn(
                "block min-h-btn w-full max-w-48 rounded-control border-2 bg-surface px-4 text-body text-fg",
                erros.virada ? "border-danger" : "border-line-strong",
              )}
            >
              {opcoesDeVirada(salvo.virada).map((hora) => (
                <option key={hora} value={hora}>
                  {hora}
                </option>
              ))}
            </select>
            {erros.virada ? (
              <p className="text-desc font-bold text-danger">{erros.virada}</p>
            ) : null}
          </div>
          <p className="text-desc text-muted" data-testid="frase-da-virada">
            {fraseDaVirada(edicao.virada)}
          </p>
        </section>

        <section
          aria-labelledby="titulo-tempos"
          className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
        >
          <h2 id="titulo-tempos" className="text-category text-fg">
            Tempo de espera do pedido
          </h2>
          <p className="text-body text-muted">
            No balcão, o pedido que espera demais muda de cor: primeiro pede atenção, depois aparece
            como atrasado. O tempo conta desde que o pedido chegou.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Atenção depois de (minutos)"
              name="atencao-minutos"
              inputMode="numeric"
              value={edicao.atencaoMinutos}
              error={erros.atencao}
              autoComplete="off"
              onChange={(e) => mudar({ atencaoMinutos: e.target.value })}
            />
            <TextField
              label="Atrasado depois de (minutos)"
              name="atraso-minutos"
              inputMode="numeric"
              value={edicao.atrasoMinutos}
              error={erros.atraso}
              autoComplete="off"
              onChange={(e) => mudar({ atrasoMinutos: e.target.value })}
            />
          </div>
          <p className="text-desc text-muted">
            O tempo de atraso precisa ser maior que o de atenção. Atenção de{" "}
            {LIMITES_DONOS.atencaoMinMin} a {LIMITES_DONOS.atencaoMaxMin} minutos; atraso de{" "}
            {LIMITES_DONOS.atrasoMinMin} a {LIMITES_DONOS.atrasoMaxMin} minutos.
          </p>
        </section>

        <section
          aria-labelledby="titulo-simples"
          className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
        >
          <h2 id="titulo-simples" className="text-category text-fg">
            Modo simples
          </h2>
          <p className="text-body text-muted">
            Ligado, um clique leva o pedido de NOVO direto para ENTREGUE, sem passar por EM PREPARO.
            Serve para quando o mesmo atendente prepara e leva a bebida. Desligado, o balcão tem os
            dois passos: &ldquo;Começar preparo&rdquo; e &ldquo;Marcar como entregue&rdquo;.
          </p>
          <Interruptor
            aria-label="Modo simples"
            data-testid="interruptor-modo-simples"
            ligado={edicao.modoSimples}
            onChange={(ligado) => mudar({ modoSimples: ligado })}
            rotuloLigado="Ligado"
            rotuloDesligado="Desligado"
          />
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            size="lg"
            disabled={salvando || !alterado}
            data-testid="salvar-configuracoes"
          >
            Salvar
          </Button>
          {alterado ? (
            <Button variant="secondary" size="lg" disabled={salvando} onClick={descartar}>
              Descartar mudanças
            </Button>
          ) : null}
          <p
            role={estado?.tipo === "erro" ? "alert" : "status"}
            data-testid="estado-configuracoes"
            className={cn(
              "min-h-6 text-body",
              estado?.tipo === "erro" ? "font-bold text-danger" : "text-fg",
            )}
          >
            {estado?.tipo === "salvando" ? "Salvando..." : estado?.texto}
          </p>
        </div>
      </form>

      <section
        aria-labelledby="titulo-outros"
        className="space-y-3 rounded-card border-2 border-line bg-surface p-4"
      >
        <h2 id="titulo-outros" className="text-category text-fg">
          Está em outro lugar
        </h2>
        <ul className="space-y-3">
          <li className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-fg">
              <strong>Horário de funcionamento</strong> e <strong>Aceitar pedidos</strong>
            </p>
            <Link
              href="/gestao/funcionamento"
              data-testid="link-funcionamento"
              className={buttonClasses({ variant: "secondary" })}
            >
              Abrir Funcionamento
            </Link>
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-fg">
              <strong>Aviso do topo</strong> do cardápio
            </p>
            <Link
              href="/gestao/cardapio"
              data-testid="link-aviso"
              className={buttonClasses({ variant: "secondary" })}
            >
              Abrir Cardápio
            </Link>
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-fg">
              <strong>Liberar cardápio ou mesas</strong> para o balcão
            </p>
            <Link
              href="/dono/equipe#permissoes-balcao"
              data-testid="link-permissoes-balcao"
              className={buttonClasses({ variant: "secondary" })}
            >
              Abrir Equipe
            </Link>
          </li>
        </ul>
      </section>
    </main>
  );
}
