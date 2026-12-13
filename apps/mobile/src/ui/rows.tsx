import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { cn } from "./cn";

export interface RowProps {
  readonly title: string;
  readonly detail?: string | undefined;
  readonly end?: string | undefined;
  readonly onPress?: () => void;
}

function RowContent({ title, detail = "", end = "" }: Omit<RowProps, "onPress">) {
  return (
    <>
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
export function Row({ title, detail, end, onPress }: RowProps) {
  if (onPress === undefined)
    return (
      <View className="min-h-16 flex-row items-center gap-3 border-b border-line py-3">
        <RowContent detail={detail} end={end} title={title} />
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
  readonly title: string;
  readonly detail?: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
}

/** One option among several, such as a package size or a conflict answer. */
export function Choice({ title, detail = "", selected = false, onPress }: ChoiceProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      className={cn(
        selected ? "border-leaf bg-sage" : "border-line bg-white",
        "min-h-14 flex-row items-center gap-3 rounded-2xl border px-4 py-3",
      )}
    >
      <View className="flex-1 gap-0.5">
        <Text className="text-base font-semibold text-ink">{title}</Text>
        {detail !== "" && <Text className="text-sm text-muted">{detail}</Text>}
      </View>
      <Text className="text-lg text-leaf">{selected ? "✓" : "›"}</Text>
    </Pressable>
  );
}

/** Groups rows or choices with even spacing. */
export function Section({ children }: { readonly children: ReactNode }) {
  return <View className="gap-2">{children}</View>;
}
