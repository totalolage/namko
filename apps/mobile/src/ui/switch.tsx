import { Pressable, Text, View } from "react-native";
import { cn } from "./cn";
import { tactile } from "./haptics";

export interface ToggleRowProps {
  readonly title: string;
  readonly detail: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

function Track({ checked }: { readonly checked: boolean }) {
  return (
    <View
      className={cn(
        checked ? "items-end bg-leaf" : "items-start bg-outline",
        "h-7 w-12 shrink-0 justify-center rounded-full p-0.75",
      )}
    >
      <View className="size-5.5 rounded-full bg-white shadow-sm" />
    </View>
  );
}

/** A setting that applies at once. The whole row is the switch. */
export function ToggleRow({ title, detail, checked, disabled = false, onChange }: ToggleRowProps) {
  return (
    <Pressable
      accessibilityHint={detail}
      accessibilityLabel={title}
      accessibilityRole="switch"
      accessibilityState={{ checked, disabled }}
      aria-checked={checked}
      className="min-h-18 flex-row items-center gap-4 px-4 py-3.5 disabled:opacity-50"
      disabled={disabled}
      onPress={tactile(() => onChange(!checked))}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-bold text-ink">{title}</Text>
        <Text className="text-sm text-muted">{detail}</Text>
      </View>
      <Track checked={checked} />
    </Pressable>
  );
}
