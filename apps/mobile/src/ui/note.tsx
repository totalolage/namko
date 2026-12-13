import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { cn } from "./cn";

const tones = {
  neutral: { box: "bg-card", text: "text-ink" },
  good: { box: "bg-sage", text: "text-good-ink" },
  warn: { box: "bg-warn", text: "text-warn-ink" },
} as const;

export interface NoteProps {
  readonly title: string;
  readonly body?: string;
  readonly tone?: keyof typeof tones;
  readonly children?: ReactNode;
}

/** A status box. Live so screen readers hear offline and outcome changes. */
export function Note({ title, body = "", tone = "neutral", children }: NoteProps) {
  const style = tones[tone];
  return (
    <View accessibilityLiveRegion="polite" className={cn(style.box, "gap-2 rounded-2xl p-4")}>
      <Text className={cn(style.text, "text-lg font-bold")}>{title}</Text>
      {body !== "" && <Text className={cn(style.text, "text-sm")}>{body}</Text>}
      {children}
    </View>
  );
}
