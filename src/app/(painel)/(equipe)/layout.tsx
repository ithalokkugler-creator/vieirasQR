import type { ReactNode } from "react";
import { Suspense } from "react";
import { CascaBalcao } from "@/components/balcao/casca-balcao";
import { PainelProvider } from "@/components/balcao/painel-contexto";
import { canAccessMenu, canAccessTablesQr } from "@/lib/auth/access";
import { requireStaff } from "@/lib/auth/session";
import { catalogoDoBalcao } from "@/lib/balcao/catalogo";
import { lerRetratoDoPainel } from "@/lib/balcao/servidor";
import { getPublicEnv } from "@/lib/env";
import { getMenu } from "@/lib/pedidos/cardapio";
import { maisItemsFor, navItemsFor, ROLE_LABELS } from "@/lib/painel-nav";

/**
 * Casca de TODAS as telas da equipe que dividem o turno: o balcão (S0 a S3, em /balcao) e a gestão do
 * cardápio, das mesas e do funcionamento (em /gestao). É um grupo de rotas, `(equipe)`: não aparece
 * no endereço. O provedor mora aqui, no layout, para o turno, o som, o batimento e a conexão
 * atravessarem a navegação entre Pedidos, Mesas, Cardápio e Histórico sem reiniciar. Se a gestão
 * ficasse fora desta casca, abrir o Cardápio pararia o turno e o celular do cliente passaria a dizer
 * "peça direto com o atendente".
 *
 * Lê a sessão e o banco, então só em tempo de requisição, atrás do Suspense (Cache Components).
 */

/**
 * Tela autenticada e em tempo real: sessão (cookies) e retrato do painel nunca cabem numa casca
 * estática, então o Next não consegue validar navegação instantânea para estes segmentos e, em
 * `next dev`, mostra o selo "1 issue" (Could not validate that a segment ... has instant navigation).
 * Sair da validação (`instant = false`) é o indicado pela documentação para esse caso: a navegação
 * continua funcionando, só não há o aviso. Vale também para cada página do grupo (cada uma exporta
 * o mesmo `instant = false`): Pedidos, Mesas, Histórico, Cardápio, Mesas e QR e Funcionamento.
 */
export const instant = false;

export default function EquipeLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<CascaEsqueleto />}>
      <EquipeDados>{children}</EquipeDados>
    </Suspense>
  );
}

async function EquipeDados({ children }: { children: ReactNode }) {
  const session = await requireStaff();
  const { profile, restaurant } = session;
  const perms = {
    canManageMenu: canAccessMenu(session),
    canManageTablesQr: canAccessTablesQr(session),
  };
  // Primeira renderização: o retrato do painel lido no servidor com o cliente do USUÁRIO (nunca a
  // chave secret), mais o cardápio em cache (Lançar pedido e Esgotados). Falhar em qualquer um não
  // derruba a tela: o navegador refaz a leitura e a casca mostra "Tentar de novo" se também falhar.
  const [snapshotInicial, menu] = await Promise.all([
    lerRetratoDoPainel(),
    getMenu(restaurant.id).catch(() => null),
  ]);
  const { supabaseUrl } = getPublicEnv();

  return (
    <PainelProvider
      snapshotInicial={snapshotInicial}
      info={{
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        usuario: {
          nome: profile.full_name,
          papel: profile.role,
          rotuloDoPapel: ROLE_LABELS[profile.role],
        },
        navegacao: navItemsFor(profile.role, perms),
        navegacaoMais: maisItemsFor(profile.role),
        categorias: catalogoDoBalcao(menu, supabaseUrl),
        supabaseUrl,
      }}
    >
      <CascaBalcao>{children}</CascaBalcao>
    </PainelProvider>
  );
}

function CascaEsqueleto() {
  return (
    <div aria-hidden="true" className="flex h-dvh flex-col">
      <div className="h-[4.25rem] shrink-0 border-b-2 border-line bg-surface" />
      <div className="flex-1 animate-pulse bg-surface-2/40" />
    </div>
  );
}
