import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { cn } from "./cn";

const surfaces = { paper: "bg-paper", card: "bg-white" } as const;

const frames = {
  resting: { label: "text-muted", border: "border border-muted p-px" },
  active: { label: "text-leaf", border: "border-2 border-leaf" },
  invalid: { label: "text-mild-ink", border: "border-2 border-mild-ink" },
} as const;

const frameOf = (state: { readonly active: boolean; readonly invalid: boolean }) => {
  if (state.invalid) return frames.invalid;
  return state.active ? frames.active : frames.resting;
};

export interface FieldFrameProps {
  readonly label: ReactNode;
  readonly active?: boolean;
  readonly invalid?: boolean;
  /** The colour behind the label, so it cuts the border cleanly on a page or a card. */
  readonly surface?: keyof typeof surfaces | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/**
 * Outlined field frame whose label sits on the top border and cuts the border underneath it.
 * Shared by Field, Select and composite inputs so every control shares the same border and geometry.
 */
export function FieldFrame({
  label,
  active = false,
  invalid = false,
  surface = "paper",
  className,
  children,
}: FieldFrameProps) {
  const frame = frameOf({ active, invalid });
  return (
    <View className={cn(className)}>
      <Text
        pointerEvents="none"
        className={cn(
          frame.label,
          surfaces[surface],
          "z-10 -mb-2 mx-2 self-start px-1 text-xs font-semibold",
        )}
      >
        {label}
      </Text>
      <View className={cn(frame.border, "rounded-xl bg-white")}>{children}</View>
    </View>
  );
}
