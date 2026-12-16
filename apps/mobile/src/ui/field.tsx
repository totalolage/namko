import { Text, TextInput, View } from "react-native";
import { cn } from "./cn";
import { Chevron } from "./select";

const keyboards = {
  text: "default",
  unit: "default",
  decimal: "decimal-pad",
  number: "number-pad",
  email: "email-address",
} as const;

export interface FieldProps {
  readonly label: string;
  readonly hideLabel?: boolean;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly multiline?: boolean;
  readonly maxLength?: number;
  readonly placeholder?: string;
  readonly keyboard?: keyof typeof keyboards;
  readonly autoFocus?: boolean;
  readonly onFocus?: () => void;
  readonly onSubmit?: () => void;
  /** Marks a searchable dropdown: a trailing chevron and the whole text selected on focus. */
  readonly dropdown?: boolean;
}

/** A labelled input. The draft is owned by the screen, so it survives errors. */
export function Field({
  label,
  value,
  onChangeText,
  hideLabel = false,
  multiline = false,
  maxLength,
  placeholder = "",
  keyboard = "text",
  autoFocus = false,
  onFocus,
  onSubmit,
  dropdown = false,
}: FieldProps) {
  return (
    <View className={cn(!multiline && "flex-1", "gap-1.5")}>
      {!hideLabel && <Text className="text-sm font-semibold text-ink">{label}</Text>}
      <View>
        <TextInput
          accessibilityLabel={label}
          autoCapitalize={keyboard === "text" ? "sentences" : "none"}
          autoFocus={autoFocus}
          className={cn(
            dropdown && "pr-10",
            multiline ? "min-h-24 max-h-40 py-2" : "min-h-12",
            "rounded-xl border border-muted bg-white px-3 text-base text-ink",
          )}
          keyboardType={keyboards[keyboard]}
          maxLength={maxLength}
          multiline={multiline}
          textAlignVertical={multiline ? "top" : "auto"}
          onChangeText={onChangeText}
          onFocus={onFocus}
          onSubmitEditing={onSubmit}
          placeholder={placeholder}
          placeholderTextColorClassName="accent-muted"
          selectTextOnFocus={dropdown}
          value={value}
        />
        {dropdown && <Chevron />}
      </View>
    </View>
  );
}
