"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { falhaInterna, type ResultadoAcao } from "@/lib/balcao/acoes";
import type { CategoriaDoBalcao } from "@/lib/balcao/catalogo";
import type { PanelSnapshot } from "@/lib/balcao/contratos";
import { parseInstante } from "@/lib/balcao/relogio";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { RelogioReativo } from "@/lib/balcao/relogio-reativo";
import { usePainel, type Painel } from "@/lib/balcao/use-painel";
import { aplicarTemaGuardado } from "./seletor-tema";
import type { NavItem } from "@/lib/painel-nav";

/**
 * Provedor do painel do balcão: UM `usePainel` para as telas S0 a S3, no layout de /balcao. Navegar
 * entre Pedidos, Mesas e Histórico não desliga o som, o batimento nem a conexão, e o turno iniciado
 * vale para todas.
 *
 * Quatro contextos separados, para uma mudança não redesenhar quem não depende dela:
 *   InfoContext     fixo na vida da página (restaurante, usuário, navegação, cardápio)
 *   PainelContext   o hook (retrato, conexão, som...): muda a cada retrato novo
 *   RelogioContext  fixo: o tique de 1 s vive aqui, fora do hook (veja tique.tsx)
 *   AcoesContext    ações, aviso e "turno liberado"
 */

export type InfoDoBalcao = {
  restaurantId: string;
  restaurantName: string;
  usuario: { nome: string; papel: "owner" | "staff"; rotuloDoPapel: string };
  navegacao: NavItem[];
  /** menu "Mais" da barra (só o dono tem itens: Mesas e QR, Funcionamento) */
  navegacaoMais: NavItem[];
  categorias: CategoriaDoBalcao[];
  supabaseUrl: string | undefined;
};

const InfoContext = createContext<InfoDoBalcao | null>(null);
const PainelContext = createContext<Painel | null>(null);
const RelogioContext = createContext<{
  relogio: RelogioReativo;
  /** "agora" da primeira renderização (server_time do retrato do servidor): igual no servidor e na hidratação */
  agoraInicialMs: number | null;
} | null>(null);

function obrigatorio<T>(valor: T | null, nome: string): T {
  if (valor === null) throw new Error(`${nome} fora do PainelProvider`);
  return valor;
}

export const useInfoDoBalcao = () => obrigatorio(useContext(InfoContext), "useInfoDoBalcao");
export const usePainelDoBalcao = () => obrigatorio(useContext(PainelContext), "usePainelDoBalcao");
export const useRelogioDoBalcao = () =>
  obrigatorio(useContext(RelogioContext), "useRelogioDoBalcao");

// ---------------------------------------------------------------------------------------
// Ações e aviso
// ---------------------------------------------------------------------------------------
export type AcaoDoAviso = { rotulo: string; executar: () => void };

export type Aviso = {
  id: number;
  texto: string;
  tipo: "ok" | "erro";
  acao?: AcaoDoAviso;
};

export type OpcoesExecutar = {
  /** não trava os botões nem mostra aviso (ex.: marcar como visto ao abrir um pedido) */
  silencioso?: boolean;
  /** não mostra o aviso de sucesso nem o de recusa (a tela mostra do jeito dela) */
  semAviso?: boolean;
};

export type Acoes = {
  /**
   * Roda uma Server Action: trava os botões enquanto espera, mostra a mensagem pronta que ela devolve,
   * manda para /entrar se a sessão acabou e relê o painel (a tela reflete na hora). Nunca lança.
   */
  executar<D>(
    acao: () => Promise<ResultadoAcao<D>>,
    opcoes?: OpcoesExecutar,
  ): Promise<ResultadoAcao<D>>;
  avisar(texto: string, tipo?: Aviso["tipo"], acao?: AcaoDoAviso): void;
  limparAviso(): void;
  ocupado: boolean;
  aviso: Aviso | null;
  /** S0 respondida: as telas do balcão aparecem */
  liberado: boolean;
  liberar(): void;
  /**
   * "Só editar o cardápio (sem receber pedidos)": libera as telas SEM iniciar o turno. Nenhum batimento
   * (o cardápio do cliente não passa a aceitar pedidos por causa deste computador), nenhum som e nenhuma
   * tela acesa. Quem já tem turno em outro computador segue recebendo normalmente.
   */
  modoEdicao: boolean;
  entrarNoModoEdicao(): void;
  /** Volta à S0 para iniciar o turno de verdade (o botão "Iniciar turno" da faixa do modo edição). */
  voltarParaIniciarTurno(): void;
  encerrarTurno(): void;
};

const AcoesContext = createContext<Acoes | null>(null);
export const useAcoes = () => obrigatorio(useContext(AcoesContext), "useAcoes");

// ---------------------------------------------------------------------------------------
// Provedor
// ---------------------------------------------------------------------------------------
export function PainelProvider({
  info,
  snapshotInicial,
  children,
}: {
  info: InfoDoBalcao;
  snapshotInicial: PanelSnapshot | null;
  children: ReactNode;
}) {
  const painel = usePainel({
    restaurantId: info.restaurantId,
    snapshotInicial,
    papel: info.usuario.papel,
  });
  useEffect(() => aplicarTemaGuardado(), []);
  const [agoraInicialMs] = useState<number | null>(() =>
    snapshotInicial ? parseInstante(snapshotInicial.server_time) : null,
  );
  const relogioValor = useMemo(
    () => ({ relogio: painel.relogio, agoraInicialMs }),
    [painel.relogio, agoraInicialMs],
  );

  return (
    <InfoContext.Provider value={info}>
      <RelogioContext.Provider value={relogioValor}>
        <PainelContext.Provider value={painel}>
          <AcoesProvider>{children}</AcoesProvider>
        </PainelContext.Provider>
      </RelogioContext.Provider>
    </InfoContext.Provider>
  );
}

/** A sessão do navegador ainda existe? (Em dúvida, sim: só a ausência clara manda para o login.) */
async function sessaoAindaValida(): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseBrowserClient().auth.getSession();
    return error ? true : data.session !== null;
  } catch {
    return true;
  }
}

const AVISO_OK_MS = 7_000;
const AVISO_ERRO_MS = 12_000;

function AcoesProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { usuario } = useInfoDoBalcao();
  const ehDono = usuario.papel === "owner";
  const painel = usePainelDoBalcao();
  const [ocupadas, setOcupadas] = useState(0);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [liberado, setLiberado] = useState(ehDono);
  const [modoEdicao, setModoEdicao] = useState(false);
  const proximoId = useRef(0);
  const timerAviso = useRef<ReturnType<typeof setTimeout> | null>(null);
  const painelRef = useRef(painel);
  useEffect(() => {
    painelRef.current = painel;
  });

  useEffect(
    () => () => {
      if (timerAviso.current) clearTimeout(timerAviso.current);
    },
    [],
  );

  // A sessão acabou (outro aparelho saiu, token inválido): de volta ao login.
  const sessaoEncerrada = painel.estado.sessaoEncerrada;
  useEffect(() => {
    if (sessaoEncerrada) router.replace("/entrar?next=/balcao");
  }, [sessaoEncerrada, router]);

  const limparAviso = useCallback(() => {
    if (timerAviso.current) {
      clearTimeout(timerAviso.current);
      timerAviso.current = null;
    }
    setAviso(null);
  }, []);

  const avisar = useCallback((texto: string, tipo: Aviso["tipo"] = "ok", acao?: AcaoDoAviso) => {
    proximoId.current += 1;
    setAviso({ id: proximoId.current, texto, tipo, acao });
    if (timerAviso.current) clearTimeout(timerAviso.current);
    timerAviso.current = setTimeout(
      () => setAviso(null),
      tipo === "erro" ? AVISO_ERRO_MS : AVISO_OK_MS,
    );
  }, []);

  const executar = useCallback(
    async <D,>(
      acao: () => Promise<ResultadoAcao<D>>,
      opcoes: OpcoesExecutar = {},
    ): Promise<ResultadoAcao<D>> => {
      if (!opcoes.silencioso) setOcupadas((n) => n + 1);
      try {
        let resultado: ResultadoAcao<D>;
        try {
          resultado = await acao();
        } catch {
          // A própria chamada ao servidor falhou (a rede caiu no meio, ou a sessão acabou e o servidor
          // respondeu com a página de login em vez da ação): mensagem geral, sem detalhe. Se foi a
          // sessão, o painel vai para /entrar.
          resultado = falhaInterna() as ResultadoAcao<D>;
          void sessaoAindaValida().then((valida) => {
            if (!valida) router.push("/entrar?next=/balcao");
          });
        }
        if (!opcoes.silencioso && !opcoes.semAviso && resultado.mensagem) {
          avisar(resultado.mensagem, resultado.ok ? "ok" : "erro");
        }
        if (!resultado.ok && resultado.sessaoEncerrada) router.push("/entrar?next=/balcao");
        // A tela reflete na hora, sem esperar o aviso do canal nem a rebusca de 20 s.
        await painelRef.current.rebuscar("acao");
        if (!resultado.ok && "rebuscar" in resultado && resultado.rebuscar) router.refresh();
        return resultado;
      } finally {
        if (!opcoes.silencioso) setOcupadas((n) => n - 1);
      }
    },
    [avisar, router],
  );

  const liberar = useCallback(() => {
    setModoEdicao(false);
    setLiberado(true);
  }, []);
  const entrarNoModoEdicao = useCallback(() => {
    // De propósito não chama turno.iniciar(): é isso que garante "nenhum batimento".
    setModoEdicao(true);
    setLiberado(true);
  }, []);
  const voltarParaIniciarTurno = useCallback(() => {
    setModoEdicao(false);
    setLiberado(false);
  }, []);
  const encerrarTurno = useCallback(() => {
    painelRef.current.turno.encerrar();
    if (!ehDono) {
      setModoEdicao(false);
      setLiberado(false);
    }
  }, [ehDono]);

  const valor = useMemo<Acoes>(
    () => ({
      executar,
      avisar,
      limparAviso,
      ocupado: ocupadas > 0,
      aviso,
      liberado,
      liberar,
      modoEdicao,
      entrarNoModoEdicao,
      voltarParaIniciarTurno,
      encerrarTurno,
    }),
    [
      executar,
      avisar,
      limparAviso,
      ocupadas,
      aviso,
      liberado,
      liberar,
      modoEdicao,
      entrarNoModoEdicao,
      voltarParaIniciarTurno,
      encerrarTurno,
    ],
  );

  return <AcoesContext.Provider value={valor}>{children}</AcoesContext.Provider>;
}

// ---------------------------------------------------------------------------------------
// Seleção do relógio: o "há N min" sem redesenhar a tela
// ---------------------------------------------------------------------------------------
/**
 * Lê um valor SIMPLES (número, texto, booleano) calculado a partir do "agora" do servidor e do
 * relógio monotônico. O componente que chama só se redesenha quando esse valor muda. No servidor e
 * na hidratação vale `agoraInicialMs` (o mesmo nos dois lados, sem diferença de texto).
 */
export function useRelogioSelecao<T extends string | number | boolean | null>(
  seletor: (agoraMs: number | null, monoMs: number) => T,
): T {
  const { relogio, agoraInicialMs } = useRelogioDoBalcao();
  return useSyncExternalStore(
    relogio.subscribe,
    () => seletor(relogio.agoraMs(), relogio.monoMs()),
    () => seletor(agoraInicialMs, 0),
  );
}
