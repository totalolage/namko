import type { ReactNode } from "react";
import { Text as NativeText } from "react-native";

const variants = {
  heading: "text-3xl font-extrabold tracking-tight text-ink",
  title: "text-xl font-bold tracking-tight text-ink",
  body: "text-base leading-6 text-muted",
  strong: "text-base font-semibold text-ink",
  small: "text-sm text-muted",
  brand: "text-3xl font-black italic text-tomato",
  amount: "text-right text-base font-semibold tabular-nums text-ink",
} as const;

export interface TextProps {
  readonly variant?: keyof typeof variants;
  readonly children: ReactNode;
}

/** Text in one of the closed type styles. Headings are announced as headers. */
export function Text({ variant = "body", children }: TextProps) {
  return (
    <NativeText
      accessibilityRole={variant === "heading" || variant === "title" ? "header" : "text"}
      className={variants[variant]}
    >
      {children}
    </NativeText>
  );
}

/** The illustrated wordmark's text fallback. */
export function Brand() {
  return <Text variant="brand">Ňamko</Text>;
}
