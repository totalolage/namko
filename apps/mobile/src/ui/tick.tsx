import { View } from "react-native";
import { Icon } from "./art";
import { cn } from "./cn";

/** The purchase circle. The whole row is the control, so the circle only shows state. */
export function Tick({ checked }: { readonly checked: boolean }) {
  return (
    <View className="size-11 items-center justify-center" pointerEvents="none">
      <View
        className={cn(
          checked ? "bg-leaf border-leaf" : "bg-white border-outline",
          "size-7 items-center justify-center rounded-full border-2",
        )}
      >
        {checked && <Icon name="check" size={20} color="white" />}
      </View>
    </View>
  );
}
