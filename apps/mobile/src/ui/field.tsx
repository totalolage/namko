import type { ReactNode } from "react";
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
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly multiline?: boolean;
  readonly maxLength?: number;
  readonly placeholder?: string;
  readonly keyboard?: keyof typeof keyboards;
  readonly autoFocus?: boolean;
  readonly onBlur?: (() => void) | undefined;
  readonly onFocus?: () => void;
  readonly onSubmit?: (() => void) | undefined;
  /** A control beside the label, such as a checkbox. */
  readonly accessory?: ReactNode;
  /** Marks a searchable dropdown: a trailing chevron and the whole text selected on focus. */
  readonly dropdown?: boolean;
}

/** A labelled input. The draft is owned by the screen, so it survives errors. */
export function Field({
  label,
  value,
  onChangeText,
  multiline = false,
  maxLength,
  placeholder = "",
  keyboard = "text",
  autoFocus = false,
  onBlur,
  onFocus,
  onSubmit,
  accessory,
  dropdown = false,
}: FieldProps) {
  return (
    <View className={cn(!multiline && "flex-1", "gap-1.5")}>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-sm font-semibold text-ink">{label}</Text>
        {accessory}
      </View>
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
          onBlur={onBlur}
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
