import { Pressable, Text } from "react-native";
import { Icon } from "./art";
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

const sizes = {
  full: "min-h-12 w-full px-4 py-3",
  fit: "min-h-11 px-3.5 py-2.5",
} as const;

export interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: keyof typeof surfaces;
  readonly size?: keyof typeof sizes;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly accessibilityLabel?: string;
  /** A leading icon, drawn in the label's colour. */
  readonly icon?: "plus";
}

/** A labelled action. Disabled actions stay visible and announce their state. */
export function Button({
  label,
  onPress,
  variant = "primary",
  size = "full",
  disabled = false,
  selected,
  accessibilityLabel,
  icon,
}: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={selected === undefined ? { disabled } : { disabled, selected }}
      aria-selected={selected}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        sizes[size],
        surfaces[variant],
        "flex-row items-center justify-center gap-2 rounded-control disabled:opacity-50",
      )}
    >
      {icon !== undefined && <Icon name={icon} color="white" />}
      <Text
        className={cn(
          size === "full" && icon === undefined && "w-full text-center",
          labels[variant],
          size === "fit" ? "text-sm font-bold" : "text-base font-bold",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}
