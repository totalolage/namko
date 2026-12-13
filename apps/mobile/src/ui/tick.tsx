import { Pressable, Text } from "react-native";
import { cn } from "./cn";

export interface TickProps {
  readonly checked: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly onLongPress: () => void;
}

/** The purchase checkbox. A long press always opens sizes and custom amounts. */
export function Tick({ checked, label, onPress, onLongPress }: TickProps) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityHint="Podržením zvolíte balení nebo jiné množství"
      accessibilityState={{ checked }}
      delayLongPress={400}
      hitSlop={8}
      onLongPress={onLongPress}
      onPress={onPress}
      className={cn(
        checked ? "bg-leaf" : "bg-white",
        "size-11 items-center justify-center rounded-full border-2 border-leaf",
      )}
    >
      <Text className="text-lg font-bold text-white">{checked ? "✓" : ""}</Text>
    </Pressable>
  );
}
