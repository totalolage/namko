import * as Arr from "effect/Array";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon } from "./art";
import { cn } from "./cn";

const leaf = "#14573b";

/** The shared dropdown chevron, 14 px from the trailing edge. Controls reserve 40 px (pr-10) for it. */
export function Chevron() {
  return (
    <View className="absolute top-0 right-3.5 bottom-0 justify-center" pointerEvents="none">
      <Icon color={leaf} name="open" size={14} />
    </View>
  );
}

export interface MenuOption {
  readonly key: string;
  readonly title: string;
  readonly detail?: string;
  readonly add?: boolean;
  readonly onPress: () => void;
}

/** An inline option list under a field. An add option is emphasised. */
export function Menu({ options }: { readonly options: readonly MenuOption[] }) {
  return (
    <ScrollView
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      className="max-h-72 overflow-hidden rounded-xl border border-outline bg-white"
    >
      {Arr.map(options, (option) => (
        <Pressable
          accessibilityRole="button"
          className={cn(
            option.add === true ? "bg-soft" : "bg-white",
            "min-h-11.5 flex-row items-center justify-between gap-2 border-b border-line px-3.5 py-2.5",
          )}
          key={option.key}
          onPress={option.onPress}
        >
          <Text
            className={cn(
              option.add === true ? "font-bold text-leaf" : "text-ink",
              "shrink text-base",
            )}
          >
            {option.title}
          </Text>
          {option.detail !== undefined && option.detail !== "" && (
            <Text className="text-sm text-muted">{option.detail}</Text>
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}

interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectProps {
  readonly label: ReactNode;
  readonly accessibilityLabel: string;
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}

/** A labelled dropdown that opens its options inline, sized like a text field. */
export function Select({
  label,
  accessibilityLabel,
  value,
  options,
  placeholder = "",
  onChange,
}: SelectProps) {
  const [open, setOpen] = useState<boolean>(false);
  const current = Arr.findFirst(options, (option) => option.value === value);
  const shown = current._tag === "Some" ? current.value.label : placeholder;
  return (
    <View className="flex-1 gap-1.5">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="combobox"
        accessibilityState={{ expanded: open }}
        accessibilityValue={{ text: shown }}
        className={cn(
          open === true ? "border-leaf" : "border-muted",
          "pr-10",
          "min-h-12 justify-center rounded-xl border bg-white pl-3",
        )}
        onPress={() => setOpen(open !== true)}
      >
        <Text
          className={cn(current._tag === "Some" ? "text-ink" : "text-muted", "text-base")}
          numberOfLines={1}
        >
          {shown}
        </Text>
        <Chevron />
      </Pressable>
      {open === true && (
        <Menu
          options={Arr.map(options, (option) => ({
            key: option.value,
            title: option.label,
            onPress: () => {
              setOpen(false);
              onChange(option.value);
            },
          }))}
        />
      )}
    </View>
  );
}
