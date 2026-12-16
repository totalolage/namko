import { cn } from "./cn";

const surfaces = {
  primary: "bg-action",
  plain: "bg-soft",
  mild: "bg-mild",
  go: "bg-leaf",
  link: "bg-transparent",
} as const;

const labels = {
  primary: "text-white",
  plain: "text-leaf",
  mild: "text-mild-ink",
  go: "text-white",
  link: "text-leaf underline",
} as const;

const iconColors = {
  primary: "white",
  plain: "#14573b",
  mild: "#953221",
  go: "white",
  link: "#14573b",
} as const;

const sizes = {
  full: "min-h-12 w-full px-4 py-3",
  fit: "min-h-11 px-3.5 py-2.5",
} as const;

const alignments = {
  center: "justify-center gap-2",
  start: "justify-start gap-3",
} as const;

const startLabels = {
  full: "min-w-0 flex-1 text-left",
  fit: "shrink text-left",
} as const;

export type ButtonVariant = keyof typeof surfaces;
export type ButtonSize = keyof typeof sizes;
export type ButtonAlign = keyof typeof alignments;

/** Computes classes and matching icon colour for a button's closed variants. */
export function buttonLayout({
  variant,
  size,
  align,
  hasIcon,
}: {
  readonly variant: ButtonVariant;
  readonly size: ButtonSize;
  readonly align: ButtonAlign;
  readonly hasIcon: boolean;
}) {
  const labelAlignment =
    align === "start"
      ? startLabels[size]
      : size === "full" && !hasIcon
        ? "w-full text-center"
        : undefined;
  return {
    pressable: cn(
      sizes[size],
      surfaces[variant],
      alignments[align],
      "flex-row items-center rounded-control disabled:opacity-50",
    ),
    label: cn(
      labelAlignment,
      labels[variant],
      size === "fit" ? "text-sm font-bold" : "text-base font-bold",
    ),
    iconColor: iconColors[variant],
  };
}
