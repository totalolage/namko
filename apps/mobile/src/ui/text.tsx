import type { ReactNode } from "react";
import { Text as NativeText } from "react-native";

const variants = {
  heading: "text-heading leading-8 font-extrabold tracking-tight text-ink",
  title: "text-xl font-bold tracking-tight text-ink",
  body: "text-base leading-6 text-muted",
  strong: "text-base font-semibold text-ink",
  small: "text-sm text-muted",

  amount: "text-right text-base font-semibold tabular-nums text-ink",
} as const;

export interface TextProps {
  readonly variant?: keyof typeof variants;
  /** Cuts longer text off after this many lines. */
  readonly lines?: number;
  readonly children: ReactNode;
}

/** Text in one of the closed type styles. Headings are announced as headers. */
export function Text({ variant = "body", lines, children }: TextProps) {
  return (
    <NativeText
      accessibilityRole={variant === "heading" || variant === "title" ? "header" : "text"}
      className={variants[variant]}
      {...(lines !== undefined && { numberOfLines: lines })}
    >
      {children}
    </NativeText>
  );
}

export { Wordmark as Brand } from "./art";
