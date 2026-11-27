import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone =
  "neutral" | "warning" | "new" | "preparing" | "attention" | "delivered" | "late" | "call";

const TONES: Record<BadgeTone, string> = {
  neutral: "border border-line-strong bg-surface-2 text-fg",
  warning: "bg-warning text-on-warning",
  new: "bg-state-new text-on-state-new",
  preparing: "bg-state-prep text-on-state-prep",
  attention: "bg-state-attention text-on-state-attention",
  delivered: "bg-state-delivered text-on-state-delivered",
  late: "bg-state-late text-on-state-late",
  call: "bg-state-call text-on-state-call",
};

/** Selo com texto. A cor nunca vem sozinha: o estado sempre aparece escrito dentro do selo. */
export function Badge({
  tone = "neutral",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-control px-2.5 py-1 text-desc font-bold tracking-wide",
        TONES[tone],
        className,
      )}
      {...props}
    />
  );
}
