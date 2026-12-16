import { Pressable, Text, View } from "react-native";
import { Icon } from "./art";
import { cn } from "./cn";
import { tactile } from "./haptics";

export interface CheckboxProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
}

/** A compact labelled checkbox with a full-height touch target. */
export function Checkbox({ label, checked, onChange, disabled = false }: CheckboxProps) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      className="min-h-11 flex-row items-center gap-2 disabled:opacity-50"
      disabled={disabled}
      onPress={tactile(() => onChange(!checked))}
    >
      <View
        className={cn(
          checked ? "border-leaf bg-leaf" : "border-muted bg-white",
          "size-5 items-center justify-center rounded border-2",
        )}
      >
        {checked && <Icon active color="white" name="check" size={14} />}
      </View>
      <Text className={cn(checked ? "font-bold text-leaf" : "text-ink", "text-base")}>{label}</Text>
    </Pressable>
  );
}
