"use client";

import { useId, useState, type FormEvent } from "react";
import {
  criarCategoriaAction,
  editarCategoriaAction,
} from "@/app/(painel)/(equipe)/gestao/actions";
import { Folha } from "@/components/balcao/folha";
import { useAcoes } from "@/components/balcao/painel-contexto";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { ICONES_CATEGORIA, LIMITES } from "@/lib/gestao/contratos";
import { ROTULOS_DE_ICONE } from "@/lib/gestao/icones";

/**
 * As folhas (diálogos) pequenas da gestão do cardápio: confirmar uma ação e criar ou renomear uma
 * categoria. Usam a mesma folha nativa do balcão (<dialog> com showModal: o navegador cuida do foco,
 * do Esc e do fundo inerte, e devolve o foco a quem abriu).
 */

// ---------------------------------------------------------------------------------------
// Confirmação em frase simples
// ---------------------------------------------------------------------------------------
export function FolhaDeConfirmacao({
  aberta,
  titulo,
  texto,
  rotuloDeConfirmar,
  rotuloDeVoltar = "Voltar",
  perigo = false,
  aoConfirmar,
  aoFechar,
  testId,
}: {
  aberta: boolean;
  titulo: string;
  texto: string;
  rotuloDeConfirmar: string;
  rotuloDeVoltar?: string;
  perigo?: boolean;
  aoConfirmar(): void;
  aoFechar(): void;
  testId: string;
}) {
  return (
    <Folha
      aberta={aberta}
      aoFechar={aoFechar}
      titulo={titulo}
      testId={testId}
      rodape={
        <div className="flex flex-wrap gap-3">
          <Button
            variant={perigo ? "danger" : "primary"}
            data-testid={`${testId}-confirmar`}
            onClick={aoConfirmar}
          >
            {rotuloDeConfirmar}
          </Button>
          <Button variant="secondary" data-testid={`${testId}-voltar`} onClick={aoFechar}>
            {rotuloDeVoltar}
          </Button>
        </div>
      }
    >
      <p className="text-body text-fg">{texto}</p>
    </Folha>
  );
}

// ---------------------------------------------------------------------------------------
// Nova categoria / renomear
// ---------------------------------------------------------------------------------------
export type CategoriaEmEdicao = { id: string; nome: string; icone: string | null } | null;

export function FolhaDeCategoria({
  aberta,
  categoria,
  aoFechar,
  aoConcluir,
  aoPrecisarAtualizar,
}: {
  aberta: boolean;
  /** Nula = categoria nova. */
  categoria: CategoriaEmEdicao;
  aoFechar(): void;
  /** Gravou: a tela atualiza a lista (e seleciona a categoria criada). */
  aoConcluir(id: string | null): void;
  /** A recusa diz que a tela estava desatualizada. */
  aoPrecisarAtualizar(): void;
}) {
  return (
    <Folha
      aberta={aberta}
      aoFechar={aoFechar}
      titulo={categoria ? "Renomear categoria" : "Nova categoria"}
      testId="folha-categoria"
    >
      <ConteudoDaCategoria
        categoria={categoria}
        aoFechar={aoFechar}
        aoConcluir={aoConcluir}
        aoPrecisarAtualizar={aoPrecisarAtualizar}
      />
    </Folha>
  );
}

function ConteudoDaCategoria({
  categoria,
  aoFechar,
  aoConcluir,
  aoPrecisarAtualizar,
}: {
  categoria: CategoriaEmEdicao;
  aoFechar(): void;
  aoConcluir(id: string | null): void;
  aoPrecisarAtualizar(): void;
}) {
  const ids = useId();
  const { executar, avisar } = useAcoes();
  const [nome, setNome] = useState(categoria?.nome ?? "");
  const [icone, setIcone] = useState<string>(categoria?.icone ?? "other");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (salvando) return;
    const limpo = nome.trim();
    if (limpo === "") {
      setErro("Escreva o nome da categoria.");
      return;
    }
    if (limpo.length > LIMITES.nomeCategoria) {
      setErro(`O nome da categoria aceita até ${LIMITES.nomeCategoria} caracteres.`);
      return;
    }
    const iconeValido = (ICONES_CATEGORIA as readonly string[]).includes(icone)
      ? (icone as (typeof ICONES_CATEGORIA)[number])
      : "other";

    setSalvando(true);
    try {
      const r = categoria
        ? await executar(
            () => editarCategoriaAction({ id: categoria.id, nome: limpo, icone: iconeValido }),
            { semAviso: true },
          )
        : await executar(() => criarCategoriaAction({ nome: limpo, icone: iconeValido }), {
            semAviso: true,
          });
      if (!r.ok) {
        setErro(r.mensagem);
        if (r.rebuscar) aoPrecisarAtualizar();
        return;
      }
      if (r.mensagem) avisar(r.mensagem);
      const id = categoria ? categoria.id : ((r.dados as { id: string } | undefined)?.id ?? null);
      aoConcluir(id);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} noValidate className="space-y-5">
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={`${ids}-nome`} className="text-body font-bold text-fg">
            Nome da categoria
          </label>
          <span aria-hidden="true" className="text-desc text-muted tabular-nums">
            {nome.trim().length} de {LIMITES.nomeCategoria}
          </span>
        </div>
        <input
          id={`${ids}-nome`}
          type="text"
          value={nome}
          autoFocus
          autoComplete="off"
          data-testid="categoria-nome"
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? `${ids}-erro` : undefined}
          onChange={(e) => {
            setNome(e.target.value);
            setErro(null);
          }}
          className={cn(
            "block min-h-btn w-full rounded-control border-2 bg-surface px-4 text-body text-fg",
            erro ? "border-danger" : "border-line-strong",
          )}
        />
        {erro ? (
          <p
            id={`${ids}-erro`}
            role="alert"
            data-testid="categoria-erro"
            className="text-desc font-bold text-danger"
          >
            {erro}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${ids}-icone`} className="block text-body font-bold text-fg">
          Ícone (aparece quando a bebida ainda não tem foto)
        </label>
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-14 shrink-0 place-items-center rounded-control bg-surface-2 text-muted"
          >
            <CategoryIcon category={icone} width="2rem" height="2rem" />
          </span>
          <select
            id={`${ids}-icone`}
            value={icone}
            data-testid="categoria-icone"
            onChange={(e) => setIcone(e.target.value)}
            className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-4 text-body text-fg"
          >
            {ICONES_CATEGORIA.map((i) => (
              <option key={i} value={i}>
                {ROTULOS_DE_ICONE[i]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 border-t-2 border-line pt-4">
        <Button type="submit" disabled={salvando} data-testid="categoria-salvar">
          {salvando ? "Salvando..." : "Salvar"}
        </Button>
        <Button variant="secondary" disabled={salvando} onClick={aoFechar}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
