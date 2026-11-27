import { cn } from "@/lib/cn";
import { Badge, type BadgeTone } from "./badge";

export type OrderTone = "new" | "preparing" | "attention" | "late";

export type OrderItem = { quantity: number; name: string };

export type OrderCardProps = {
  /** Número da mesa, em letra grande */
  table: string | number;
  tone: OrderTone;
  /** Há quanto tempo o pedido chegou, ex.: "há 4 min" */
  waitLabel: string;
  items: OrderItem[];
  selected?: boolean;
  className?: string;
};

const TONES: Record<OrderTone, { stripe: string; badge: BadgeTone; word: string; suffix: string }> =
  {
    new: { stripe: "bg-state-new", badge: "new", word: "NOVO", suffix: "" },
    preparing: { stripe: "bg-state-prep", badge: "preparing", word: "EM PREPARO", suffix: "" },
    attention: {
      stripe: "bg-state-attention",
      badge: "attention",
      word: "ATENÇÃO",
      suffix: " · atenção",
    },
    late: {
      stripe: "bg-state-late animate-stripe-pulse",
      badge: "late",
      word: "ATRASADO",
      suffix: " · ATRASADO",
    },
  };

/**
 * Cartão de pedido da fila do balcão (tela S1). A faixa lateral muda de cor com o estado e com
 * o tempo de espera, e a palavra do estado sempre aparece junto (a cor nunca vem sozinha).
 */
export function OrderCard({
  table,
  tone,
  waitLabel,
  items,
  selected = false,
  className,
}: OrderCardProps) {
  const t = TONES[tone];

  return (
    <article
      aria-label={`Mesa ${table}, ${t.word.toLowerCase()}, ${waitLabel}`}
      aria-current={selected || undefined}
      className={cn(
        "relative overflow-hidden rounded-card border-2 bg-surface py-3 pr-4 pl-6",
        selected ? "border-fg" : "border-line",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-2", t.stripe)} />

      <div className="flex items-center justify-between gap-3">
        <p className="text-table-sm text-fg tabular-nums">MESA {table}</p>
        <Badge tone={t.badge}>{t.word}</Badge>
      </div>
      <p className="text-desc font-bold text-muted tabular-nums">
        {waitLabel}
        {t.suffix}
      </p>

      <ul className="mt-2 space-y-0.5 text-body text-fg">
        {items.map((item) => (
          <li key={item.name}>
            <span className="font-bold tabular-nums">{item.quantity}×</span> {item.name}
          </li>
        ))}
      </ul>
    </article>
  );
}
