/**
 * Tela acesa: Screen Wake Lock API (seção 11.4). O navegador solta o bloqueio sozinho sempre que a
 * aba some da frente, então ele é pedido de novo cada vez que a aba volta a ficar visível. Sem
 * suporte (navegador antigo, Firefox em alguns sistemas), só informa: a tela mostra "Este navegador
 * não consegue manter a tela acesa" e a pessoa ajusta o descanso de tela do computador.
 *
 * Uma falha ao pedir (bateria fraca, política do sistema, aba escondida) não é definitiva: fica em
 * "erro" e a próxima volta de visibilidade tenta de novo.
 */

export type SentinelaLike = {
  released?: boolean;
  release(): Promise<void>;
  addEventListener(tipo: "release", fn: () => void): void;
};

export type NavegadorLike = {
  wakeLock?: { request(tipo: "screen"): Promise<SentinelaLike> };
};

export type DocumentoLike = {
  readonly visibilityState: string;
  addEventListener(tipo: "visibilitychange", fn: () => void): void;
  removeEventListener(tipo: "visibilitychange", fn: () => void): void;
};

export type SituacaoTelaAcesa = "inativo" | "ativo" | "sem_suporte" | "erro";

export type EstadoTelaAcesa = {
  situacao: SituacaoTelaAcesa;
  /** Quantas vezes pedimos o bloqueio ao navegador (para testes e diagnóstico). */
  pedidos: number;
};

export type TelaAcesa = {
  getEstado(): EstadoTelaAcesa;
  subscribe(ouvinte: () => void): () => void;
  /** Liga (no clique de "Iniciar turno"). Devolve true se o bloqueio foi concedido. */
  ativar(): Promise<boolean>;
  desativar(): Promise<void>;
};

export function criarTelaAcesa(
  navegador: NavegadorLike | undefined,
  documento: DocumentoLike | undefined,
): TelaAcesa {
  let desejada = false;
  let sentinela: SentinelaLike | null = null;
  let pedindo: Promise<boolean> | null = null;
  let estado: EstadoTelaAcesa = {
    situacao: navegador?.wakeLock ? "inativo" : "sem_suporte",
    pedidos: 0,
  };
  const ouvintes = new Set<() => void>();

  function mudar(parcial: Partial<EstadoTelaAcesa>): void {
    const proximo = { ...estado, ...parcial };
    if (proximo.situacao === estado.situacao && proximo.pedidos === estado.pedidos) return;
    estado = proximo;
    for (const ouvinte of [...ouvintes]) ouvinte();
  }

  const visivel = () => (documento ? documento.visibilityState !== "hidden" : true);

  function pedir(): Promise<boolean> {
    if (!navegador?.wakeLock) {
      mudar({ situacao: "sem_suporte" });
      return Promise.resolve(false);
    }
    if (pedindo) return pedindo;
    mudar({ pedidos: estado.pedidos + 1 });
    pedindo = navegador.wakeLock
      .request("screen")
      .then((nova) => {
        if (!desejada) {
          void nova.release().catch(() => {});
          mudar({ situacao: "inativo" });
          return false;
        }
        sentinela = nova;
        nova.addEventListener("release", () => {
          if (sentinela === nova) sentinela = null;
          if (desejada) mudar({ situacao: "inativo" }); // a aba saiu da frente: volta ao ficar visível
        });
        mudar({ situacao: "ativo" });
        return true;
      })
      .catch(() => {
        sentinela = null;
        mudar({ situacao: "erro" });
        return false;
      })
      .finally(() => {
        pedindo = null;
      });
    return pedindo;
  }

  const aoMudarVisibilidade = () => {
    if (desejada && visivel() && !sentinela && !pedindo) void pedir();
  };

  return {
    getEstado: () => estado,
    subscribe(ouvinte) {
      ouvintes.add(ouvinte);
      return () => ouvintes.delete(ouvinte);
    },
    async ativar() {
      if (!desejada) {
        desejada = true;
        documento?.addEventListener("visibilitychange", aoMudarVisibilidade);
      }
      if (sentinela && !sentinela.released) return true;
      return pedir();
    },
    async desativar() {
      desejada = false;
      documento?.removeEventListener("visibilitychange", aoMudarVisibilidade);
      const atual = sentinela;
      sentinela = null;
      if (atual) await atual.release().catch(() => {});
      mudar({ situacao: estado.situacao === "sem_suporte" ? "sem_suporte" : "inativo" });
    },
  };
}
