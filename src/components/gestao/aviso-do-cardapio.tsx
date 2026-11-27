"use client";

import { useId, useState } from "react";
import { salvarAvisoAction } from "@/app/(painel)/(equipe)/gestao/actions";
import { useAcoes } from "@/components/balcao/painel-contexto";
import { Button } from "@/components/ui/button";
import { Interruptor } from "@/components/ui/interruptor";
import { cn } from "@/lib/cn";
import { LIMITES } from "@/lib/gestao/contratos";
import type { AvisoDoCardapio as Aviso } from "@/lib/gestao/servidor";

/**
 * "Aviso no cardápio" (G5, todo funcionário), na coluna da esquerda da G1: o texto (até 80 caracteres,
 * com contador) e o interruptor de mostrar ou esconder. Um botão "Salvar aviso" grava os dois juntos
 * (o celular do cliente mostra o aviso no topo do cardápio; ao salvar, o cardápio em cache expira na
 * hora). Ligar sem texto é recusado pelo banco, com a frase "Escreva o aviso antes de ligar.".
 */

type Estado =
  { tipo: "salvando" } | { tipo: "salvo"; texto: string } | { tipo: "erro"; texto: string };

export function AvisoDoCardapio({
  salvo,
  aoSalvar,
}: {
  /** O que está gravado no banco agora. */
  salvo: Aviso;
  aoSalvar(aviso: Aviso): void;
}) {
  const { executar } = useAcoes();
  const campoId = useId();
  const contadorId = useId();
  const [texto, setTexto] = useState(salvo.texto ?? "");
  const [ativo, setAtivo] = useState(salvo.ativo);
  const [estado, setEstado] = useState<Estado | null>(null);

  const tamanho = Array.from(texto).length;
  const longo = tamanho > LIMITES.aviso;
  const alterado = texto.trim() !== (salvo.texto ?? "").trim() || ativo !== salvo.ativo;
  const salvando = estado?.tipo === "salvando";

  async function salvar() {
    if (longo) {
      setEstado({ tipo: "erro", texto: `O aviso aceita até ${LIMITES.aviso} caracteres.` });
      return;
    }
    setEstado({ tipo: "salvando" });
    const limpo = texto.trim();
    const r = await executar(
      () => salvarAvisoAction({ texto: limpo === "" ? null : limpo, ativo }),
      { semAviso: true },
    );
    if (r.ok) {
      setEstado({ tipo: "salvo", texto: r.mensagem ?? "Salvo." });
      if (r.dados) {
        setTexto(r.dados.texto ?? "");
        setAtivo(r.dados.ativo);
        aoSalvar(r.dados);
      }
    } else {
      setEstado({ tipo: "erro", texto: r.mensagem });
    }
  }

  const resumo = salvo.texto
    ? `${salvo.ativo ? "Mostrando" : "Escondido"}: “${salvo.texto}”`
    : "Nenhum aviso.";

  return (
    <details className="group space-y-2" data-testid="bloco-do-aviso">
      <summary
        data-testid="abrir-aviso"
        className="flex min-h-btn cursor-pointer list-none flex-col justify-center rounded-control px-1 hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
      >
        <span className="flex items-center justify-between gap-2 text-item tracking-wide text-fg">
          AVISO NO CARDÁPIO
          <span
            aria-hidden="true"
            className="text-desc text-muted transition-transform group-open:rotate-180"
          >
            ▾
          </span>
        </span>
        <span data-testid="resumo-do-aviso" className="truncate text-desc text-muted">
          {resumo}
        </span>
      </summary>

      <div className="space-y-1">
        <label htmlFor={campoId} className="block px-1 text-desc text-muted">
          O cliente vê no topo do cardápio
        </label>
        <textarea
          id={campoId}
          data-testid="campo-aviso"
          rows={2}
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
            setEstado(null);
          }}
          aria-describedby={contadorId}
          aria-invalid={longo || undefined}
          placeholder="Ex.: Happy hour até 19h"
          className={cn(
            "block w-full resize-none rounded-control border-2 bg-surface px-3 py-2 text-body text-fg placeholder:text-muted",
            longo ? "border-danger" : "border-line-strong",
          )}
        />
        <p
          id={contadorId}
          data-testid="contador-do-aviso"
          className={cn(
            "px-1 text-desc tabular-nums",
            longo ? "font-bold text-danger" : "text-muted",
          )}
        >
          {tamanho} de {LIMITES.aviso}
        </p>
      </div>

      <Interruptor
        aria-label="Mostrar o aviso no cardápio"
        data-testid="interruptor-aviso"
        ligado={ativo}
        onChange={(valor) => {
          setAtivo(valor);
          setEstado(null);
        }}
        rotuloLigado="Mostrando"
        rotuloDesligado="Escondido"
      />

      <Button
        variant="secondary"
        fullWidth
        data-testid="salvar-aviso"
        disabled={!alterado || salvando}
        onClick={() => void salvar()}
      >
        {salvando ? "Salvando..." : "Salvar aviso"}
      </Button>

      <p
        role={estado?.tipo === "erro" ? "alert" : "status"}
        data-testid="estado-do-aviso"
        className={cn(
          "min-h-5 px-1 text-desc",
          estado?.tipo === "erro" ? "font-bold text-danger" : "text-muted",
        )}
      >
        {estado?.tipo === "salvo" || estado?.tipo === "erro"
          ? estado.texto
          : alterado
            ? "Ainda não salvo."
            : null}
      </p>
    </details>
  );
}
