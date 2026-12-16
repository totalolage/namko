import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, type SymbolName } from "./art";
import { cn } from "./cn";

export interface RowProps {
  /** Leading art, such as an item photo. */
  readonly start?: ReactNode;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly end?: string | undefined;
  readonly onPress?: () => void;
}

function RowContent({ start, title, detail = "", end = "" }: Omit<RowProps, "onPress">) {
  return (
    <>
      {start}
      <View className="flex-1 gap-0.5">
        <Text className="text-base font-semibold text-ink">{title}</Text>
        {detail !== "" && <Text className="text-sm text-muted">{detail}</Text>}
      </View>
      {end !== "" && (
        <Text className="text-right text-base font-semibold tabular-nums text-ink">{end}</Text>
      )}
    </>
  );
}

/** A list row. A pressable row shows a chevron and is announced as a button. */
export function Row({ start, title, detail, end, onPress }: RowProps) {
  if (onPress === undefined)
    return (
      <View className="min-h-16 flex-row items-center gap-3 border-b border-line py-3">
        <RowContent detail={detail} end={end} start={start} title={title} />
      </View>
    );
  if (start !== undefined)
    return (
      <View className="flex-row items-center border-b border-line">
        {start}
        <Pressable
          accessibilityRole="button"
          onPress={onPress}
          className="min-h-16 flex-1 flex-row items-center gap-3 py-3 pl-3"
        >
          <RowContent detail={detail} end={end} title={title} />
        </Pressable>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-3 border-b border-line py-3"
    >
      <RowContent detail={detail} end={end} title={title} />
      <Text className="text-xl text-muted">›</Text>
    </Pressable>
  );
}

export interface ChoiceProps {
  readonly icon?: SymbolName;
  readonly disabled?: boolean;
  readonly title: string;
  readonly detail?: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
}

/** One option among several, such as a package size or a conflict answer. */
export function Choice({
  icon,
  disabled = false,
  title,
  detail = "",
  selected = false,
  onPress,
}: ChoiceProps) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ selected, disabled }}
      onPress={onPress}
      className={cn(
        selected ? "border-leaf bg-sage" : "border-outline bg-white",
        "min-h-14.5 flex-row items-center gap-3 rounded-control border p-3",
      )}
    >
      {icon && <Icon name={icon} />}
      <View className="flex-1 gap-0.5">
        <Text className="text-base font-semibold text-ink">{title}</Text>
        {detail !== "" && <Text className="text-sm text-muted">{detail}</Text>}
      </View>
      <Icon name={selected ? "check" : "go"} />
    </Pressable>
  );
}

/** Groups rows or choices with even spacing. */
export function Section({ children }: { readonly children: ReactNode }) {
  return <View className="gap-2.5">{children}</View>;
}
