"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { GlassIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cn } from "@/lib/cn";
import { calcularRecorte, ZOOM_MAXIMO } from "@/lib/gestao/foto";
import {
  abrirImagem,
  desenharRecorte,
  ErroDeFoto,
  navegadorCodificaWebp,
  processarImagemAberta,
  type ImagemAberta,
} from "@/lib/gestao/foto-navegador";
import { MENSAGENS_GESTAO } from "@/lib/gestao/mensagens";

/**
 * "Foto" da tela G2 (seção 7 e seção 13.1): escolher o arquivo (clique, arrastar ou, no celular, a
 * câmera), recortar em quadrado com ajuste manual (arrastar, controles deslizantes e setas do
 * teclado), e preparar as duas versões em WebP no próprio navegador. Quem envia ao Storage e grava na
 * bebida é o formulário, ao "Salvar".
 *
 * A prévia do recorte é o próprio canvas que será codificado (fundo #F1F0EA incluído): o que se vê
 * aqui é o que vai para o cardápio.
 */

/** Uma foto já preparada, esperando o "Salvar" do formulário. */
export type FotoPronta = {
  miniatura: Blob;
  cheia: Blob;
  /** Endereço local da miniatura, para a prévia do cartão. Quem guarda a foto o solta ao descartar. */
  previaUrl: string;
};

type Props = {
  /** Miniatura que a bebida já tem (nula: sem foto). */
  fotoAtualUrl: string | null;
  /** A foto atual foi marcada para sair ao salvar. */
  removida: boolean;
  fotoNova: FotoPronta | null;
  aoPrepararFoto(foto: FotoPronta): void;
  aoDescartarNova(): void;
  aoRemoverAtual(): void;
  aoDesfazerRemocao(): void;
  /** Avisa o formulário se há um recorte aberto (o "Salvar" não deve ignorá-lo em silêncio). */
  aoMudarRecorte(recortando: boolean): void;
  /** Frase do formulário para esta área (ex.: "Termine o recorte da foto."). */
  mensagem?: string | null;
  desabilitado?: boolean;
};

const LADO_DA_PREVIA = 480;
const PASSO_DO_TECLADO = 0.05;

const limitar = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const kb = (bytes: number) => Math.max(1, Math.round(bytes / 1024));

const semAssinatura = () => () => {};

export function EnvioDeFoto({
  fotoAtualUrl,
  removida,
  fotoNova,
  aoPrepararFoto,
  aoDescartarNova,
  aoRemoverAtual,
  aoDesfazerRemocao,
  aoMudarRecorte,
  mensagem,
  desabilitado = false,
}: Props) {
  const ids = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const arrastoRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const imagemRef = useRef<ImagemAberta | null>(null);
  const camera = useRef<HTMLInputElement>(null);

  const [imagem, setImagem] = useState<ImagemAberta | null>(null);
  const [zoom, setZoom] = useState(1);
  // Quanto a FOTO foi empurrada (-1 a 1): empurrar para a direita move a janela de recorte para a esquerda.
  const [vx, setVx] = useState(0);
  const [vy, setVy] = useState(0);
  const [abrindo, setAbrindo] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sobre, setSobre] = useState(false);

  // Este navegador codifica WebP? (no servidor e na hidratação vale "sim": sem diferença de texto)
  const temWebp = useSyncExternalStore(semAssinatura, navegadorCodificaWebp, () => true);

  const recorte = useMemo(
    () =>
      imagem
        ? calcularRecorte({
            largura: imagem.largura,
            altura: imagem.altura,
            zoom,
            deslocamentoX: -vx,
            deslocamentoY: -vy,
          })
        : null,
    [imagem, zoom, vx, vy],
  );
  const folgaX = imagem && recorte ? imagem.largura - recorte.lado : 0;
  const folgaY = imagem && recorte ? imagem.altura - recorte.lado : 0;

  // Redesenha a prévia do recorte a cada ajuste.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas && imagem && recorte) desenharRecorte(canvas, imagem, recorte);
  }, [imagem, recorte]);

  // Solta a memória da imagem aberta ao trocar e ao sair da tela.
  useEffect(() => {
    imagemRef.current = imagem;
  }, [imagem]);
  useEffect(() => () => imagemRef.current?.liberar(), []);

  async function receber(arquivo: File | undefined) {
    if (!arquivo || desabilitado) return;
    setErro(null);
    setAbrindo(true);
    try {
      const aberta = await abrirImagem(arquivo);
      imagemRef.current?.liberar();
      setImagem(aberta);
      setZoom(1);
      setVx(0);
      setVy(0);
      aoMudarRecorte(true);
    } catch (e) {
      setErro(e instanceof ErroDeFoto ? e.message : MENSAGENS_GESTAO.fotoNaoAbre);
    } finally {
      setAbrindo(false);
    }
  }

  function cancelarRecorte() {
    imagem?.liberar();
    setImagem(null);
    aoMudarRecorte(false);
  }

  async function usarEstaFoto() {
    if (!imagem || !recorte) return;
    setErro(null);
    setPreparando(true);
    try {
      const { miniatura, cheia } = await processarImagemAberta(imagem, recorte);
      aoPrepararFoto({ miniatura, cheia, previaUrl: URL.createObjectURL(miniatura) });
      cancelarRecorte();
    } catch (e) {
      setErro(e instanceof ErroDeFoto ? e.message : MENSAGENS_GESTAO.fotoNaoAbre);
    } finally {
      setPreparando(false);
    }
  }

  // ---- arrastar o recorte ------------------------------------------------------------------
  function aoComecarArrasto(e: PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    arrastoRef.current = { x: e.clientX, y: e.clientY, vx, vy };
  }
  function aoArrastar(e: PointerEvent<HTMLCanvasElement>) {
    const inicio = arrastoRef.current;
    if (!inicio || !recorte) return;
    const largura = e.currentTarget.getBoundingClientRect().width;
    if (largura <= 0) return;
    const pixelsDaFotoPorPixelDaTela = recorte.lado / largura;
    // Arrastar a foto para a direita e para baixo = empurrar a foto: o ajuste cresce junto.
    if (folgaX > 0) {
      const delta = ((e.clientX - inicio.x) * pixelsDaFotoPorPixelDaTela * 2) / folgaX;
      setVx(limitar(inicio.vx + delta, -1, 1));
    }
    if (folgaY > 0) {
      const delta = ((e.clientY - inicio.y) * pixelsDaFotoPorPixelDaTela * 2) / folgaY;
      setVy(limitar(inicio.vy + delta, -1, 1));
    }
  }
  function aoSoltar() {
    arrastoRef.current = null;
  }

  function aoTeclarNoRecorte(e: KeyboardEvent<HTMLCanvasElement>) {
    const passos: Record<string, () => void> = {
      ArrowLeft: () => setVx((v) => limitar(v - PASSO_DO_TECLADO, -1, 1)),
      ArrowRight: () => setVx((v) => limitar(v + PASSO_DO_TECLADO, -1, 1)),
      ArrowUp: () => setVy((v) => limitar(v - PASSO_DO_TECLADO, -1, 1)),
      ArrowDown: () => setVy((v) => limitar(v + PASSO_DO_TECLADO, -1, 1)),
      "+": () => setZoom((z) => limitar(z + 0.1, 1, ZOOM_MAXIMO)),
      "=": () => setZoom((z) => limitar(z + 0.1, 1, ZOOM_MAXIMO)),
      "-": () => setZoom((z) => limitar(z - 0.1, 1, ZOOM_MAXIMO)),
    };
    const acao = passos[e.key];
    if (!acao) return;
    e.preventDefault();
    acao();
  }

  // ---- soltar um arquivo na área ------------------------------------------------------------
  function aoSoltarArquivo(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setSobre(false);
    void receber(e.dataTransfer.files[0]);
  }

  const exibida = fotoNova ? fotoNova.previaUrl : removida ? null : fotoAtualUrl;
  const mostrarErro = erro ?? mensagem ?? null;

  // ============================================================================================
  // Recorte
  // ============================================================================================
  if (imagem && recorte) {
    return (
      <div className="space-y-3" data-testid="recorte-da-foto">
        <p id={`${ids}-dica`} className="text-desc text-muted">
          Arraste a foto para mover. Use os controles para aproximar e ajustar.
        </p>

        <canvas
          ref={canvasRef}
          width={LADO_DA_PREVIA}
          height={LADO_DA_PREVIA}
          tabIndex={0}
          role="img"
          aria-label="Recorte quadrado da foto. Use as setas para mover e + e - para aproximar."
          aria-describedby={`${ids}-dica`}
          data-testid="recorte-canvas"
          onPointerDown={aoComecarArrasto}
          onPointerMove={aoArrastar}
          onPointerUp={aoSoltar}
          onPointerCancel={aoSoltar}
          onKeyDown={aoTeclarNoRecorte}
          className="mx-auto block aspect-square w-full max-w-72 cursor-grab touch-none rounded-control border-2 border-line-strong bg-surface-2 active:cursor-grabbing"
        />

        <div className="space-y-2">
          <Controle
            id={`${ids}-zoom`}
            rotulo="Aproximar"
            valor={zoom}
            min={1}
            max={ZOOM_MAXIMO}
            passo={0.05}
            aoMudar={setZoom}
            testId="recorte-zoom"
          />
          <Controle
            id={`${ids}-x`}
            rotulo="Mover para os lados"
            valor={vx}
            min={-1}
            max={1}
            passo={0.01}
            aoMudar={setVx}
            desabilitado={folgaX <= 0}
            testId="recorte-x"
          />
          <Controle
            id={`${ids}-y`}
            rotulo="Mover para cima e para baixo"
            valor={vy}
            min={-1}
            max={1}
            passo={0.01}
            aoMudar={setVy}
            desabilitado={folgaY <= 0}
            testId="recorte-y"
          />
        </div>

        {mostrarErro ? (
          <p role="alert" className="text-desc font-bold text-danger" data-testid="erro-da-foto">
            {mostrarErro}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <Button
            data-testid="usar-esta-foto"
            disabled={preparando || !temWebp}
            onClick={() => void usarEstaFoto()}
          >
            {preparando ? "Preparando..." : "Usar esta foto"}
          </Button>
          <Button variant="secondary" disabled={preparando} onClick={cancelarRecorte}>
            Escolher outra
          </Button>
        </div>
      </div>
    );
  }

  // ============================================================================================
  // Escolher
  // ============================================================================================
  return (
    <div className="space-y-3" data-testid="envio-de-foto">
      {!temWebp ? (
        <Notice tone="danger" data-testid="sem-webp">
          {MENSAGENS_GESTAO.fotoSemWebp}
        </Notice>
      ) : null}

      <label
        onDragOver={(e) => {
          e.preventDefault();
          if (!desabilitado) setSobre(true);
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={aoSoltarArquivo}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-3 rounded-card border-2 border-dashed p-4 text-center focus-within:outline-2 focus-within:outline-offset-2",
          sobre ? "border-primary bg-primary-soft" : "border-line-strong bg-surface-2",
          (desabilitado || !temWebp) && "cursor-not-allowed opacity-60",
        )}
      >
        <span
          className="grid size-32 place-items-center overflow-hidden rounded-control bg-surface text-muted"
          aria-hidden="true"
        >
          {exibida ? (
            // eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) ou miniatura do Storage; o otimizador de imagens não se aplica
            <img
              src={exibida}
              alt=""
              width={128}
              height={128}
              className="size-full object-cover"
              data-testid="foto-exibida"
            />
          ) : (
            <GlassIcon width="3rem" height="3rem" />
          )}
        </span>
        <span className="text-body font-bold text-fg">
          {abrindo ? "Abrindo a foto..." : "Clique para escolher uma foto ou arraste aqui"}
        </span>
        <input
          type="file"
          accept="image/*"
          disabled={desabilitado || !temWebp}
          data-testid="escolher-foto"
          className="sr-only"
          onChange={(e) => {
            void receber(e.target.files?.[0]);
            e.target.value = ""; // escolher o mesmo arquivo de novo também funciona
          }}
        />
      </label>

      {/* No celular: abre direto a câmera. */}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={desabilitado || !temWebp}
        data-testid="tirar-foto"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          void receber(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          disabled={desabilitado || !temWebp}
          onClick={() => camera.current?.click()}
          className="pointer-fine:hidden"
        >
          Tirar uma foto
        </Button>
        {fotoNova ? (
          <Button variant="secondary" disabled={desabilitado} onClick={aoDescartarNova}>
            Descartar a foto nova
          </Button>
        ) : fotoAtualUrl && !removida ? (
          <Button
            variant="secondary"
            disabled={desabilitado}
            data-testid="tirar-a-foto"
            onClick={aoRemoverAtual}
          >
            Tirar a foto
          </Button>
        ) : removida ? (
          <Button variant="secondary" disabled={desabilitado} onClick={aoDesfazerRemocao}>
            Manter a foto atual
          </Button>
        ) : null}
      </div>

      {fotoNova ? (
        <p
          className="text-desc text-muted"
          data-testid="foto-pronta"
          data-bytes-miniatura={fotoNova.miniatura.size}
          data-bytes-cheia={fotoNova.cheia.size}
        >
          Foto pronta ({kb(fotoNova.miniatura.size)} KB e {kb(fotoNova.cheia.size)} KB). Ela é
          enviada quando você salvar.
        </p>
      ) : removida ? (
        <p className="text-desc text-muted">A foto sai quando você salvar.</p>
      ) : null}

      {mostrarErro ? (
        <p role="alert" className="text-desc font-bold text-danger" data-testid="erro-da-foto">
          {mostrarErro}
        </p>
      ) : null}
    </div>
  );
}

function Controle({
  id,
  rotulo,
  valor,
  min,
  max,
  passo,
  aoMudar,
  desabilitado = false,
  testId,
}: {
  id: string;
  rotulo: string;
  valor: number;
  min: number;
  max: number;
  passo: number;
  aoMudar(valor: number): void;
  desabilitado?: boolean;
  testId: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <label htmlFor={id} className="w-40 shrink-0 text-desc font-bold text-fg">
        {rotulo}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={passo}
        value={valor}
        disabled={desabilitado}
        data-testid={testId}
        onChange={(e) => aoMudar(Number(e.target.value))}
        className="h-8 min-w-0 flex-1 accent-[var(--primary)] disabled:opacity-40"
      />
    </div>
  );
}
