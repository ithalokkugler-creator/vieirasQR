import { CategoryIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

type DrinkPhotoProps = {
  /** Foto da bebida (miniatura no cartão, cheia na folha). Nula: vale o ícone da categoria. */
  src: string | null;
  icon: string | null;
  /** Lado da caixa em px (a foto é quadrada no cartão) ou "4:3" na folha de detalhes. */
  variant: "card" | "sheet" | "line";
  priority?: boolean;
  className?: string;
};

/**
 * A foto da bebida, sempre numa caixa de tamanho fixo (a página não pula quando a foto chega).
 *
 * A imagem vem direto do Supabase Storage numa tag <img> comum, com largura e altura declaradas,
 * carregamento sob demanda e decodificação fora da thread principal: as duas versões (miniatura de
 * 320 px e cheia de 960 px) já são gravadas no tamanho certo no envio, então não há motivo para a
 * otimização de imagens da Vercel (paga por uso). Sem foto: ícone da categoria sobre --surface-2.
 * Nenhum texto fica sobre a foto (preparação, 9.2).
 */
export function DrinkPhoto({ src, icon, variant, priority = false, className }: DrinkPhotoProps) {
  const box =
    variant === "card"
      ? "size-photo rounded-control"
      : variant === "line"
        ? "size-photo-sm rounded-control"
        : "aspect-[4/3] w-full";
  const dimensions =
    variant === "card"
      ? { width: 104, height: 104 }
      : variant === "line"
        ? { width: 72, height: 72 }
        : { width: 640, height: 480 };

  return (
    <div
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden bg-surface-2 text-muted",
        box,
        className,
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- ver o comentário do componente: sem o otimizador de imagens pago
        <img
          src={src}
          alt=""
          {...dimensions}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <CategoryIcon
          category={icon}
          width={variant === "sheet" ? "5rem" : variant === "line" ? "2rem" : "2.5rem"}
          height={variant === "sheet" ? "5rem" : variant === "line" ? "2rem" : "2.5rem"}
        />
      )}
    </div>
  );
}
