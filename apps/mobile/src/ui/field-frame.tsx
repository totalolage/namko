import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { cn } from "./cn";

export interface FieldFrameProps {
  readonly label: ReactNode;
  readonly active?: boolean;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/**
 * Outlined field frame whose label sits on the top border and cuts the border underneath it.
 * Shared by Field, Select and composite inputs so every control shares the same border and geometry.
 */
export function FieldFrame({ label, active = false, className, children }: FieldFrameProps) {
  return (
    <View className={cn(className)}>
      <Text
        pointerEvents="none"
        className={cn(
          active ? "text-leaf" : "text-muted",
          "z-10 -mb-2 mx-2 self-start bg-paper px-1 text-xs font-semibold",
        )}
      >
        {label}
      </Text>
      <View
        className={cn(
          active ? "border-2 border-leaf" : "border border-muted p-px",
          "rounded-xl bg-white",
        )}
      >
        {children}
      </View>
    </View>
  );
}
