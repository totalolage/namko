import { Text, TextInput, View } from "react-native";

const keyboards = {
  text: "default",
  unit: "default",
  decimal: "decimal-pad",
  number: "number-pad",
  email: "email-address",
} as const;

export interface FieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly placeholder?: string;
  readonly keyboard?: keyof typeof keyboards;
  readonly autoFocus?: boolean;
  readonly onFocus?: () => void;
  readonly onSubmit?: () => void;
}

/** A labelled single-line input. The draft is owned by the screen, so it survives errors. */
export function Field({
  label,
  value,
  onChangeText,
  placeholder = "",
  keyboard = "text",
  autoFocus = false,
  onFocus,
  onSubmit,
}: FieldProps) {
  return (
    <View className="flex-1 gap-1.5">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={keyboard === "text" ? "sentences" : "none"}
        autoFocus={autoFocus}
        className="min-h-12 rounded-xl border border-muted bg-white px-3 text-base text-ink"
        keyboardType={keyboards[keyboard]}
        onChangeText={onChangeText}
        onFocus={onFocus}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColorClassName="accent-muted"
        value={value}
      />
    </View>
  );
}
