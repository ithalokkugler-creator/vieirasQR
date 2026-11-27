"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { SignOutButton } from "@/components/painel/sign-out-button";
import { Button } from "@/components/ui/button";
import { FullscreenIcon, VolumeIcon } from "@/components/ui/icons";
import { TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { IndicadorDeConexao } from "./barra-balcao";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";
import { SeletorTema } from "./seletor-tema";

/**
 * S0, iniciar turno (seção 6): tela cheia com UM botão grande. O clique é o que o navegador exige para
 * liberar o som, então ele não é opcional. Depois do clique: toca o alerta uma vez, pergunta "Ouviu o
 * som?", pede para manter a tela acesa, oferece a tela cheia (opcional) e liga o batimento e a conexão
 * (tudo isso está em `turno.iniciar()` do hook).
 *
 * Etapas: inicio -> iniciando -> conferir ("Ouviu o som?") -> [nao_ouviu | sem_som] -> liberado.
 * Enquanto a conferência não é respondida, o resto do painel não aparece.
 */

type Etapa = "inicio" | "iniciando" | "conferir" | "nao_ouviu" | "sem_som";

const DICAS_DE_SOM = [
  "Aumente o volume do computador.",
  "Confira se a caixa de som ou o fone está ligado e escolhido como saída de áudio.",
  "Veja se a aba do painel não está silenciada no navegador.",
] as const;

export function TelaTurno() {
  const { restaurantName, usuario, navegacao } = useInfoDoBalcao();
  const painel = usePainelDoBalcao();
  const { liberar, entrarNoModoEdicao } = useAcoes();
  const podeEditarCardapio = painel.snapshot?.permissions
    ? painel.snapshot.permissions.can_manage_menu
    : navegacao.some((i) => i.href === "/gestao/cardapio");
  const router = useRouter();
  const pathname = usePathname();
  const [etapa, setEtapa] = useState<Etapa>("inicio");
  const [telaCheia, setTelaCheia] = useState(false);
  const [tocando, setTocando] = useState(false);
  // A Fullscreen API existe neste navegador? No servidor e na hidratação vale "não" (sem diferença de
  // texto); no navegador, a opção aparece logo depois.
  const temTelaCheia = useSyncExternalStore(
    () => () => {},
    () => document.fullscreenEnabled === true,
    () => false,
  );

  async function iniciar() {
    // Tudo que precisa de gesto do usuário (som, tela cheia, tela acesa) começa AQUI, de forma
    // síncrona, antes de qualquer espera.
    if (telaCheia && document.fullscreenEnabled && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
    setEtapa("iniciando");
    try {
      const { somLigado } = await painel.turno.iniciar();
      setEtapa(somLigado ? "conferir" : "sem_som");
    } catch {
      setEtapa("sem_som");
    }
  }

  /** Sem turno: nenhum batimento, som ou tela acesa. Quem veio por Pedidos vai para o Cardápio. */
  function soEditar() {
    entrarNoModoEdicao();
    if (pathname.startsWith("/balcao")) router.push("/gestao/cardapio");
  }

  /** Dentro de um clique: libera o som de novo e toca o alerta outra vez. */
  async function tocarDeNovo() {
    setTocando(true);
    try {
      const ligado = await painel.som.desbloquear();
      if (ligado) await painel.som.tocarConferencia();
      setEtapa(ligado ? "conferir" : "sem_som");
    } finally {
      setTocando(false);
    }
  }

  return (
    <main
      data-testid="tela-turno"
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-page text-fg"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <p className="text-item font-extrabold tracking-wide uppercase">{restaurantName}</p>
        <div className="flex flex-wrap items-center gap-3">
          <IndicadorDeConexao />
          <SeletorTema />
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-8 px-6 py-8 text-center">
        {etapa === "inicio" || etapa === "iniciando" ? (
          <>
            <div className="space-y-2">
              <h1 className="text-table text-fg">Olá, {usuario.nome}</h1>
              <p className="text-body text-muted">
                Toque no botão para começar. Ele liga o som, mantém a tela acesa e avisa o cardápio
                de que o balcão está atendendo.
              </p>
            </div>

            <Button
              size="xl"
              data-testid="iniciar-turno"
              disabled={etapa === "iniciando"}
              onClick={() => void iniciar()}
              className="min-h-28! w-full max-w-xl text-category! tracking-wide uppercase"
            >
              {etapa === "iniciando" ? "Iniciando..." : TEXTOS_BALCAO.iniciarTurno}
            </Button>

            {podeEditarCardapio ? (
              <div className="space-y-1">
                <Button
                  variant="secondary"
                  data-testid="so-editar-cardapio"
                  disabled={etapa === "iniciando"}
                  onClick={soEditar}
                  className="border-transparent bg-transparent text-muted underline hover:bg-surface-2"
                >
                  {TEXTOS_BALCAO.soEditarCardapio}
                </Button>
                <p className="text-desc text-muted">{TEXTOS_BALCAO.soEditarCardapioAjuda}</p>
              </div>
            ) : null}

            {temTelaCheia ? (
              <label className="inline-flex min-h-btn cursor-pointer items-center gap-3 text-body font-bold text-fg">
                <input
                  type="checkbox"
                  checked={telaCheia}
                  onChange={(e) => setTelaCheia(e.target.checked)}
                  data-testid="opcao-tela-cheia"
                  className="size-6 accent-[var(--primary)]"
                />
                <FullscreenIcon />
                Abrir em tela cheia
              </label>
            ) : null}
          </>
        ) : null}

        {etapa === "conferir" ? (
          <div className="w-full space-y-6" data-testid="confere-som">
            <VolumeIcon width="4rem" height="4rem" className="mx-auto text-primary" />
            <h1 className="text-table text-fg">{TEXTOS_BALCAO.confereSom}</h1>
            <p className="text-body text-muted">Tocou um alerta de dois tons agora há pouco.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Button size="xl" data-testid="som-ouvi" onClick={liberar}>
                {TEXTOS_BALCAO.confereSomSim}
              </Button>
              <Button
                size="xl"
                variant="secondary"
                data-testid="som-nao-ouvi"
                onClick={() => setEtapa("nao_ouviu")}
              >
                {TEXTOS_BALCAO.confereSomNao}
              </Button>
            </div>
          </div>
        ) : null}

        {etapa === "nao_ouviu" || etapa === "sem_som" ? (
          <div className="w-full space-y-6" data-testid="dicas-som">
            <h1 className="text-table text-fg">
              {etapa === "sem_som" ? "O navegador não liberou o som" : "Vamos conferir o som"}
            </h1>
            <ul className="mx-auto max-w-xl list-disc space-y-2 pl-6 text-left text-body text-fg">
              {DICAS_DE_SOM.map((dica) => (
                <li key={dica}>{dica}</li>
              ))}
            </ul>
            {painel.telaAcesa.situacao === "sem_suporte" ? (
              <p className="text-desc text-muted">{TEXTOS_BALCAO.semWakeLock}</p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Button
                size="xl"
                disabled={tocando}
                data-testid="tocar-de-novo"
                onClick={() => void tocarDeNovo()}
              >
                {tocando ? "Tocando..." : "Tocar de novo"}
              </Button>
              <Button size="xl" variant="secondary" data-testid="entrar-sem-som" onClick={liberar}>
                Entrar assim mesmo
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex justify-center px-6 py-4">
        <SignOutButton />
      </div>
    </main>
  );
}
