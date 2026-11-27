import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

type TextFieldProps = Omit<ComponentProps<"input">, "id"> & {
  /** Rótulo sempre visível (nunca só placeholder) */
  label: string;
  name: string;
  error?: string;
};

/** Campo de texto com rótulo visível, altura de 48 px e mensagem de erro ligada ao campo. */
export function TextField({ label, name, error, className, ...props }: TextFieldProps) {
  const id = `campo-${name}`;
  const errorId = `${id}-erro`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-body font-bold text-fg">
        {label}
      </label>
      <input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cn(
          "block min-h-btn w-full rounded-control border-2 bg-surface px-4 text-body text-fg",
          error ? "border-danger" : "border-line-strong",
          className,
        )}
        {...props}
      />
      {error && (
        <p id={errorId} className="text-desc font-bold text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
