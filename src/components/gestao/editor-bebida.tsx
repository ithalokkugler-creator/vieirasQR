"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  criarBebidaAction,
  definirFotoDaBebidaAction,
  editarBebidaAction,
  removerFotoDaBebidaAction,
} from "@/app/(painel)/(equipe)/gestao/actions";
import { useAcoes, useInfoDoBalcao } from "@/components/balcao/painel-contexto";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { LIMITES } from "@/lib/gestao/contratos";
import type { BebidaDaGestao, CategoriaDaGestao } from "@/lib/gestao/cardapio";
import {
  campoDaRecusa,
  camposIniciais,
  camposMudaram,
  entradaDaBebida,
  validarBebida,
  type CampoComErro,
  type CamposDaBebida,
  type ErrosDaBebida,
} from "@/lib/gestao/formulario";
import { apagarEnviados, enviarFotoAoStorage } from "@/lib/gestao/foto-envio";
import { MENSAGENS_GESTAO, MENSAGENS_SUCESSO } from "@/lib/gestao/mensagens";
import { centavosDoPreco, mascararPreco } from "@/lib/gestao/preco";
import type { CatalogProduct } from "@/lib/pedidos/catalogo";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { EnvioDeFoto, type FotoPronta } from "./envio-de-foto";
import { PreviaDoCartao } from "./previa-do-cartao";

/**
 * G2, Editar bebida (seção 7): painel lateral com os campos na ordem da preparação (foto, nome,
 * descrição, preço, categoria, contém álcool, destaque, disponível e origem da foto) e a prévia ao
 * vivo do cartão do cliente, em claro e em escuro. "Salvar" grava os campos, envia a foto (se houver)
 * e só então avisa a tela de trás; "Cancelar" pergunta antes de perder alterações (o aviso é da tela G1,
 * que sabe também dos cliques na barra).
 *
 * Não é um diálogo modal de propósito: a barra do topo (contador de pedidos novos, som, Pedidos)
 * continua ao alcance enquanto a pessoa edita.
 */

type Props = {
  /** Nula = bebida nova. */
  bebida: BebidaDaGestao | null;
  categorias: CategoriaDaGestao[];
  categoriaInicialId: string;
  aoMudarSujo(sujo: boolean): void;
  /** Cancelar ou fechar (a tela pergunta antes se houver alteração). */
  aoCancelar(): void;
  /** Tudo salvo: a tela atualiza a lista e fecha o painel. */
  aoSalvar(): void;
  /** Algo foi gravado, mas o painel continua aberto (a foto falhou): a lista de trás deve se atualizar. */
  aoAtualizarLista(): void;
  aoApagar?(): void;
};

const ENTRADA = "block min-h-btn w-full rounded-control border-2 bg-surface px-4 text-body text-fg";

const ORIGENS = [
  { valor: "nenhuma", rotulo: "Não informada" },
  { valor: "propria", rotulo: "Foto própria" },
  { valor: "outra", rotulo: "Foto de outro lugar (link e crédito)" },
] as const;

export function EditorBebida({
  bebida,
  categorias,
  categoriaInicialId,
  aoMudarSujo,
  aoCancelar,
  aoSalvar,
  aoAtualizarLista,
  aoApagar,
}: Props) {
  const { executar, avisar } = useAcoes();
  const { restaurantId } = useInfoDoBalcao();
  const ids = useId();
  const titulo = useRef<HTMLHeadingElement>(null);

  const inicial = useMemo(
    () => camposIniciais(bebida, categoriaInicialId),
    [bebida, categoriaInicialId],
  );
  const [campos, setCampos] = useState<CamposDaBebida>(inicial);
  // Os campos como estão gravados: muda quando uma bebida nova é criada e a foto falha (o painel
  // segue aberto, agora editando a bebida que já existe).
  const [base, setBase] = useState<CamposDaBebida>(inicial);
  const [idCriado, setIdCriado] = useState<string | null>(null);
  const idDaBebida = bebida?.id ?? idCriado;

  const [fotoNova, setFotoNova] = useState<FotoPronta | null>(null);
  const [fotoRemovida, setFotoRemovida] = useState(false);
  const [recortando, setRecortando] = useState(false);
  const [erros, setErros] = useState<ErrosDaBebida>({});
  const [erroDaFoto, setErroDaFoto] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const sujo = camposMudaram(campos, base) || fotoNova !== null || fotoRemovida || recortando;
  useEffect(() => aoMudarSujo(sujo), [sujo, aoMudarSujo]);
  useEffect(() => () => aoMudarSujo(false), [aoMudarSujo]);

  // O foco vai para o título ao abrir; quem fechou devolve o foco a quem abriu (a tela G1).
  useEffect(() => titulo.current?.focus(), []);

  // Solta o endereço local da foto preparada quando ela sai de cena.
  useEffect(() => {
    const url = fotoNova?.previaUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [fotoNova]);

  const mudar = useCallback(
    <K extends keyof CamposDaBebida>(campo: K, valor: CamposDaBebida[K]) => {
      setCampos((atual) => ({ ...atual, [campo]: valor }));
      setErros((atual) => {
        if (!(campo in atual)) return atual;
        const proximo = { ...atual };
        delete proximo[campo as CampoComErro];
        return proximo;
      });
      setMensagem(null);
    },
    [],
  );

  // ---- prévia ----------------------------------------------------------------------------
  const fotoAtualUrl = bebida?.fotoMiniaturaUrl ?? null;
  const exibida = fotoNova ? fotoNova.previaUrl : fotoRemovida ? null : fotoAtualUrl;
  const icone = categorias.find((c) => c.id === campos.categoriaId)?.icone ?? null;
  const produtoDaPrevia: CatalogProduct = {
    id: "previa",
    name: campos.nome.trim() || "Nome da bebida",
    description: campos.descricao.trim() || null,
    priceCents: centavosDoPreco(campos.preco) ?? 0,
    thumbUrl: exibida,
    fullUrl: exibida,
    icon: icone,
    soldOut: !campos.disponivel,
    alcoholic: campos.contemAlcool,
  };

  // ---- salvar ----------------------------------------------------------------------------
  function focarCampo(campo: CampoComErro) {
    document.getElementById(`${ids}-${campo}`)?.focus();
  }

  async function salvar(e?: FormEvent) {
    e?.preventDefault();
    if (salvando) return;
    setMensagem(null);
    setErroDaFoto(null);

    if (recortando) {
      setErroDaFoto(
        "Termine o recorte: toque em “Usar esta foto” ou em “Escolher outra” antes de salvar.",
      );
      return;
    }
    const encontrados = validarBebida(
      campos,
      categorias.map((c) => c.id),
    );
    const primeiro = (Object.keys(encontrados) as CampoComErro[])[0];
    if (primeiro) {
      setErros(encontrados);
      focarCampo(primeiro);
      return;
    }

    setSalvando(true);
    try {
      const entrada = entradaDaBebida(campos);
      let id = idDaBebida;
      let criada = false;

      if (id === null) {
        const r = await executar(() => criarBebidaAction(entrada), { semAviso: true });
        if (!r.ok) return mostrarRecusa(r.codigo, r.mensagem, r.rebuscar);
        id = r.dados.id;
        criada = true;
        setIdCriado(id);
        setBase(campos);
      } else if (camposMudaram(campos, base)) {
        const idAtual = id;
        const r = await executar(() => editarBebidaAction({ id: idAtual, ...entrada }), {
          semAviso: true,
        });
        if (!r.ok) return mostrarRecusa(r.codigo, r.mensagem, r.rebuscar);
        setBase(campos);
      }

      const idFinal = id;
      if (fotoNova) {
        const falhou = await enviarEGravarFoto(idFinal, fotoNova);
        if (falhou) {
          // A bebida já está gravada: a lista de trás precisa conhecê-la, e o painel segue aberto
          // para tentar a foto de novo.
          setMensagem(MENSAGENS_GESTAO.fotoNaoSalva);
          setErroDaFoto(falhou);
          aoAtualizarLista();
          return;
        }
      } else if (fotoRemovida && fotoAtualUrl) {
        const r = await executar(() => removerFotoDaBebidaAction({ id: idFinal }), {
          semAviso: true,
        });
        if (!r.ok) {
          setErroDaFoto(r.mensagem);
          aoAtualizarLista();
          return;
        }
      }

      avisar(
        criada
          ? MENSAGENS_SUCESSO.bebidaCriada(entrada.nome)
          : MENSAGENS_SUCESSO.bebidaSalva(entrada.nome),
      );
      aoSalvar();
    } finally {
      setSalvando(false);
    }
  }

  /** Devolve a frase de erro, ou nulo se deu certo. */
  async function enviarEGravarFoto(id: string, foto: FotoPronta): Promise<string | null> {
    const envio = await enviarFotoAoStorage(getSupabaseBrowserClient(), restaurantId, id, foto);
    if (!envio.ok) return envio.mensagem;
    const { miniatura, cheia } = envio.caminhos;
    const r = await executar(() => definirFotoDaBebidaAction({ id, miniatura, cheia }), {
      semAviso: true,
    });
    if (!r.ok) {
      // A foto não foi gravada na bebida: os dois arquivos enviados ficariam soltos no Storage.
      await apagarEnviados(getSupabaseBrowserClient(), [miniatura, cheia]);
      return r.mensagem;
    }
    return null;
  }

  function mostrarRecusa(codigo: string, texto: string, rebuscar: boolean) {
    const campo = campoDaRecusa(codigo);
    if (campo) {
      setErros({ [campo]: texto });
      focarCampo(campo);
    } else {
      setMensagem(texto);
    }
    if (rebuscar) aoAtualizarLista();
  }

  function aoTeclar(e: KeyboardEvent<HTMLElement>) {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault();
      aoCancelar();
    }
  }

  const nomeId = `${ids}-nome`;
  const tituloDoPainel = bebida || idCriado ? "Editar bebida" : "Nova bebida";

  return (
    <>
      {/* Escurece o que está atrás; um clique fora é "Cancelar" (com o aviso de alterações). */}
      <div
        aria-hidden="true"
        data-testid="fundo-do-editor"
        onClick={aoCancelar}
        className="absolute inset-0 z-10 bg-black/40"
      />
      <section
        role="dialog"
        aria-modal="false"
        aria-labelledby={`${ids}-titulo`}
        data-testid="editor-bebida"
        onKeyDown={aoTeclar}
        className="absolute inset-y-0 right-0 z-20 flex w-[min(56rem,100%)] animate-slide-in-right flex-col border-l-2 border-line-strong bg-surface"
      >
        <div className="flex items-start justify-between gap-4 border-b-2 border-line px-5 py-3">
          <h2
            id={`${ids}-titulo`}
            ref={titulo}
            tabIndex={-1}
            className="text-category text-fg outline-offset-4"
          >
            {tituloDoPainel}
          </h2>
          <Button variant="secondary" disabled={salvando} onClick={aoCancelar}>
            Fechar
          </Button>
        </div>

        <form onSubmit={(e) => void salvar(e)} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="@container relative min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="grid gap-6 @min-[46rem]:grid-cols-[minmax(0,1fr)_22.5rem]">
              <div className="space-y-5">
                <section aria-labelledby={`${ids}-foto`} className="space-y-2">
                  <h3 id={`${ids}-foto`} className="text-body font-bold text-fg">
                    Foto
                  </h3>
                  <EnvioDeFoto
                    fotoAtualUrl={fotoAtualUrl}
                    removida={fotoRemovida}
                    fotoNova={fotoNova}
                    aoPrepararFoto={(foto) => {
                      setFotoNova(foto);
                      setFotoRemovida(false);
                      setErroDaFoto(null);
                    }}
                    aoDescartarNova={() => setFotoNova(null)}
                    aoRemoverAtual={() => setFotoRemovida(true)}
                    aoDesfazerRemocao={() => setFotoRemovida(false)}
                    aoMudarRecorte={setRecortando}
                    mensagem={erroDaFoto}
                    desabilitado={salvando}
                  />
                </section>

                <Campo
                  id={nomeId}
                  rotulo="Nome"
                  contador={`${campos.nome.trim().length} de ${LIMITES.nomeBebida}`}
                  erro={erros.nome}
                >
                  <input
                    id={nomeId}
                    type="text"
                    value={campos.nome}
                    autoComplete="off"
                    data-testid="campo-nome"
                    onChange={(e) => mudar("nome", e.target.value)}
                    {...ligacao(nomeId, erros.nome)}
                    className={cn(ENTRADA, erros.nome ? "border-danger" : "border-line-strong")}
                  />
                </Campo>

                <Campo
                  id={`${ids}-descricao`}
                  rotulo="Descrição curta (opcional)"
                  contador={`${campos.descricao.trim().length} de ${LIMITES.descricaoBebida}`}
                  erro={erros.descricao}
                >
                  <input
                    id={`${ids}-descricao`}
                    type="text"
                    value={campos.descricao}
                    placeholder="330 ml, bem gelada"
                    autoComplete="off"
                    data-testid="campo-descricao"
                    onChange={(e) => mudar("descricao", e.target.value)}
                    {...ligacao(`${ids}-descricao`, erros.descricao)}
                    className={cn(
                      ENTRADA,
                      erros.descricao ? "border-danger" : "border-line-strong",
                    )}
                  />
                </Campo>

                <Campo id={`${ids}-preco`} rotulo="Preço" erro={erros.preco}>
                  <input
                    id={`${ids}-preco`}
                    type="text"
                    inputMode="numeric"
                    value={campos.preco}
                    placeholder="R$ 0,00"
                    autoComplete="off"
                    data-testid="campo-preco"
                    onChange={(e: ChangeEvent<HTMLInputElement>) =>
                      mudar("preco", mascararPreco(e.target.value))
                    }
                    {...ligacao(`${ids}-preco`, erros.preco)}
                    className={cn(
                      ENTRADA,
                      "tabular-nums",
                      erros.preco ? "border-danger" : "border-line-strong",
                    )}
                  />
                </Campo>

                <Campo id={`${ids}-categoria`} rotulo="Categoria" erro={erros.categoria}>
                  <select
                    id={`${ids}-categoria`}
                    value={campos.categoriaId}
                    data-testid="campo-categoria"
                    onChange={(e) => mudar("categoriaId", e.target.value)}
                    {...ligacao(`${ids}-categoria`, erros.categoria)}
                    className={cn(
                      ENTRADA,
                      erros.categoria ? "border-danger" : "border-line-strong",
                    )}
                  >
                    {categorias.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </Campo>

                <fieldset className="space-y-1">
                  <legend className="sr-only">Opções da bebida</legend>
                  <Caixa
                    marcada={campos.contemAlcool}
                    aoMudar={(v) => mudar("contemAlcool", v)}
                    testId="campo-alcool"
                  >
                    Contém álcool (leva o selo +18 no cardápio)
                  </Caixa>
                  <Caixa
                    marcada={campos.destaque}
                    aoMudar={(v) => mudar("destaque", v)}
                    testId="campo-destaque"
                  >
                    Destaque (aparece também na seção Destaques)
                  </Caixa>
                  <Caixa
                    marcada={campos.disponivel}
                    aoMudar={(v) => mudar("disponivel", v)}
                    testId="campo-disponivel"
                  >
                    Disponível (desmarque para mostrar ESGOTADO)
                  </Caixa>
                </fieldset>

                <Campo id={`${ids}-origem`} rotulo="Origem da foto (opcional)">
                  <select
                    id={`${ids}-origem`}
                    value={campos.origem}
                    data-testid="campo-origem"
                    onChange={(e) => mudar("origem", e.target.value as CamposDaBebida["origem"])}
                    className={cn(ENTRADA, "border-line-strong")}
                  >
                    {ORIGENS.map((o) => (
                      <option key={o.valor} value={o.valor}>
                        {o.rotulo}
                      </option>
                    ))}
                  </select>
                </Campo>
                {campos.origem === "outra" ? (
                  <div className="space-y-5 border-l-4 border-line pl-4">
                    <Campo id={`${ids}-origemLink`} rotulo="Link da foto" erro={erros.origemLink}>
                      <input
                        id={`${ids}-origemLink`}
                        type="url"
                        inputMode="url"
                        value={campos.origemLink}
                        placeholder="https://www.pexels.com/..."
                        autoComplete="off"
                        data-testid="campo-origem-link"
                        onChange={(e) => mudar("origemLink", e.target.value)}
                        {...ligacao(`${ids}-origemLink`, erros.origemLink)}
                        className={cn(
                          ENTRADA,
                          erros.origemLink ? "border-danger" : "border-line-strong",
                        )}
                      />
                    </Campo>
                    <Campo
                      id={`${ids}-origemCredito`}
                      rotulo="Crédito (opcional)"
                      erro={erros.origemCredito}
                    >
                      <input
                        id={`${ids}-origemCredito`}
                        type="text"
                        value={campos.origemCredito}
                        placeholder="Nome de quem tirou a foto"
                        autoComplete="off"
                        data-testid="campo-origem-credito"
                        onChange={(e) => mudar("origemCredito", e.target.value)}
                        {...ligacao(`${ids}-origemCredito`, erros.origemCredito)}
                        className={cn(
                          ENTRADA,
                          erros.origemCredito ? "border-danger" : "border-line-strong",
                        )}
                      />
                    </Campo>
                  </div>
                ) : null}
              </div>

              <aside
                aria-label="Como o cliente vê"
                className="space-y-4 self-start @min-[46rem]:sticky @min-[46rem]:top-0"
              >
                <h3 className="text-body font-bold text-fg">Como o cliente vê</h3>
                <div className="space-y-1.5">
                  <p className="text-desc font-bold text-muted">Tema claro</p>
                  <PreviaDoCartao produto={produtoDaPrevia} tema="claro" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-desc font-bold text-muted">Tema escuro</p>
                  <PreviaDoCartao produto={produtoDaPrevia} tema="escuro" />
                </div>
              </aside>
            </div>
          </div>

          <footer className="space-y-2 border-t-2 border-line px-5 py-3">
            {mensagem ? (
              <p role="alert" className="text-body font-bold text-danger" data-testid="erro-geral">
                {mensagem}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              {aoApagar && (bebida || idCriado) ? (
                <Button
                  variant="secondary"
                  disabled={salvando}
                  data-testid="apagar-bebida"
                  onClick={aoApagar}
                  className="mr-auto text-danger"
                >
                  Apagar bebida
                </Button>
              ) : (
                <span className="mr-auto" />
              )}
              <Button variant="secondary" disabled={salvando} onClick={aoCancelar}>
                Cancelar
              </Button>
              <Button type="submit" disabled={salvando} data-testid="salvar-bebida">
                {salvando ? "Salvando..." : "Salvar"}
              </Button>
            </div>
          </footer>
        </form>
      </section>
    </>
  );
}

/** Liga o campo à frase de erro (leitor de tela) e marca como inválido. */
function ligacao(id: string, erro: string | undefined) {
  return {
    "aria-invalid": erro ? (true as const) : undefined,
    "aria-describedby": erro ? `${id}-erro` : undefined,
  };
}

function Campo({
  id,
  rotulo,
  contador,
  erro,
  children,
}: {
  id: string;
  rotulo: string;
  contador?: string;
  erro?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-body font-bold text-fg">
          {rotulo}
        </label>
        {contador ? (
          <span aria-hidden="true" className="text-desc text-muted tabular-nums">
            {contador}
          </span>
        ) : null}
      </div>
      {children}
      {erro ? (
        <p id={`${id}-erro`} role="alert" className="text-desc font-bold text-danger">
          {erro}
        </p>
      ) : null}
    </div>
  );
}

function Caixa({
  marcada,
  aoMudar,
  testId,
  children,
}: {
  marcada: boolean;
  aoMudar(valor: boolean): void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-btn cursor-pointer items-center gap-3 text-body text-fg">
      <input
        type="checkbox"
        checked={marcada}
        data-testid={testId}
        onChange={(e) => aoMudar(e.target.checked)}
        className="size-6 shrink-0 accent-[var(--primary)]"
      />
      <span>{children}</span>
    </label>
  );
}
