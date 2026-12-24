import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { cn } from "./cn";

const tones = {
  neutral: { box: "bg-card", text: "text-ink" },
  good: { box: "bg-sage", text: "text-good-ink" },
  warn: { box: "bg-warn", text: "text-warn-ink" },
} as const;

const sizes = {
  full: { box: "gap-2 rounded-2xl p-4", title: "text-lg font-bold", body: "text-sm", lines: {} },
  compact: {
    box: "h-12 justify-center rounded-control px-3",
    title: "text-sm font-bold",
    body: "text-xs",
    lines: { numberOfLines: 1 },
  },
} as const;

export interface NoteProps {
  readonly title: string;
  readonly body?: string;
  readonly tone?: keyof typeof tones;
  /** Compact keeps to the height of a button, with one line each for title and body. */
  readonly size?: keyof typeof sizes;
  readonly children?: ReactNode;
}

/** A status box. Live so screen readers hear offline and outcome changes. */
export function Note({ title, body = "", tone = "neutral", size = "full", children }: NoteProps) {
  const style = tones[tone];
  const layout = sizes[size];
  return (
    <View accessibilityLiveRegion="polite" className={cn(style.box, layout.box)}>
      <Text className={cn(style.text, layout.title)} {...layout.lines}>
        {title}
      </Text>
      {body !== "" && (
        <Text className={cn(style.text, layout.body)} {...layout.lines}>
          {body}
        </Text>
      )}
      {children}
    </View>
  );
}
