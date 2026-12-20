import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { cn } from "./cn";
import { checkLabel } from "./grocery-label";
import { tactile } from "./haptics";
import { Tick } from "./tick";

export interface GroceryFaceProps {
  readonly name: string;
  /** Without a photo the row keeps the same grey square. */
  readonly photo?: ReactNode;
  readonly detail?: string;
  readonly amount: string;
  readonly checked: boolean;
  /** The next row to pick, highlighted at the bottom of the unchecked rows. */
  readonly next: boolean;
}

/** The photo square that keeps every row's name in line. */
function PhotoSlot({ photo }: { readonly photo: ReactNode }) {
  return photo ?? <View className="size-10 rounded-lg bg-placeholder" />;
}

/** A shopping row's contents: photo, name, amount and the purchase circle. */
export function GroceryFace({ name, photo, detail = "", amount, checked, next }: GroceryFaceProps) {
  return (
    <View
      className={cn(
        next ? "mt-1 min-h-18.5 bg-sage px-5" : "min-h-15.5 border-b border-line",
        !(checked || next) && "mx-5",
        "flex-row items-center gap-2.5 py-1.5",
      )}
    >
      <PhotoSlot photo={photo} />
      <View className="min-h-11 flex-1 justify-center">
        <Text
          className={cn(
            checked ? "text-muted line-through" : "text-ink",
            next ? "text-lg font-extrabold text-leaf" : "text-base font-semibold",
          )}
        >
          {name}
        </Text>
        {detail !== "" && <Text className="text-sm text-muted">{detail}</Text>}
      </View>
      {amount !== "" && (
        <Text className="text-right text-base font-semibold tabular-nums text-ink">{amount}</Text>
      )}
      <Tick checked={checked} />
    </View>
  );
}

export interface GroceryRowProps extends GroceryFaceProps {
  /** Taps anywhere on the row. In the basket this undoes the purchase. */
  readonly onTick: () => void;
}

/** A row that a tap anywhere ticks or unticks, as the basket's purchases are. */
export function GroceryRow({ onTick, ...face }: GroceryRowProps) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={checkLabel(face)}
      accessibilityState={{ checked: face.checked }}
      onPress={tactile(onTick)}
      className="rounded-2xl active:bg-soft"
    >
      <GroceryFace {...face} />
    </Pressable>
  );
}
