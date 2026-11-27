"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  alterarDisponibilidadeDaBebidaAction,
  apagarBebidaAction,
  apagarCategoriaAction,
  lerCardapioDaGestaoAction,
  ordenarBebidasAction,
  ordenarCategoriasAction,
} from "@/app/(painel)/(equipe)/gestao/actions";
import { Folha } from "@/components/balcao/folha";
import { useAcoes, usePainelDoBalcao } from "@/components/balcao/painel-contexto";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { CategoryIcon } from "@/components/ui/icons";
import { Interruptor } from "@/components/ui/interruptor";
import { cn } from "@/lib/cn";
import { formatBRL } from "@/lib/format";
import type { BebidaDaGestao, CategoriaDaGestao } from "@/lib/gestao/cardapio";
import { textoSemFoto } from "@/lib/gestao/cardapio";
import { MENSAGENS_GESTAO } from "@/lib/gestao/mensagens";
import { mesmaOrdem, moverPara, moverUm } from "@/lib/gestao/ordem";
import type { DadosDoCardapio, MesaDePrevia } from "@/lib/gestao/servidor";
import { AvisoDoCardapio } from "./aviso-do-cardapio";
import { AcessoRevogado } from "./acesso-revogado";
import { EditorBebida } from "./editor-bebida";
import { FolhaDeCategoria, FolhaDeConfirmacao, type CategoriaEmEdicao } from "./folhas-da-gestao";
import { MolduraDeCelular } from "./moldura-de-celular";
import { useGuardaDeSaida } from "./use-guarda-de-saida";

/**
 * G1, Cardápio (seção 7): categorias à esquerda (com a contagem), a lista de bebidas da categoria à
 * direita (miniatura, nome, preço, Disponível/Esgotado que age na hora, Editar), o contador "N bebidas
 * sem foto", e o painel lateral G2 (EditorBebida) por cima da lista.
 *
 * Mora DENTRO da casca do balcão (layout do grupo (equipe)): o turno, o som, o batimento e a barra do
 * topo (com o contador de pedidos novos) continuam vivos enquanto se edita o cardápio.
 *
 * Ordem: arrastar as linhas (bebidas e categorias) OU os botões "Subir" e "Descer" (teclado e leitor de
 * tela). O estado desta tela é local (vem do servidor na abertura e é relido depois de cada mudança);
 * Disponível/Esgotado e a ordem aparecem na hora e voltam atrás, com uma frase simples, se o servidor
 * recusar.
 */

type Props = {
  inicial: DadosDoCardapio;
  /** A mesa ativa de menor número, para "Ver como o cliente vê" (nula: o botão não aparece). */
  mesaDePrevia: MesaDePrevia | null;
};

type EstadoDaLinha = { tipo: "salvando" } | { tipo: "salvo" } | { tipo: "erro"; texto: string };

type EditorAberto =
  { modo: "nova"; abertura: number } | { modo: "editar"; bebida: BebidaDaGestao; abertura: number };
type PedidoDeEditor = { modo: "nova" } | { modo: "editar"; bebida: BebidaDaGestao };

type Arrasto = { tipo: "bebida" | "categoria"; id: string };
type Alvo = { tipo: "bebida" | "categoria"; id: string; posicao: "antes" | "depois" };

const MS_DO_SALVO = 3_000;

type PropsDeArrasto = {
  draggable: boolean;
  "data-alvo": "antes" | "depois" | undefined;
  "data-arrastando": "" | undefined;
  onDragStart(e: DragEvent<HTMLElement>): void;
  onDragOver(e: DragEvent<HTMLElement>): void;
  onDrop(e: DragEvent<HTMLElement>): void;
  onDragEnd(): void;
};

export function TelaCardapio({ inicial, mesaDePrevia }: Props) {
  const { executar, avisar } = useAcoes();
  const { snapshot } = usePainelDoBalcao();
  const acessoRevogado = Boolean(snapshot?.permissions && !snapshot.permissions.can_manage_menu);

  const [dados, setDados] = useState<DadosDoCardapio>(inicial);
  const dadosRef = useRef(dados);
  useEffect(() => {
    dadosRef.current = dados;
  });

  const [catId, setCatId] = useState<string | null>(inicial.categorias[0]?.id ?? null);
  const categoria = dados.categorias.find((c) => c.id === catId) ?? dados.categorias[0] ?? null;

  const [estados, setEstados] = useState<Record<string, EstadoDaLinha>>({});
  const emVoo = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const [editor, setEditor] = useState<EditorAberto | null>(null);
  const [sujo, setSujo] = useState(false);
  const [confirmaSaida, setConfirmaSaida] = useState<{ continuar: () => void } | null>(null);
  const [formCategoria, setFormCategoria] = useState<
    { modo: "nova" } | { modo: "renomear"; categoria: NonNullable<CategoriaEmEdicao> } | null
  >(null);
  const [apagar, setApagar] = useState<
    | { tipo: "bebida"; id: string; nome: string }
    | { tipo: "categoria"; id: string; nome: string }
    | null
  >(null);
  const [verComoCliente, setVerComoCliente] = useState(false);

  const [arrasto, setArrasto] = useState<Arrasto | null>(null);
  const [alvo, setAlvo] = useState<Alvo | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const focoPendente = useRef<{ chave: string; botao: "subir" | "descer" } | null>(null);
  const abridor = useRef<HTMLElement | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const aberturas = useRef(0);

  // ---- ler de novo ------------------------------------------------------------------------
  const recarregar = useCallback(async () => {
    try {
      const r = await lerCardapioDaGestaoAction();
      if (r.ok) setDados(r.dados);
      else avisar(r.mensagem, "erro");
    } catch {
      avisar(MENSAGENS_GESTAO.falhaLeitura, "erro");
    }
  }, [avisar]);

  // Outro painel mudou Esgotado/Disponível: o retrato do painel traz a lista de esgotados; se ela
  // não bate com a desta tela, a tela se atualiza (sem laço: só reage a uma mudança do retrato).
  const esgotadosDoPainel = useMemo(
    () => (snapshot ? snapshot.sold_out.map((b) => b.id).sort() : null),
    [snapshot],
  );
  const chaveDosEsgotados = esgotadosDoPainel?.join(",") ?? null;
  useEffect(() => {
    if (acessoRevogado || chaveDosEsgotados === null || emVoo.current.size > 0) return;
    const locais = dadosRef.current.categorias
      .flatMap((c) => c.bebidas)
      .filter((b) => !b.disponivel)
      .map((b) => b.id)
      .sort()
      .join(",");
    if (locais !== chaveDosEsgotados) void recarregar();
  }, [acessoRevogado, chaveDosEsgotados, recarregar]);

  useEffect(
    () => () => {
      for (const t of timers.current.values()) clearTimeout(t);
    },
    [],
  );

  // O Next guarda esta tela escondida (Activity) enquanto a pessoa visita Pedidos ou Mesas e a mostra de
  // novo ao voltar, com os efeitos religados: se ficou fora por mais de um segundo, a lista é relida
  // (outra pessoa pode ter mexido no cardápio). Os dois quadros seguidos do modo de desenvolvimento não contam.
  const saiuEm = useRef<number | null>(null);
  useEffect(() => {
    if (!acessoRevogado && saiuEm.current !== null && Date.now() - saiuEm.current > 1_000) {
      void recarregar();
    }
    return () => {
      saiuEm.current = Date.now();
    };
  }, [acessoRevogado, recarregar]);

  // ---- foco -------------------------------------------------------------------------------
  useEffect(() => {
    const pendente = focoPendente.current;
    if (!pendente) return;
    focoPendente.current = null;
    const alvoDoFoco =
      document.querySelector<HTMLElement>(`[data-foco="${pendente.chave}-${pendente.botao}"]`) ??
      null;
    if (alvoDoFoco && !alvoDoFoco.hasAttribute("disabled")) {
      alvoDoFoco.focus();
      return;
    }
    const outro = pendente.botao === "subir" ? "descer" : "subir";
    document.querySelector<HTMLElement>(`[data-foco="${pendente.chave}-${outro}"]`)?.focus();
  }, [dados]);

  // ---- editor (G2) -------------------------------------------------------------------------
  function abrirEditor(aberto: PedidoDeEditor) {
    abridor.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    aberturas.current += 1;
    setSujo(false);
    setEditor({ ...aberto, abertura: aberturas.current });
  }

  function fecharEditor() {
    setEditor(null);
    setSujo(false);
    // O foco volta a quem abriu o painel (a lista pode ter sido atualizada: se o botão sumiu, o título).
    setTimeout(() => {
      const volta = abridor.current;
      if (volta && volta.isConnected) volta.focus();
      else titulo.current?.focus();
      abridor.current = null;
    }, 0);
  }

  const sujoRef = useRef(false);
  useEffect(() => {
    sujoRef.current = sujo;
  }, [sujo]);

  /** Sair do editor: se houver alteração, pergunta antes. */
  function pedirParaSair(continuar: () => void) {
    if (!sujoRef.current) continuar();
    else setConfirmaSaida({ continuar });
  }

  useGuardaDeSaida(!acessoRevogado && editor !== null && sujo, (continuar) =>
    setConfirmaSaida({ continuar }),
  );

  // ---- Disponível / Esgotado ---------------------------------------------------------------
  function marcarEstado(id: string, estado: EstadoDaLinha | null) {
    const antigo = timers.current.get(id);
    if (antigo) clearTimeout(antigo);
    timers.current.delete(id);
    setEstados((atual) => {
      const proximo = { ...atual };
      if (estado) proximo[id] = estado;
      else delete proximo[id];
      return proximo;
    });
    if (estado?.tipo === "salvo") {
      timers.current.set(
        id,
        setTimeout(() => marcarEstado(id, null), MS_DO_SALVO),
      );
    }
  }

  function trocarDisponibilidadeLocal(id: string, disponivel: boolean) {
    setDados((d) => ({
      ...d,
      categorias: d.categorias.map((c) => ({
        ...c,
        bebidas: c.bebidas.map((b) => (b.id === id ? { ...b, disponivel } : b)),
      })),
    }));
  }

  async function alternar(bebida: BebidaDaGestao, esgotar: boolean) {
    const disponivel = !esgotar;
    emVoo.current.add(bebida.id);
    marcarEstado(bebida.id, { tipo: "salvando" });
    trocarDisponibilidadeLocal(bebida.id, disponivel); // age na hora
    try {
      const r = await executar(
        () => alterarDisponibilidadeDaBebidaAction({ id: bebida.id, disponivel }),
        { semAviso: true },
      );
      if (r.ok) {
        marcarEstado(bebida.id, { tipo: "salvo" });
      } else {
        trocarDisponibilidadeLocal(bebida.id, bebida.disponivel); // volta atrás
        marcarEstado(bebida.id, { tipo: "erro", texto: r.mensagem });
        if (r.rebuscar) void recarregar();
      }
    } finally {
      emVoo.current.delete(bebida.id);
    }
  }

  // ---- ordem -------------------------------------------------------------------------------
  async function reordenarBebidas(categoriaId: string, novosIds: string[]) {
    const antes = dadosRef.current;
    const cat = antes.categorias.find((c) => c.id === categoriaId);
    if (
      !cat ||
      mesmaOrdem(
        cat.bebidas.map((b) => b.id),
        novosIds,
      )
    )
      return;
    setDados({
      ...antes,
      categorias: antes.categorias.map((c) =>
        c.id !== categoriaId
          ? c
          : { ...c, bebidas: novosIds.map((id) => c.bebidas.find((b) => b.id === id)!) },
      ),
    });
    const r = await executar(() => ordenarBebidasAction({ categoriaId, ids: novosIds }));
    if (!r.ok) {
      setDados(antes);
      if (r.rebuscar) void recarregar();
    }
  }

  async function reordenarCategorias(novosIds: string[]) {
    const antes = dadosRef.current;
    if (
      mesmaOrdem(
        antes.categorias.map((c) => c.id),
        novosIds,
      )
    )
      return;
    setDados({
      ...antes,
      categorias: novosIds.map((id) => antes.categorias.find((c) => c.id === id)!),
    });
    const r = await executar(() => ordenarCategoriasAction({ ids: novosIds }));
    if (!r.ok) {
      setDados(antes);
      if (r.rebuscar) void recarregar();
    }
  }

  function aplicarOrdem(tipo: "bebida" | "categoria", novosIds: string[]) {
    if (tipo === "bebida") {
      if (categoria) void reordenarBebidas(categoria.id, novosIds);
    } else {
      void reordenarCategorias(novosIds);
    }
  }

  function mover(tipo: "bebida" | "categoria", id: string, direcao: -1 | 1, nome: string) {
    const ids =
      tipo === "bebida"
        ? (categoria?.bebidas.map((b) => b.id) ?? [])
        : dados.categorias.map((c) => c.id);
    const novos = moverUm(ids, id, direcao);
    if (mesmaOrdem(ids, novos)) return;
    focoPendente.current = { chave: `${tipo}-${id}`, botao: direcao < 0 ? "subir" : "descer" };
    setAnuncio(`${nome}: posição ${novos.indexOf(id) + 1} de ${novos.length}.`);
    aplicarOrdem(tipo, novos);
  }

  /** As propriedades do arrastar para uma linha (bebida ou categoria). */
  function propsDeArrasto(tipo: "bebida" | "categoria", id: string, ids: string[]): PropsDeArrasto {
    const marca = alvo && alvo.tipo === tipo && alvo.id === id ? alvo.posicao : undefined;
    return {
      draggable: true,
      "data-alvo": marca,
      "data-arrastando": arrasto?.tipo === tipo && arrasto.id === id ? "" : undefined,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", id);
        setArrasto({ tipo, id });
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (arrasto?.tipo !== tipo) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const de = ids.indexOf(arrasto.id);
        const para = ids.indexOf(id);
        if (de < 0 || para < 0 || de === para) {
          if (alvo) setAlvo(null);
          return;
        }
        const posicao = de < para ? "depois" : "antes";
        if (alvo?.id !== id || alvo.posicao !== posicao) setAlvo({ tipo, id, posicao });
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (arrasto?.tipo !== tipo) return;
        e.preventDefault();
        const novos = moverPara(ids, ids.indexOf(arrasto.id), ids.indexOf(id));
        setArrasto(null);
        setAlvo(null);
        aplicarOrdem(tipo, novos);
      },
      onDragEnd: () => {
        setArrasto(null);
        setAlvo(null);
      },
    };
  }

  // ---- apagar --------------------------------------------------------------------------------
  async function confirmarApagar() {
    const alvoDaExclusao = apagar;
    setApagar(null);
    if (!alvoDaExclusao) return;
    if (alvoDaExclusao.tipo === "bebida") {
      const r = await executar(() => apagarBebidaAction({ id: alvoDaExclusao.id }));
      if (r.ok || r.rebuscar) {
        fecharEditor();
        await recarregar();
      }
    } else {
      const r = await executar(() => apagarCategoriaAction({ id: alvoDaExclusao.id }));
      if (r.ok || r.rebuscar) await recarregar();
    }
  }

  // ---- números do topo -----------------------------------------------------------------------
  const totalSemFoto = useMemo(
    () => dados.categorias.reduce((n, c) => n + c.bebidas.filter((b) => b.semFoto).length, 0),
    [dados.categorias],
  );
  const textoDoContador = textoSemFoto(totalSemFoto);

  const idsDasCategorias = dados.categorias.map((c) => c.id);
  const idsDasBebidas = categoria?.bebidas.map((b) => b.id) ?? [];
  const posicaoDaCategoria = categoria ? idsDasCategorias.indexOf(categoria.id) : -1;

  if (acessoRevogado) {
    return (
      <AcessoRevogado
        testId="acesso-revogado-cardapio"
        titulo="Acesso ao cardápio encerrado"
        mensagem="O acesso ao cardápio foi encerrado pelo dono. Se ainda precisar editar, peça ao dono para liberar novamente."
      />
    );
  }

  return (
    <div className="relative flex h-full min-h-0" data-testid="tela-cardapio">
      {/* Atrás do editor: fica inerte (sem foco nem clique) enquanto o painel lateral está aberto. */}
      <div className="flex min-h-0 min-w-0 flex-1" inert={editor !== null}>
        {/* ---------- categorias ---------- */}
        <aside className="flex w-72 shrink-0 flex-col border-r-2 border-line">
          <nav
            aria-label="Categorias"
            className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3"
          >
            <div className="space-y-2">
              <h2 className="px-1 text-item tracking-wide text-fg">CATEGORIAS</h2>
              {dados.categorias.length === 0 ? (
                <p className="px-1 text-body text-muted">Ainda não há categorias.</p>
              ) : (
                <ul className="space-y-1" data-testid="lista-de-categorias">
                  {dados.categorias.map((c) => {
                    const atual = c.id === categoria?.id;
                    return (
                      <li
                        key={c.id}
                        {...propsDeArrasto("categoria", c.id, idsDasCategorias)}
                        className="rounded-control data-[alvo=antes]:shadow-[inset_0_4px_0_0_var(--primary)] data-[alvo=depois]:shadow-[inset_0_-4px_0_0_var(--primary)] data-[arrastando]:opacity-50"
                      >
                        <button
                          type="button"
                          aria-current={atual ? "true" : undefined}
                          data-testid="categoria"
                          data-categoria-id={c.id}
                          onClick={() => setCatId(c.id)}
                          className={cn(
                            "flex min-h-btn w-full items-center gap-2 rounded-control px-3 text-left text-body font-bold",
                            atual ? "bg-primary text-on-primary" : "text-fg hover:bg-surface-2",
                          )}
                        >
                          <CategoryIcon
                            category={c.icone}
                            width="1.5rem"
                            height="1.5rem"
                            className="shrink-0"
                          />
                          <span className="min-w-0 flex-1 truncate">{c.nome}</span>
                          <span className="tabular-nums" aria-label={`${c.bebidas.length} bebidas`}>
                            {c.bebidas.length}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <Button
              variant="secondary"
              data-testid="nova-categoria"
              onClick={() => setFormCategoria({ modo: "nova" })}
            >
              + Nova categoria
            </Button>
          </nav>

          {/* O aviso e a impressão ficam sempre à vista, abaixo da lista de categorias (que rola). */}
          <div className="shrink-0 space-y-3 border-t-2 border-line p-3">
            <AvisoDoCardapio
              salvo={dados.aviso}
              aoSalvar={(aviso) => setDados((atual) => ({ ...atual, aviso }))}
            />
            <a
              href="/gestao/cardapio/imprimir"
              target="_blank"
              rel="noopener"
              data-testid="imprimir-cardapio"
              className={buttonClasses({ variant: "secondary", fullWidth: true })}
            >
              Imprimir cardápio
            </a>
          </div>
        </aside>

        {/* ---------- bebidas ---------- */}
        <main aria-labelledby="titulo-do-cardapio" className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-3 border-b-2 border-line px-4 py-3">
            <h1
              id="titulo-do-cardapio"
              ref={titulo}
              tabIndex={-1}
              className="text-category text-fg outline-offset-4"
            >
              Cardápio
            </h1>
            {textoDoContador ? (
              <Badge tone="new" data-testid="contador-sem-foto">
                {textoDoContador}
              </Badge>
            ) : null}
            {mesaDePrevia ? (
              <Button
                variant="secondary"
                className="ml-auto"
                data-testid="ver-como-cliente"
                onClick={() => setVerComoCliente(true)}
              >
                Ver como o cliente vê ↗
              </Button>
            ) : null}
          </div>

          {categoria ? (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3">
                <h2 className="text-category text-fg" data-testid="titulo-da-categoria">
                  {categoria.nome} ({categoria.bebidas.length})
                </h2>
                <Button
                  className="ml-auto"
                  data-testid="nova-bebida"
                  onClick={() => abrirEditor({ modo: "nova" })}
                >
                  + Nova bebida
                </Button>
              </div>
              <div
                role="group"
                aria-label={`Ferramentas da categoria ${categoria.nome}`}
                className="flex flex-wrap items-center gap-2 px-4 pt-2 pb-3"
              >
                <Button
                  variant="secondary"
                  data-testid="renomear-categoria"
                  onClick={() =>
                    setFormCategoria({
                      modo: "renomear",
                      categoria: { id: categoria.id, nome: categoria.nome, icone: categoria.icone },
                    })
                  }
                >
                  Renomear
                </Button>
                <Button
                  variant="secondary"
                  aria-label={`Subir categoria ${categoria.nome}`}
                  data-testid="subir-categoria"
                  data-foco={`categoria-${categoria.id}-subir`}
                  disabled={posicaoDaCategoria <= 0}
                  onClick={() => mover("categoria", categoria.id, -1, categoria.nome)}
                >
                  Subir categoria
                </Button>
                <Button
                  variant="secondary"
                  aria-label={`Descer categoria ${categoria.nome}`}
                  data-testid="descer-categoria"
                  data-foco={`categoria-${categoria.id}-descer`}
                  disabled={posicaoDaCategoria >= idsDasCategorias.length - 1}
                  onClick={() => mover("categoria", categoria.id, 1, categoria.nome)}
                >
                  Descer categoria
                </Button>
                {categoria.bebidas.length === 0 ? (
                  <Button
                    variant="secondary"
                    data-testid="apagar-categoria"
                    className="text-danger"
                    onClick={() =>
                      setApagar({ tipo: "categoria", id: categoria.id, nome: categoria.nome })
                    }
                  >
                    Apagar categoria
                  </Button>
                ) : (
                  <span className="text-desc text-muted">
                    Para apagar esta categoria, passe as bebidas para outra ou apague-as.
                  </span>
                )}
              </div>

              {categoria.bebidas.length === 0 ? (
                <p className="px-4 py-6 text-body text-muted" data-testid="categoria-vazia">
                  Esta categoria ainda não tem bebidas. Toque em “+ Nova bebida”.
                </p>
              ) : (
                <ul
                  className="min-h-0 flex-1 overflow-y-auto border-t-2 border-line"
                  data-testid="lista-de-bebidas"
                >
                  {categoria.bebidas.map((b, indice) => (
                    <LinhaDeBebida
                      key={b.id}
                      bebida={b}
                      icone={categoria.icone}
                      indice={indice}
                      total={categoria.bebidas.length}
                      estado={estados[b.id]}
                      arrastoProps={propsDeArrasto("bebida", b.id, idsDasBebidas)}
                      aoAlternar={(disponivel) => void alternar(b, !disponivel)}
                      aoEditar={() => abrirEditor({ modo: "editar", bebida: b })}
                      aoMover={(direcao) => mover("bebida", b.id, direcao, b.nome)}
                    />
                  ))}
                </ul>
              )}
              {categoria.bebidas.length > 1 ? (
                <p className="border-t-2 border-line px-4 py-2 text-desc text-muted">
                  Arraste as linhas ou use as setas de cada bebida para mudar a ordem que o cliente
                  vê.
                </p>
              ) : null}
            </>
          ) : (
            <p className="px-4 py-6 text-body text-muted" data-testid="sem-categorias">
              O cardápio ainda não tem categorias. Toque em “+ Nova categoria” para começar.
            </p>
          )}
        </main>
      </div>

      <p role="status" className="sr-only" data-testid="anuncio-ordem">
        {anuncio}
      </p>

      {/* ---------- G2: painel lateral ---------- */}
      {editor ? (
        <EditorBebida
          key={editor.abertura}
          bebida={editor.modo === "editar" ? editor.bebida : null}
          categorias={dados.categorias}
          categoriaInicialId={
            editor.modo === "editar" ? editor.bebida.categoriaId : (categoria?.id ?? "")
          }
          aoMudarSujo={setSujo}
          aoCancelar={() => pedirParaSair(fecharEditor)}
          aoSalvar={() => {
            fecharEditor();
            void recarregar();
          }}
          aoAtualizarLista={() => void recarregar()}
          aoApagar={
            editor.modo === "editar"
              ? () =>
                  setApagar({
                    tipo: "bebida",
                    id: editor.bebida.id,
                    nome: editor.bebida.nome,
                  })
              : undefined
          }
        />
      ) : null}

      {/* ---------- folhas ---------- */}
      <FolhaDeCategoria
        aberta={formCategoria !== null}
        categoria={formCategoria?.modo === "renomear" ? formCategoria.categoria : null}
        aoFechar={() => setFormCategoria(null)}
        aoConcluir={(id) => {
          setFormCategoria(null);
          if (id) setCatId(id);
          void recarregar();
        }}
        aoPrecisarAtualizar={() => void recarregar()}
      />

      <FolhaDeConfirmacao
        aberta={apagar !== null}
        testId="confirmar-apagar"
        titulo={apagar?.tipo === "categoria" ? "Apagar a categoria?" : "Apagar a bebida?"}
        texto={
          apagar?.tipo === "categoria"
            ? `Apagar a categoria “${apagar.nome}”? Ela some do cardápio.`
            : apagar
              ? `Apagar “${apagar.nome}” do cardápio? Os pedidos antigos continuam guardados.`
              : ""
        }
        rotuloDeConfirmar="Apagar"
        perigo
        aoConfirmar={() => void confirmarApagar()}
        aoFechar={() => setApagar(null)}
      />

      <FolhaDeConfirmacao
        aberta={confirmaSaida !== null}
        testId="confirmar-saida"
        titulo="Sair sem salvar?"
        texto="Você mudou esta bebida e ainda não salvou. Se sair agora, as mudanças serão perdidas."
        rotuloDeConfirmar="Sair sem salvar"
        rotuloDeVoltar="Continuar editando"
        perigo
        aoConfirmar={() => {
          const saida = confirmaSaida;
          setConfirmaSaida(null);
          setSujo(false);
          sujoRef.current = false;
          saida?.continuar();
        }}
        aoFechar={() => setConfirmaSaida(null)}
      />

      {mesaDePrevia ? (
        <Folha
          aberta={verComoCliente}
          aoFechar={() => setVerComoCliente(false)}
          titulo={`Como o cliente vê (Mesa ${mesaDePrevia.numero})`}
          testId="folha-como-o-cliente-ve"
        >
          <MolduraDeCelular numero={mesaDePrevia.numero} token={mesaDePrevia.token} />
        </Folha>
      ) : null}
    </div>
  );
}

function Seta({ para }: { para: "cima" | "baixo" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="1.5rem"
      height="1.5rem"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={para === "cima" ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} />
    </svg>
  );
}

function LinhaDeBebida({
  bebida: b,
  icone,
  indice,
  total,
  estado,
  arrastoProps,
  aoAlternar,
  aoEditar,
  aoMover,
}: {
  bebida: BebidaDaGestao;
  icone: CategoriaDaGestao["icone"];
  indice: number;
  total: number;
  estado: EstadoDaLinha | undefined;
  arrastoProps: PropsDeArrasto;
  aoAlternar(disponivel: boolean): void;
  aoEditar(): void;
  aoMover(direcao: -1 | 1): void;
}) {
  return (
    <li
      {...arrastoProps}
      data-testid="linha-de-bebida"
      data-bebida-id={b.id}
      className="flex items-center gap-3 border-b-2 border-line px-4 py-2 data-[alvo=antes]:shadow-[inset_0_4px_0_0_var(--primary)] data-[alvo=depois]:shadow-[inset_0_-4px_0_0_var(--primary)] data-[arrastando]:opacity-50"
    >
      <span
        aria-hidden="true"
        title="Arraste para mudar a ordem"
        className="cursor-grab text-muted select-none"
      >
        ⠿
      </span>

      <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-control bg-surface-2 text-muted">
        {b.fotoMiniaturaUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- foto do Storage, já no tamanho certo (320 px)
          <img
            src={b.fotoMiniaturaUrl}
            alt=""
            width={56}
            height={56}
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <CategoryIcon category={icone} width="1.75rem" height="1.75rem" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "truncate text-item",
            b.disponivel ? "text-fg" : "text-muted line-through decoration-2",
          )}
          data-testid="nome-da-bebida"
        >
          {b.nome}
        </p>
        <div className="flex min-h-6 flex-wrap items-center gap-2">
          {b.semFoto ? (
            <Badge tone="new" data-testid="selo-sem-foto">
              sem foto
            </Badge>
          ) : null}
          {b.contemAlcool ? <Badge>+18</Badge> : null}
          {b.destaque ? <Badge>destaque</Badge> : null}
          <span
            role={estado?.tipo === "erro" ? "alert" : "status"}
            data-testid="estado-da-linha"
            className={cn(
              "text-desc",
              estado?.tipo === "erro" ? "font-bold text-danger" : "text-muted",
            )}
          >
            {estado?.tipo === "salvando"
              ? "Salvando..."
              : estado?.tipo === "salvo"
                ? "Salvo"
                : estado?.tipo === "erro"
                  ? estado.texto
                  : null}
          </span>
        </div>
      </div>

      <p className="w-28 shrink-0 text-right text-item text-fg tabular-nums">
        {formatBRL(b.precoCentavos)}
      </p>

      <Interruptor
        aria-label={`Disponível: ${b.nome}`}
        data-testid="interruptor-disponivel"
        ligado={b.disponivel}
        disabled={estado?.tipo === "salvando"}
        onChange={aoAlternar}
        rotuloLigado="Disponível"
        rotuloDesligado="ESGOTADO"
        desligadoEhAlerta
      />

      <div className="flex shrink-0 gap-1">
        <Button
          variant="secondary"
          size="icon"
          aria-label={`Subir ${b.nome}`}
          title="Subir"
          data-testid="subir-bebida"
          data-foco={`bebida-${b.id}-subir`}
          disabled={indice === 0}
          onClick={() => aoMover(-1)}
        >
          <Seta para="cima" />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          aria-label={`Descer ${b.nome}`}
          title="Descer"
          data-testid="descer-bebida"
          data-foco={`bebida-${b.id}-descer`}
          disabled={indice === total - 1}
          onClick={() => aoMover(1)}
        >
          <Seta para="baixo" />
        </Button>
      </div>

      <Button
        variant="secondary"
        aria-label={`Editar ${b.nome}`}
        data-testid="editar-bebida"
        onClick={aoEditar}
      >
        Editar
      </Button>
    </li>
  );
}
