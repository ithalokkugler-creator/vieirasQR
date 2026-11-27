import type { ComponentProps, JSX } from "react";

/**
 * Ícones em SVG com currentColor: herdam a cor do texto nos dois temas.
 * Decorativos por padrão (aria-hidden); o rótulo acessível fica no botão ou no texto ao lado.
 */
type IconProps = ComponentProps<"svg">;

function Icon({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1.5rem"
      height="1.5rem"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

export function MinusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
    </Icon>
  );
}

/** O traço se desenha uma vez (animate-draw-check); pathLength=1 permite animar com dasharray 1. */
export function CheckIcon({ className, ...props }: IconProps) {
  return (
    <Icon {...props}>
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={0}
        className={className}
      />
    </Icon>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9Z" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </Icon>
  );
}

/** Copo, usado como foto provisória quando a bebida ainda não tem imagem. */
export function GlassIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M7 3h10l-1.2 15.2a2 2 0 0 1-2 1.8h-3.6a2 2 0 0 1-2-1.8L7 3Z" />
      <path d="M7.6 9h8.8" />
      <path d="M9 21h6" />
    </Icon>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M15 5l-7 7 7 7" />
    </Icon>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 5l7 7-7 7" />
    </Icon>
  );
}

// ---------------------------------------------------------------------------------------
// Ícones do painel do balcão
// ---------------------------------------------------------------------------------------
export function VolumeIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
      <path d="M15.5 9a4 4 0 0 1 0 6" />
      <path d="M18 6.5a7.5 7.5 0 0 1 0 11" />
    </Icon>
  );
}

export function VolumeOffIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    </Icon>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8.5 5v14M15.5 5v14" />
    </Icon>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
    </Icon>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
    </Icon>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </Icon>
  );
}

export function ListIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12" />
      <path d="M3.5 6.5h.01M3.5 12h.01M3.5 17.5h.01" />
    </Icon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </Icon>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  );
}

/** Planta do salão (o espaço reservado): quatro cômodos em linha simples. */
export function MapIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M3.5 5.5h17v13h-17v-13Z" />
      <path d="M3.5 11h7.5v7.5M11 5.5v5.5M15 11h5.5" />
    </Icon>
  );
}

export function FullscreenIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2} {...props}>
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </Icon>
  );
}

// ---------------------------------------------------------------------------------------
// Ícones de categoria: ocupam o lugar da foto enquanto a bebida não tem foto (preparação, 13.2).
// ---------------------------------------------------------------------------------------
function BottleIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M10 2.5h4V7l1.5 3v10.5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V10L10 7V2.5Z" />
      <path d="M8.5 14h7" />
    </Icon>
  );
}

function MugIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M4.5 7h11v12.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V7Z" />
      <path d="M4.5 7a2.5 2.5 0 0 1 2.5-2.5h6A2.5 2.5 0 0 1 15.5 7" />
      <path d="M15.5 10h2a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-2" />
    </Icon>
  );
}

function CocktailIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M3.5 4h17L12 13.5 3.5 4Z" />
      <path d="M12 13.5V20" />
      <path d="M8 20.5h8" />
    </Icon>
  );
}

function ShotIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M6.5 4h11l-1 15.5a1 1 0 0 1-1 .9h-7a1 1 0 0 1-1-.9L6.5 4Z" />
      <path d="M7 10h10" />
    </Icon>
  );
}

function WineIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M8 3h8l.6 5.2a4.6 4.6 0 0 1-9.2 0L8 3Z" />
      <path d="M12 12.8v7" />
      <path d="M8.5 20.5h7" />
    </Icon>
  );
}

function CanIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M7 6a5 2 0 0 1 10 0v12a5 2 0 0 1-10 0V6Z" />
      <path d="M7 6a5 2 0 0 0 10 0" />
    </Icon>
  );
}

function CupIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M4 8.5h12v5.5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8.5Z" />
      <path d="M16 9.5h1.5a2.5 2.5 0 0 1 0 5H16" />
      <path d="M3 21h14" />
    </Icon>
  );
}

function DropIcon(props: IconProps) {
  return (
    <Icon strokeWidth={1.75} {...props}>
      <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z" />
    </Icon>
  );
}

const CATEGORY_ICONS: Record<string, (props: IconProps) => JSX.Element> = {
  beer: BottleIcon,
  tap: MugIcon,
  cocktail: CocktailIcon,
  shot: ShotIcon,
  wine: WineIcon,
  soda: CanIcon,
  energy: CanIcon,
  juice: GlassIcon,
  water: DropIcon,
  coffee: CupIcon,
};

/** O ícone da categoria (garrafa, caneca, taça, copo, lata, xícara, gota); sem correspondência, um copo. */
export function CategoryIcon({
  category,
  ...props
}: IconProps & { category: string | null | undefined }) {
  const Component = (category ? CATEGORY_ICONS[category] : undefined) ?? GlassIcon;
  return <Component {...props} />;
}
