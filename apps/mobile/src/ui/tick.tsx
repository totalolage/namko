import { Pressable, View } from "react-native";
import { t } from "../locale";
import { Icon } from "./art";
import { cn } from "./cn";
import { tactile, useHoldFeedback } from "./haptics";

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
      accessibilityHint={t(
        "Podržením zvolíte balení nebo jiné množství",
        "Утримайте, щоб вибрати упаковку або іншу кількість",
      )}
      accessibilityState={{ checked }}
      {...useHoldFeedback({ delayLongPress: 400, onHold: onLongPress })}
      hitSlop={8}
      onPress={tactile(onPress)}
      className="size-11 items-center justify-center"
    >
      <View
        className={cn(
          checked ? "bg-leaf border-leaf" : "bg-white border-outline",
          "size-7 items-center justify-center rounded-full border-2",
        )}
      >
        {checked && <Icon name="check" size={20} color="white" />}
      </View>
    </Pressable>
  );
}
