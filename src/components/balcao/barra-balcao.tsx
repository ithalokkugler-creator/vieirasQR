"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { pausarPedidosAction } from "@/app/(painel)/(equipe)/balcao/actions";
import { MenuMais } from "@/components/painel/menu-mais";
import { SignOutButton } from "@/components/painel/sign-out-button";
import { ListIcon, PauseIcon, PlayIcon, VolumeIcon, VolumeOffIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { contadorDaBarra } from "@/lib/balcao/contador-barra";
import { TEXTOS_BALCAO } from "@/lib/balcao/mensagens";
import { activeHref, navItemsFor } from "@/lib/painel-nav";
import { useFolhas } from "./folhas-do-balcao";
import { useAcoes, useInfoDoBalcao, usePainelDoBalcao } from "./painel-contexto";
import { SeletorTema } from "./seletor-tema";
import { HoraAgora, useMinutosDeSilencio } from "./tique";

/**
 * Barra do topo do balcão (seção 6, S1): nome do restaurante, navegação, esgotados, pausar pedidos,
 * som, conexão, hora, tema e sair. Os controles viram só o ícone quando a tela é estreita, mas o nome
 * acessível continua inteiro (aria-label).
 */

const BOTAO =
  "inline-flex min-h-btn items-center gap-1.5 rounded-control border-2 border-line-strong bg-surface px-2 text-body font-bold text-fg hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 2xl:gap-2 2xl:px-2.5";

function BotaoDaBarra({
  className,
  children,
  ...props
}: ComponentProps<"button"> & { children: ReactNode }) {
  return (
    <button type="button" className={cn(BOTAO, className)} {...props}>
      {children}
    </button>
  );
}

export function BarraBalcao() {
  const { restaurantName, navegacao, navegacaoMais, usuario } = useInfoDoBalcao();
  const { snapshot, turno } = usePainelDoBalcao();
  const pathname = usePathname();
  const itensDaBarra = snapshot?.permissions
    ? navItemsFor(usuario.papel, {
        canManageMenu: snapshot.permissions.can_manage_menu,
        canManageTablesQr: snapshot.permissions.can_manage_tables_qr,
      })
    : navegacao;
  const atual = activeHref(pathname, itensDaBarra);
  const atualNoMais = activeHref(pathname, navegacaoMais);
  // Pedidos novos, chamados e faltas aparecem no selo do item "Pedidos" em QUALQUER tela (Cardápio, Mesas...).
  const contador = contadorDaBarra(
    snapshot?.orders.filter((o) => o.status === "pending").length ?? 0,
    snapshot?.service_calls.length ?? 0,
    snapshot?.missing_reports?.length ?? 0,
  );
  const timezone = snapshot?.restaurant.timezone ?? "America/Sao_Paulo";

  return (
    <header className="shrink-0 border-b-2 border-line bg-surface" data-testid="barra-balcao">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2">
        <p className="hidden text-item font-extrabold tracking-wide text-fg uppercase 2xl:block">
          {restaurantName}
        </p>

        <nav aria-label="Principal">
          <ul className="flex flex-wrap gap-1">
            {itensDaBarra.map((item) => (
              <li key={item.href}>
                {item.available ? (
                  <Link
                    href={item.href}
                    aria-current={item.href === atual ? "page" : undefined}
                    className={cn(
                      "inline-flex min-h-btn items-center gap-1.5 rounded-control px-2 text-body font-bold 2xl:gap-2 2xl:px-2.5",
                      item.href === atual
                        ? "bg-primary text-on-primary"
                        : "text-fg hover:bg-surface-2",
                    )}
                  >
                    {/* O nome acessível ("Pedidos 1 novo") sai do conteúdo, não de um aria-label: assim o
                        nome sempre começa pelo texto que se vê (WCAG 2.5.3) e o selo não é lido duas vezes. */}
                    <span>
                      {item.label}
                      {item.href === "/balcao" && contador ? (
                        <span className="sr-only">
                          {contador.rotulo.replace(/^Pedidos,\s*/, "")}
                        </span>
                      ) : null}
                    </span>
                    {item.href === "/balcao" && contador ? (
                      <span
                        aria-hidden="true"
                        data-testid="contador-pedidos"
                        className="min-w-6 rounded-full bg-state-new px-1.5 text-center text-desc text-on-state-new tabular-nums"
                      >
                        {contador.total}
                      </span>
                    ) : null}
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    title="Em breve"
                    className="inline-flex min-h-btn items-center rounded-control px-3 text-body font-bold text-muted"
                  >
                    {item.label}
                    <span className="sr-only 2xl:not-sr-only 2xl:ml-2 2xl:text-desc 2xl:font-normal">
                      em breve
                    </span>
                  </span>
                )}
              </li>
            ))}
            {navegacaoMais.length > 0 ? (
              <MenuMais itens={navegacaoMais} atual={atualNoMais} />
            ) : null}
          </ul>
        </nav>

        <div className="ml-auto flex flex-wrap items-center gap-1 2xl:gap-1.5">
          <HoraAgora
            timeZone={timezone}
            className="inline-flex min-h-btn min-w-0 items-center justify-center rounded-control bg-surface-2 px-2 text-item font-bold text-fg tabular-nums 2xl:min-w-[3.5rem] 2xl:px-2.5"
          />
          <span aria-hidden="true" className="hidden h-6 w-px bg-line 2xl:block" />
          <BotaoEsgotados />
          <BotaoPausa />
          {turno.iniciado ? <BotaoSom /> : null}
          <span aria-hidden="true" className="hidden h-6 w-px bg-line 2xl:block" />
          <IndicadorDeConexao />
          <SeletorTema />
          <p className="hidden text-body text-fg 2xl:block">
            Olá, <strong>{usuario.nome}</strong>
          </p>
          <SignOutButton />
        </div>
      </div>
    </header>
  );
}

function BotaoEsgotados() {
  const { snapshot } = usePainelDoBalcao();
  const { abrir } = useFolhas();
  const total = snapshot?.sold_out.length ?? 0;
  return (
    <BotaoDaBarra data-testid="abrir-esgotados" onClick={() => abrir("esgotados")}>
      {/* Abaixo de 2xl os ícones de Esgotados e de Pausar/Retomar saem (o texto fica): é o que garante uma linha só a 1280 px no pior caso do dia. */}
      <ListIcon className="hidden 2xl:block" />
      <span>Esgotados</span>
      <span
        className={cn(
          "min-w-6 rounded-full px-1.5 text-center text-desc tabular-nums",
          total > 0 ? "bg-danger text-on-danger" : "bg-surface-2 text-fg",
        )}
      >
        {total}
      </span>
    </BotaoDaBarra>
  );
}

function BotaoPausa() {
  const { snapshot } = usePainelDoBalcao();
  const { abrir } = useFolhas();
  const { executar, ocupado } = useAcoes();
  const pausado = snapshot?.restaurant.paused_until != null;

  return pausado ? (
    <BotaoDaBarra
      aria-label="Retomar pedidos"
      data-testid="retomar-pedidos"
      disabled={ocupado}
      className="border-primary bg-primary-soft text-on-primary-soft hover:bg-primary-soft"
      onClick={() => void executar(() => pausarPedidosAction({ minutos: 0 }))}
    >
      <PlayIcon className="hidden 2xl:block" />
      <span>Retomar</span>
    </BotaoDaBarra>
  ) : (
    <BotaoDaBarra
      aria-label="Pausar pedidos"
      data-testid="abrir-pausa"
      onClick={() => abrir("pausa")}
    >
      <PauseIcon className="hidden 2xl:block" />
      <span>Pausar</span>
    </BotaoDaBarra>
  );
}

function BotaoSom() {
  const { som } = usePainelDoBalcao();
  const { abrir } = useFolhas();
  const ligado = som.situacao === "ligado" && !som.silenciado;
  const minutos = useMinutosDeSilencio(som.silenciadoAteMs);

  return (
    <BotaoDaBarra aria-haspopup="dialog" data-testid="abrir-som" onClick={() => abrir("som")}>
      {ligado ? <VolumeIcon /> : <VolumeOffIcon />}
      <span data-testid="estado-som">
        Som
        {som.silenciado ? (
          <>
            <span className="sr-only 2xl:not-sr-only"> em silêncio</span>
            {/* Em tela estreita só "Som · 5 min": "volta em" fica só para o leitor de tela (a barra tem uma linha). */}
            <span className="font-normal">
              {" "}
              · <span className="sr-only 2xl:not-sr-only">volta em </span>
              {minutos <= 1 ? "1 min" : `${minutos} min`}
            </span>
          </>
        ) : (
          <span className="sr-only 2xl:not-sr-only">
            {som.situacao === "ligado" ? " ligado" : " desligado"}
          </span>
        )}
      </span>
    </BotaoDaBarra>
  );
}

export function IndicadorDeConexao({ className }: { className?: string }) {
  const { conexao, estado } = usePainelDoBalcao();
  const ok = conexao === "conectado" || conexao === "reconectado";
  const sem = conexao === "sem_conexao";
  return (
    <span
      data-testid="estado-conexao"
      data-conexao={conexao}
      className={cn(
        "inline-flex min-h-btn items-center gap-1.5 rounded-control px-2 text-body font-bold 2xl:gap-2 2xl:px-2.5",
        ok && "bg-primary-soft text-on-primary-soft",
        sem && "bg-danger text-on-danger",
        !ok && !sem && "bg-warning text-on-warning",
        className,
      )}
    >
      <span aria-hidden="true" className="size-3 rounded-full bg-current" />
      {ok
        ? TEXTOS_BALCAO.conectado
        : sem
          ? "Sem conexão"
          : estado.jaConectou
            ? TEXTOS_BALCAO.reconectando
            : "Conectando..."}
    </span>
  );
}
