import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../locale";
import { cn } from "./cn";
import { Food } from "./food";
import { tactile, useHoldFeedback } from "./haptics";
import { Tick } from "./tick";

export interface GroceryRowProps {
  readonly name: string;
  /** The item's photo, shown in place of the gallery illustration. */
  readonly photo?: ReactNode;
  readonly detail: string;
  readonly amount: string;
  readonly checked: boolean;
  /** The next row to pick, highlighted at the bottom of the unchecked rows. */
  readonly next: boolean;
  readonly onTick: () => void;
  readonly onHold: () => void;
  readonly onOpen: () => void;
}

/** A shopping row: open it to edit, tap the circle to buy, hold it for sizes. */
export function GroceryRow({
  name,
  photo,
  detail,
  amount,
  checked,
  next,
  onTick,
  onHold,
  onOpen,
}: GroceryRowProps) {
  const hold = useHoldFeedback({ delayLongPress: 500, onHold: onOpen });
  return (
    <View
      className={cn(
        next ? "-mx-2 mt-1 min-h-18.5 rounded-2xl bg-sage px-2" : "min-h-15.5 border-b border-line",
        "flex-row items-center gap-2.5 py-1.5",
      )}
    >
      {photo ?? <Food name={name} />}
      <Pressable
        accessibilityRole="button"
        accessibilityHint={t("Upravit položku", "Змінити товар")}
        {...(checked ? { onLongPress: tactile(onOpen) } : hold)}
        onPress={checked ? tactile(onOpen) : onOpen}
        className="min-h-11 flex-1 justify-center"
      >
        <Text
          className={cn(
            checked ? "text-muted line-through" : "text-ink",
            next ? "text-lg font-extrabold text-leaf" : "text-base font-semibold",
          )}
        >
          {name}
        </Text>
        {detail !== "" && <Text className="text-sm text-muted">{detail}</Text>}
      </Pressable>
      {amount !== "" && (
        <Text className="text-right text-base font-semibold tabular-nums text-ink">{amount}</Text>
      )}
      <Tick
        checked={checked}
        label={
          checked
            ? t(`Vrátit ${name}`, `Повернути ${name}`)
            : t(`Koupeno ${name}`, `Куплено ${name}`)
        }
        onLongPress={onHold}
        onPress={onTick}
      />
    </View>
  );
}
