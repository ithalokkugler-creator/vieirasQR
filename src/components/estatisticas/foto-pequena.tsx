import { cn } from "@/lib/cn";

/** A foto pequena da bebida nas listas das estatísticas; sem foto, um quadrado neutro com a inicial. */
export function FotoPequena({
  url,
  nome,
  className,
}: {
  url: string | null;
  nome: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-10 shrink-0 place-items-center overflow-hidden rounded-control bg-surface-2 text-desc font-bold text-muted",
        className,
      )}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- mesma escolha do cardápio: sem o otimizador de imagens pago
        <img
          src={url}
          alt=""
          width={40}
          height={40}
          loading="lazy"
          className="size-full object-cover"
        />
      ) : (
        nome.trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}
