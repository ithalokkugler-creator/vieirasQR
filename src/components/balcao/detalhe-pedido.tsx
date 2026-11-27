"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  avancarPedidoAction,
  desfazerEntregaAction,
  recusarPedidoAction,
} from "@/app/(painel)/(equipe)/balcao/actions";
import { alterarDisponibilidadeDaBebidaAction } from "@/app/(painel)/(equipe)/gestao/actions";
import { DrinkPhoto } from "@/components/cliente/drink-photo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { todasAsBebidas, type BebidaDoBalcao } from "@/lib/balcao/catalogo";
import { CANCEL_NOTE_MAX, type CancelReason, type PanelOrder } from "@/lib/balcao/contratos";
import {
  etiquetaDaFicha,
  etiquetaDeOrigem,
  rotuloDeTempo,
  rotuloDoAvanco,
} from "@/lib/balcao/fila";
import { MENSAGENS_SUCESSO, TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { drinkImageUrl } from "@/lib/pedidos/catalogo";
import { Folha } from "./folha";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";
import { useMinutosDesde } from "./tique";

export type ConclusaoDoPedido = {
  publicId: string;
  acao: "avancar" | "recusar";
  entregue: boolean;
};

function normalizarNomeBebida(nome: string): string {
  return nome.normalize("NFC").trim().toLowerCase();
}

/**
 * Detalhe do pedido selecionado (coluna da direita do S1): "PEDIDO Nº 27 · MESA 12", o estado e há
 * quanto tempo chegou, as bebidas com foto de 72 px, a quantidade grande ("2×"), a observação em
 * fundo amarelo, o selo "+18", o botão principal de 64 px e "Recusar pedido".
 * Use `key={pedido.public_id}` ao montar: trocar de pedido recomeça o detalhe limpo.
 */
export function DetalhePedido({
  pedido,
  aoConcluir,
}: {
  pedido: PanelOrder;
  aoConcluir?: (info: ConclusaoDoPedido) => void;
}) {
  const { snapshot } = usePainelDoBalcao();
  const { supabaseUrl } = useInfoDoBalcao();
  const { executar, avisar, ocupado } = useAcoes();
  const [recusando, setRecusando] = useState(false);
  const minutos = useMinutosDesde(pedido.created_at);
  const origem = etiquetaDeOrigem(pedido.source);
  const ficha = etiquetaDaFicha(pedido.tab_number, pedido.tab_label);
  const temAlcool = pedido.items.some((i) => i.is_alcoholic);
  const modoSimples = snapshot?.restaurant.simple_mode ?? false;
  const chegou = rotuloDeTempo(minutos);

  async function avancar() {
    const vaiEntregar = pedido.status === "preparing" || modoSimples;
    const resultado = await executar(
      () => avancarPedidoAction({ publicId: pedido.public_id, statusEsperado: pedido.status }),
      vaiEntregar ? { semAviso: true } : undefined,
    );
    if (!resultado.ok) {
      if (vaiEntregar) avisar(resultado.mensagem, "erro");
      return;
    }
    const entregue = resultado.dados.status === "delivered";
    if (vaiEntregar && (!entregue || !resultado.mudou) && resultado.mensagem) {
      avisar(resultado.mensagem, "ok");
    }
    if (entregue && resultado.mudou) {
      if (aoConcluir) {
        aoConcluir({ publicId: pedido.public_id, acao: "avancar", entregue: true });
      } else {
        avisar(MENSAGENS_SUCESSO.avancou("delivered"), "ok", {
          rotulo: "Desfazer",
          executar: () =>
            void executar(() => desfazerEntregaAction({ publicId: pedido.public_id })),
        });
      }
      return;
    }
    aoConcluir?.({ publicId: pedido.public_id, acao: "avancar", entregue: false });
  }

  return (
    <div className="space-y-5 p-4" data-testid="detalhe-pedido" data-public-id={pedido.public_id}>
      <header className="space-y-2">
        <h2 className="text-category text-fg tabular-nums" data-testid="detalhe-titulo">
          PEDIDO Nº {pedido.daily_number} ·{" "}
          {pedido.source !== "test" ? (
            <Link
              href={`/balcao/mesas?mesa=${pedido.table_number}`}
              data-testid="detalhe-abrir-mesa"
              title={`Abrir comanda da Mesa ${pedido.table_number}`}
              className="underline-offset-4 hover:underline"
            >
              MESA {pedido.table_number}
            </Link>
          ) : (
            `MESA ${pedido.table_number}`
          )}
        </h2>
        <p className="flex flex-wrap items-center gap-2 text-body text-fg">
          <Badge tone={pedido.status === "pending" ? "new" : "preparing"}>
            {pedido.status === "pending" ? "NOVO" : "EM PREPARO"}
          </Badge>
          {ficha ? <Badge>{ficha}</Badge> : null}
          {origem ? <Badge>{origem}</Badge> : null}
          <span className="tabular-nums">chegou {chegou}</span>
        </p>
      </header>

      <ul className="space-y-3">
        {pedido.items.map((item) => (
          <li key={item.name} className="flex items-center gap-4" data-testid="detalhe-bebida">
            <DrinkPhoto
              src={drinkImageUrl(item.image_thumb_path, supabaseUrl)}
              icon={null}
              variant="line"
            />
            <span className="text-table-sm text-fg tabular-nums">{item.quantity}×</span>
            <span className="min-w-0 text-item text-fg">{item.name}</span>
          </li>
        ))}
      </ul>

      {pedido.note ? (
        <div
          className="space-y-1 rounded-control bg-warning px-4 py-3 text-on-warning"
          data-testid="detalhe-observacao"
        >
          <p className="text-desc font-bold">Observação do cliente</p>
          <p className="text-item break-words">&ldquo;{pedido.note}&rdquo;</p>
        </div>
      ) : null}

      {temAlcool ? (
        <p
          data-testid="selo-18"
          className="inline-flex items-center rounded-control border-2 border-fg px-3 py-1.5 text-item text-fg"
        >
          +18 · conferir a idade
        </p>
      ) : null}

      <div className="space-y-3 pt-1">
        <Button
          size="xl"
          fullWidth
          disabled={ocupado}
          data-testid="avancar"
          className="uppercase"
          onClick={() => void avancar()}
        >
          {rotuloDoAvanco(pedido.status, modoSimples)}
        </Button>

        <div className="text-center">
          <button
            type="button"
            data-testid="recusar"
            onClick={() => setRecusando(true)}
            className="min-h-btn px-4 text-body font-bold text-danger underline underline-offset-4"
          >
            {TEXTOS_BALCAO.recusarPedido}
          </button>
        </div>
      </div>

      <Folha
        aberta={recusando}
        aoFechar={() => setRecusando(false)}
        titulo={`Recusar pedido · MESA ${pedido.table_number}`}
        testId="folha-recusar"
      >
        <MotivosDeRecusa
          pedido={pedido}
          aoFechar={() => setRecusando(false)}
          aoRecusarConcluido={() =>
            aoConcluir?.({ publicId: pedido.public_id, acao: "recusar", entregue: false })
          }
        />
      </Folha>
    </div>
  );
}

/** Os três motivos, um toque cada; "Outro" pede um texto curto (até 80 caracteres). */
function MotivosDeRecusa({
  pedido,
  aoFechar,
  aoRecusarConcluido,
}: {
  pedido: PanelOrder;
  aoFechar: () => void;
  aoRecusarConcluido: () => void;
}) {
  const { categorias } = useInfoDoBalcao();
  const { snapshot } = usePainelDoBalcao();
  const { executar, avisar, ocupado } = useAcoes();
  const [outro, setOutro] = useState(false);
  const [nota, setNota] = useState("");
  const [marcarEsgotadas, setMarcarEsgotadas] = useState<ReadonlySet<string>>(() => new Set());

  const bebidasDisponiveis = useMemo(() => {
    const esgotadasIds = new Set(snapshot?.sold_out.map((b) => b.id) ?? []);
    const porNome = new Map<string, BebidaDoBalcao>();
    for (const bebida of todasAsBebidas(categorias)) {
      const chave = normalizarNomeBebida(bebida.name);
      if (!porNome.has(chave)) porNome.set(chave, bebida);
    }
    const vistas = new Set<string>();
    const resultado: BebidaDoBalcao[] = [];
    for (const item of pedido.items) {
      const bebida = porNome.get(normalizarNomeBebida(item.name));
      if (!bebida || esgotadasIds.has(bebida.id) || vistas.has(bebida.id)) continue;
      vistas.add(bebida.id);
      resultado.push(bebida);
    }
    return resultado;
  }, [categorias, pedido.items, snapshot?.sold_out]);

  const bebidasSelecionadas = useMemo(
    () => bebidasDisponiveis.filter((b) => marcarEsgotadas.has(b.id)),
    [bebidasDisponiveis, marcarEsgotadas],
  );

  function alternarBebida(id: string) {
    setMarcarEsgotadas((atual) => {
      const proximo = new Set(atual);
      if (proximo.has(id)) proximo.delete(id);
      else proximo.add(id);
      return proximo;
    });
  }

  async function recusar(motivo: CancelReason, texto?: string) {
    const paraEsgotar = motivo === "esgotou" ? bebidasSelecionadas : [];
    aoFechar();
    const resRecusa = await executar(
      () =>
        recusarPedidoAction({
          publicId: pedido.public_id,
          motivo,
          nota: motivo === "outro" ? (texto?.trim() ?? "") || null : null,
        }),
      paraEsgotar.length > 0 ? { semAviso: true } : undefined,
    );
    if (!resRecusa.ok) {
      if (paraEsgotar.length > 0) avisar(resRecusa.mensagem, "erro");
      return;
    }

    aoRecusarConcluido();
    if (paraEsgotar.length === 0) return;

    const esgotadas: BebidaDoBalcao[] = [];
    const falhas: BebidaDoBalcao[] = [];
    for (const bebida of paraEsgotar) {
      const resDisp = await executar(
        () => alterarDisponibilidadeDaBebidaAction({ id: bebida.id, disponivel: false }),
        { semAviso: true },
      );
      if (resDisp.ok) esgotadas.push(bebida);
      else falhas.push(bebida);
    }

    const base = resRecusa.mensagem ?? MENSAGENS_SUCESSO.recusou;
    if (falhas.length > 0) {
      const nomesFalha = falhas.map((b) => b.name).join(", ");
      const parteOk =
        esgotadas.length > 0
          ? ` Esgotadas no cardápio: ${esgotadas.map((b) => b.name).join(", ")}.`
          : "";
      avisar(`${base}${parteOk} Não foi possível marcar como esgotada: ${nomesFalha}.`, "erro");
      return;
    }

    const nomesOk = esgotadas.map((b) => b.name).join(", ");
    const sufixo =
      esgotadas.length === 1
        ? `${nomesOk} marcada como esgotada no cardápio.`
        : `${nomesOk} marcadas como esgotadas no cardápio.`;
    avisar(`${base} ${sufixo}`, "ok");
  }

  return (
    <div className="space-y-3">
      <p className="text-body text-fg">O cliente vai ver o motivo na tela do pedido dele.</p>
      <Button
        size="lg"
        fullWidth
        variant="secondary"
        disabled={ocupado}
        data-testid="motivo-esgotou"
        onClick={() => void recusar("esgotou")}
      >
        {TEXTOS_BALCAO.motivoBebidaAcabou}
      </Button>
      {bebidasDisponiveis.length > 0 ? (
        <div className="space-y-2 rounded-control border-2 border-line bg-surface-2 p-3">
          <p className="text-desc font-bold text-fg">Também marcar como ESGOTADA no cardápio:</p>
          <ul className="space-y-1">
            {bebidasDisponiveis.map((bebida) => (
              <li key={bebida.id}>
                <label className="flex min-h-btn cursor-pointer items-center gap-3 rounded-control px-2 py-1 hover:bg-surface">
                  <input
                    type="checkbox"
                    checked={marcarEsgotadas.has(bebida.id)}
                    onChange={() => alternarBebida(bebida.id)}
                    data-testid={`marcar-esgotada-${bebida.id}`}
                    className="size-6 shrink-0 accent-[var(--primary)]"
                  />
                  <span className="text-body font-bold text-fg">{bebida.name}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Button
        size="lg"
        fullWidth
        variant="secondary"
        disabled={ocupado}
        data-testid="motivo-mesa_vazia_ou_engano"
        onClick={() => void recusar("mesa_vazia_ou_engano")}
      >
        {TEXTOS_BALCAO.motivoMesaVazia}
      </Button>
      <Button
        size="lg"
        fullWidth
        variant="secondary"
        aria-expanded={outro}
        data-testid="motivo-outro"
        onClick={() => setOutro(true)}
      >
        {TEXTOS_BALCAO.motivoOutro}
      </Button>

      {outro ? (
        <form
          className="space-y-3 border-t-2 border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void recusar("outro", nota);
          }}
        >
          <label className="block space-y-1.5">
            <span className="block text-body font-bold text-fg">
              Qual o motivo? <span className="font-normal text-muted">(opcional)</span>
            </span>
            <input
              type="text"
              autoFocus
              maxLength={CANCEL_NOTE_MAX}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              data-testid="motivo-outro-texto"
              className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-4 text-body text-fg"
            />
            <span className="block text-right text-desc text-muted tabular-nums">
              {nota.length}/{CANCEL_NOTE_MAX}
            </span>
          </label>
          <Button
            type="submit"
            variant="danger"
            size="lg"
            fullWidth
            disabled={ocupado}
            data-testid="confirmar-recusa"
          >
            {TEXTOS_BALCAO.recusarPedido}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
