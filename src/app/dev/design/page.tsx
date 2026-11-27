import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BellIcon, CheckIcon, PlusIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { OrderCard } from "@/components/ui/order-card";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { ThemeSwitch } from "@/components/ui/theme-switch";
import { TOKEN_GROUPS, type ColorToken } from "@/lib/design-tokens";
import { formatBRL } from "@/lib/format";
import { DrinkCardDemo } from "./drink-card-demo";

export const metadata: Metadata = {
  title: "Design system",
  robots: { index: false, follow: false },
};

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-category text-fg">{title}</h2>
        {hint && <p className="text-desc text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function SwatchRow({ token }: { token: ColorToken }) {
  return (
    <li className="flex items-center gap-3 rounded-control border border-line bg-surface p-2">
      <span
        aria-hidden="true"
        className="grid size-14 shrink-0 place-items-center rounded-control border border-line-strong text-item"
        style={{
          backgroundColor: `var(${token.cssVar})`,
          color: token.textOn ? `var(${token.textOn})` : undefined,
        }}
      >
        {token.textOn ? "Aa" : ""}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-desc font-bold text-fg">
          <code>{token.cssVar}</code>
          <span className="font-normal text-muted"> · {token.utility}</span>
        </p>
        <p className="text-desc text-muted">{token.usage}</p>
        <p className="text-desc text-fg tabular-nums">
          claro <code>{token.light}</code> · escuro <code>{token.dark}</code>
        </p>
      </div>
    </li>
  );
}

const TYPE_SCALE = [
  {
    token: "text-category",
    spec: "24 px · 800 · 1,2",
    sample: "Cervejas",
    className: "text-category",
  },
  {
    token: "text-item",
    spec: "20 px · 700 · 1,25",
    sample: "Heineken long neck",
    className: "text-item",
  },
  {
    token: "text-item + tabular-nums",
    spec: "preço, 20 px · 700",
    sample: formatBRL(123456),
    className: "text-item tabular-nums",
  },
  {
    token: "text-body",
    spec: "18 px · 400 / 700 · 1,45",
    sample: "Escolha suas bebidas e toque em “Adicionar”. A gente leva até você.",
    className: "text-body",
  },
  {
    token: "text-desc",
    spec: "16 px · 400 · 1,4 (menor texto)",
    sample: "330 ml, bem gelada",
    className: "text-desc",
  },
  { token: "text-table", spec: "painel: 32 px · 800", sample: "MESA 12", className: "text-table" },
  {
    token: "text-table-sm",
    spec: "painel: 28 px · 800",
    sample: "MESA 7",
    className: "text-table-sm",
  },
];

export default function DesignPage() {
  return (
    <main className="mx-auto max-w-5xl space-y-12 px-4 py-8">
      <header className="space-y-4">
        <h1 className="text-table text-fg">Design system do VieirasQR</h1>
        <p className="max-w-prose text-body text-muted">
          Vitrine para conferir cores, letras, medidas e componentes nos dois temas. Só existe em
          desenvolvimento: em produção este endereço responde 404.
        </p>
        <ThemeSwitch />
        <p className="text-desc text-muted">
          “Seguir o sistema” é o que o cardápio do cliente faz sempre. Claro e Escuro simulam a
          escolha manual do painel do balcão (atributo <code>data-theme</code> no html).
        </p>
      </header>

      <Section
        title="Paleta"
        hint="A amostra mostra a cor do tema atual; os hex dos dois temas estão ao lado. “Aa” é o texto que vai por cima."
      >
        <div className="space-y-8">
          {TOKEN_GROUPS.map((group) => (
            <div key={group.title} className="space-y-3">
              <h3 className="text-item text-fg">{group.title}</h3>
              <ul className="grid gap-3 md:grid-cols-2">
                {group.tokens.map((token) => (
                  <SwatchRow key={token.cssVar} token={token} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Escala tipográfica"
        hint="Atkinson Hyperlegible Next. Tudo em rem; o zoom nunca é bloqueado."
      >
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {TYPE_SCALE.map((row) => (
            <li key={row.token} className="grid gap-1 p-4 md:grid-cols-[14rem_1fr] md:gap-6">
              <p className="text-desc text-muted">
                <code>{row.token}</code>
                <br />
                {row.spec}
              </p>
              <p className={`${row.className} text-fg`}>{row.sample}</p>
            </li>
          ))}
          <li className="grid gap-1 p-4 md:grid-cols-[14rem_1fr] md:gap-6">
            <p className="text-desc text-muted">Letras que se confundem</p>
            <p className="text-item text-fg">1 l I 0 O · R$ 10,00 · R$ 11,11</p>
          </li>
          <li className="grid gap-1 p-4 md:grid-cols-[14rem_1fr] md:gap-6">
            <p className="text-desc text-muted">
              <code>tabular-nums</code> (relógios e tempos)
            </p>
            <p className="text-item text-fg tabular-nums">
              <span className="block">há 11 min · 21:11</span>
              <span className="block">há 00 min · 20:00</span>
            </p>
          </li>
        </ul>
      </Section>

      <Section
        title="Botões e medidas"
        hint="Alturas em rem: 48 px, 56 px e 64 px com a letra no tamanho padrão."
      >
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3 rounded-card border border-line bg-surface p-4">
            <p className="text-desc text-muted">
              Botão principal do cliente, 56 px (<code>size=&quot;lg&quot;</code>)
            </p>
            <Button size="lg" fullWidth>
              Enviar pedido
            </Button>
            <p className="text-desc text-muted">
              Botão comum, 48 px (<code>size=&quot;md&quot;</code>)
            </p>
            <div className="flex flex-wrap gap-3">
              <Button>
                <PlusIcon width="1.25rem" height="1.25rem" />
                Adicionar
              </Button>
              <Button variant="secondary">
                <BellIcon width="1.25rem" height="1.25rem" />
                Chamar atendente
              </Button>
              <Button variant="danger">Cancelar pedido</Button>
              <Button disabled>Desativado</Button>
            </div>
          </div>

          <div className="space-y-3 rounded-card border border-line bg-surface p-4">
            <p className="text-desc text-muted">Botões − e + , 48 × 48 px, 8 px de distância</p>
            <QuantityStepper value={2} label="Chope Brahma" />
            <p className="text-desc text-muted">
              Botão principal do balcão, 64 px (<code>size=&quot;xl&quot;</code>)
            </p>
            <Button size="xl" fullWidth>
              COMEÇAR PREPARO
            </Button>
            <Button size="xl" variant="secondary" fullWidth>
              MARCAR COMO ENTREGUE
            </Button>
            <p className="text-desc text-muted">Selos</p>
            <div className="flex flex-wrap gap-2">
              <Badge>+18</Badge>
              <Badge tone="warning">Observação</Badge>
              <Badge tone="new">NOVO</Badge>
              <Badge tone="preparing">EM PREPARO</Badge>
              <Badge tone="attention">ATENÇÃO</Badge>
              <Badge tone="delivered">ENTREGUE</Badge>
              <Badge tone="late">ATRASADO</Badge>
              <Badge tone="call">CHAMANDO ATENDENTE</Badge>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-card border border-line bg-surface p-4">
          <Notice>Happy hour até 19h</Notice>
          <Notice tone="danger">
            Não foi possível enviar o pedido. Confira a internet e tente de novo.
          </Notice>
          <p className="text-desc text-muted">
            Raios: cartões 14 px (<code>rounded-card</code>), botões 12 px (
            <code>rounded-control</code>). Fotos: 104 px no cartão (<code>size-photo</code>) e 72 px
            no balcão (<code>size-photo-sm</code>).
          </p>
        </div>
      </Section>

      <Section
        title="Cartão de bebida (C1)"
        hint="Normal, adicionado (com contador) e esgotado. Toque nos botões: é interativo."
      >
        <DrinkCardDemo />
      </Section>

      <Section
        title="Cartões de pedido do balcão (S1)"
        hint="Faixa lateral e palavra mudam com o estado e o tempo de espera. Atrasado pulsa (parado com movimento reduzido)."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <OrderCard
            table={12}
            tone="new"
            waitLabel="há 1 min"
            items={[
              { quantity: 2, name: "Chope Brahma" },
              { quantity: 1, name: "Coca-Cola lata" },
            ]}
            selected
          />
          <OrderCard
            table={7}
            tone="preparing"
            waitLabel="há 2 min"
            items={[{ quantity: 3, name: "Heineken" }]}
          />
          <OrderCard
            table={4}
            tone="attention"
            waitLabel="há 4 min"
            items={[{ quantity: 1, name: "Caipirinha limão" }]}
          />
          <OrderCard
            table={9}
            tone="late"
            waitLabel="há 7 min"
            items={[
              { quantity: 2, name: "Original 600 ml" },
              { quantity: 1, name: "Água sem gás" },
            ]}
          />
        </div>
      </Section>

      <Section
        title="Movimento"
        hint="Só CSS. Com prefers-reduced-motion tudo para: o anel fica fixo e o traço já aparece desenhado."
      >
        <div className="flex flex-wrap items-center gap-8 rounded-card border border-line bg-surface p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-16 animate-ring-pulse place-items-center rounded-full bg-surface-2 text-table-sm text-fg ring-3 ring-state-new">
              12
            </span>
            <p className="text-desc text-muted">Mesa com pedido novo: anel, ciclo de 1,2 s</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="grid size-16 place-items-center rounded-full bg-primary text-on-primary">
              <CheckIcon width="2.25rem" height="2.25rem" className="animate-draw-check" />
            </span>
            <p className="text-desc text-muted">
              Pedido enviado: o traço se desenha uma vez (400 ms)
            </p>
          </div>
        </div>
      </Section>
    </main>
  );
}
