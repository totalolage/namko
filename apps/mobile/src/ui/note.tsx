import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Icon, type SymbolName } from "./art";
import { cn } from "./cn";

const tones = {
  neutral: { box: "bg-card", text: "text-ink", icon: "#222820" },
  good: { box: "bg-sage", text: "text-good-ink", icon: "#144b35" },
  warn: { box: "bg-warn", text: "text-warn-ink", icon: "#684314" },
  /** A rejected value. Red stays with errors and removing things. */
  error: { box: "bg-mild", text: "text-mild-ink", icon: "#953221" },
} as const;

const sizes = {
  full: { box: "gap-2 rounded-2xl p-4", title: "text-lg font-bold", body: "text-sm", lines: {} },
  /** One wrapping line of feedback beside the action it answers. */
  brief: {
    box: "gap-1 rounded-2xl px-4 py-3",
    title: "text-sm font-bold",
    body: "text-sm",
    lines: {},
  },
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
  readonly icon?: SymbolName;
  readonly children?: ReactNode;
}

/** A status box. Live so screen readers hear offline and outcome changes. */
export function Note({
  title,
  body = "",
  tone = "neutral",
  size = "full",
  icon,
  children,
}: NoteProps) {
  const style = tones[tone];
  const layout = sizes[size];
  return (
    <View accessibilityLiveRegion="polite" className={cn(style.box, layout.box)}>
      <View className="flex-row items-center gap-2.5">
        {icon !== undefined && (
          <View className="shrink-0">
            <Icon name={icon} color={style.icon} />
          </View>
        )}
        <Text className={cn("shrink", style.text, layout.title)} {...layout.lines}>
          {title}
        </Text>
      </View>
      {body !== "" && (
        <Text className={cn(style.text, layout.body)} {...layout.lines}>
          {body}
        </Text>
      )}
      {children}
    </View>
  );
}
