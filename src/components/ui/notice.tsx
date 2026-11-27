import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const TONES = {
  warning: "border-transparent bg-warning text-on-warning",
  danger: "border-danger bg-surface text-danger",
} as const;

/** Faixa de aviso (warning) ou mensagem de erro (danger). */
export function Notice({
  tone = "warning",
  className,
  ...props
}: ComponentProps<"div"> & { tone?: keyof typeof TONES }) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-control border-2 px-4 py-3 text-body font-bold",
        TONES[tone],
        className,
      )}
      {...props}
    />
  );
}
