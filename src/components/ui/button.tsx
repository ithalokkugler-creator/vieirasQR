import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "secondary" | "danger";
export type ButtonSize = "md" | "lg" | "xl" | "icon";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-primary text-on-primary hover:brightness-95 active:brightness-90",
  secondary: "border-line-strong bg-surface text-fg hover:bg-surface-2 active:bg-surface-2",
  danger: "border-transparent bg-danger text-on-danger hover:brightness-95 active:brightness-90",
};

/** md = 48 px (comum), lg = 56 px (principal do cliente), xl = 64 px (principal do balcão), icon = 48 x 48 (− e +). */
const SIZES: Record<ButtonSize, string> = {
  md: "min-h-btn px-5 text-body",
  lg: "min-h-btn-lg px-6 text-body",
  xl: "min-h-btn-xl px-8 text-item",
  icon: "size-btn p-0 text-item",
};

type ButtonStyleOptions = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
};

/** Classes do botão, para aplicar também em links (<Link className={buttonClasses()}>). */
export function buttonClasses({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className,
}: ButtonStyleOptions = {}): string {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-control border-2 font-bold select-none",
    "transition-[background-color,filter] duration-150 disabled:cursor-not-allowed disabled:opacity-50",
    VARIANTS[variant],
    SIZES[size],
    fullWidth && "w-full",
    className,
  );
}

export type ButtonProps = ComponentProps<"button"> & Omit<ButtonStyleOptions, "className">;

export function Button({
  variant,
  size,
  fullWidth,
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, fullWidth, className })}
      {...props}
    />
  );
}
