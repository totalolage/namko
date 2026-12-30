import { Text, View } from "react-native";
import { GroupLabel } from "./cards";
import { cn } from "./cn";

export interface MeterProps {
  readonly label: string;
  readonly value: string;
  readonly limit: string;
  /** How much of the limit is used, from 0 to 1. */
  readonly fraction: number;
  readonly tone: "within" | "reached";
}

/** An amount against its limit. The bar turns amber once the limit is reached. */
export function Meter({ label, value, limit, fraction, tone }: MeterProps) {
  const reached = tone === "reached";
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value} / ${limit}`}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
      className="gap-2.5"
    >
      <View className="flex-row flex-wrap items-baseline justify-between gap-2">
        <GroupLabel>{label}</GroupLabel>
        <Text className="text-base tabular-nums text-muted">
          <Text className={cn("font-extrabold", reached ? "text-warn-ink" : "text-ink")}>
            {value}
          </Text>
          {` / ${limit}`}
        </Text>
      </View>
      <View className="h-2.5 overflow-hidden rounded-full bg-track">
        <View
          className={cn("h-full rounded-full", reached ? "bg-capped" : "bg-progress")}
          style={{ width: `${fraction * 100}%` }}
        />
      </View>
    </View>
  );
}
