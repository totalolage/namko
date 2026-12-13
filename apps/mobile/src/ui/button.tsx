import { Pressable, Text } from "react-native";
import { cn } from "./cn";

const surfaces = {
  primary: "bg-tomato",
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
  readonly accessibilityLabel?: string;
}

/** A labelled action. Disabled actions stay visible and announce their state. */
export function Button({
  label,
  onPress,
  variant = "primary",
  size = "full",
  disabled = false,
  accessibilityLabel,
}: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        sizes[size],
        surfaces[variant],
        "flex-row items-center justify-center rounded-2xl disabled:opacity-50",
      )}
    >
      <Text className={cn(labels[variant], "text-base font-bold")}>{label}</Text>
    </Pressable>
  );
}
