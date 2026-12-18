import * as Arr from "effect/Array";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Icon, PlaceholderIcon, type SymbolName } from "./art";
import { Button } from "./button";
import type { ButtonVariant } from "./button-layout";
import { cn } from "./cn";
import { hasRail } from "./navigation";
import { pageTitleClass, pageTitleType } from "./page-title";

const leaf = "#14573b";
const action = "#c92314";
const warnInk = "#684314";
const mildInk = "#953221";
const muted = "#596358";

const heroTones = {
  sage: { box: "bg-sage", icon: leaf, title: "text-good-ink", sub: "text-good-ink" },
  warm: { box: "bg-cream", icon: action, title: "text-ink", sub: "text-muted" },
  warn: { box: "bg-warn", icon: warnInk, title: "text-warn-ink", sub: "text-warn-ink" },
} as const;

export type HeroTone = keyof typeof heroTones;

/** Flat-paper Home canvas: bottom-anchored on phones (above floating Home tab), top-down on desktop. */
export function HomeCanvas({
  title,
  top,
  children,
}: {
  readonly title: string;
  readonly top?: ReactNode;
  readonly children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const rail = hasRail(width);
  const padding = width >= 1050 ? 32 : rail ? 24 : width <= 365 ? 14 : 16;
  const paddingBottom = rail ? padding : 28;
  return (
    <View className="flex-1 bg-paper">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          flexGrow: 1,
          gap: rail ? 20 : 16,
          paddingHorizontal: padding,
          paddingTop: rail ? 20 : 12,
          paddingBottom,
        }}
      >
        <Text
          accessibilityRole="header"
          className={cn(pageTitleClass, !rail && "text-center")}
          style={pageTitleType(width >= 600 ? 26 : 20)}
        >
          {title}
        </Text>
        {top}
        {!rail && <View className="flex-1" />}
        {children}
      </ScrollView>
    </View>
  );
}

/** Compact non-CTA warning strip for pending offline trip closure. */
export function OfflineStrip({ message }: { readonly message: string }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="flex-row items-center gap-2 rounded-control bg-warn px-3.5 py-2.5"
    >
      <Icon name="cloud" size={18} color={warnInk} />
      <Text className="flex-1 text-sm font-bold text-warn-ink">{message}</Text>
    </View>
  );
}

/** Single-surface primary CTA card (max 1 surface depth, icon-led, minimal copy). */
export function HeroActionCard({
  tone,
  icon,
  title,
  subtitle,
  actionLabel,
  actionIcon,
  actionVariant = "primary",
  onAction,
}: {
  readonly tone: HeroTone;
  readonly icon: SymbolName;
  readonly title: string;
  readonly subtitle: string;
  readonly actionLabel: string;
  readonly actionIcon: SymbolName;
  readonly actionVariant?: ButtonVariant;
  readonly onAction: () => void;
}) {
  const { width } = useWindowDimensions();
  const wide = hasRail(width);
  const style = heroTones[tone];
  return (
    <View
      className={cn(
        style.box,
        "rounded-2xl p-3.5",
        wide ? "flex-row items-center gap-3.5" : "gap-3",
      )}
    >
      <View className={cn("flex-row items-center gap-3", wide && "flex-1")}>
        <View className="size-10 shrink-0 items-center justify-center rounded-xl bg-white">
          <Icon name={icon} size={21} color={style.icon} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className={cn("text-base font-extrabold", style.title)}>{title}</Text>
          {subtitle !== "" && (
            <Text className={cn("text-sm tabular-nums", style.sub)}>{subtitle}</Text>
          )}
        </View>
      </View>
      <Button
        icon={actionIcon}
        label={actionLabel}
        onPress={onAction}
        size={wide ? "fit" : "full"}
        variant={actionVariant}
      />
    </View>
  );
}

/** Naked section header directly on paper + horizontally scrollable strip of single-surface tiles. */
export function StripSection({
  icon,
  iconTone = "leaf",
  title,
  count,
  linkLabel,
  onLink,
  children,
}: {
  readonly icon: SymbolName;
  readonly iconTone?: "leaf" | "mild";
  readonly title: string;
  readonly count: string;
  readonly linkLabel: string;
  readonly onLink: () => void;
  readonly children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const rail = hasRail(width);
  const bleed = width >= 1050 ? 32 : rail ? 24 : width <= 365 ? 14 : 16;
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <Icon name={icon} size={18} color={iconTone === "mild" ? mildInk : leaf} />
        <Text className="text-base font-extrabold text-ink">{title}</Text>
        <Text className="text-sm font-bold tabular-nums text-muted">{count}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={linkLabel}
          onPress={onLink}
          className="ml-auto min-h-9 flex-row items-center justify-center px-1"
        >
          <Text className="text-sm font-bold text-leaf">{linkLabel} ›</Text>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -bleed }}
        contentContainerStyle={{ gap: 10, paddingHorizontal: bleed }}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** One tile inside a horizontal strip (1 surface directly on paper, no nested photo border). */
export function StripTile({
  tone = "neutral",
  art,
  title,
  meta,
  metaTone = "muted",
  onHeaderPress,
  actions,
}: {
  readonly tone?: "neutral" | "warn";
  readonly art: ReactNode;
  readonly title: string;
  readonly meta: string;
  readonly metaTone?: "muted" | "warn";
  readonly onHeaderPress?: () => void;
  readonly actions: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const wide = hasRail(width);
  const header = (
    <View className="flex-row items-center gap-2">
      <View className="size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg">
        {art}
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm font-bold text-ink">
          {title}
        </Text>
        {meta !== "" && (
          <Text
            numberOfLines={1}
            className={cn(
              "text-xs tabular-nums",
              metaTone === "warn" ? "font-bold text-warn-ink" : "text-muted",
            )}
          >
            {meta}
          </Text>
        )}
      </View>
    </View>
  );
  return (
    <View
      className={cn(
        "gap-2.5 rounded-2xl p-2.5",
        wide ? "w-42" : "w-36",
        tone === "warn" ? "bg-warn" : "bg-card",
      )}
    >
      {onHeaderPress === undefined ? (
        header
      ) : (
        <Pressable accessibilityRole="button" onPress={onHeaderPress}>
          {header}
        </Pressable>
      )}
      <View className="mt-auto flex-row items-center gap-1.5">{actions}</View>
    </View>
  );
}

/** Compact pill action inside a horizontal strip tile. */
export function TileAction({
  label,
  icon,
  variant = "leaf",
  onPress,
}: {
  readonly label: string;
  readonly icon?: SymbolName;
  readonly variant?: "leaf" | "warn";
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={cn(
        "min-h-9 flex-1 flex-row items-center justify-center gap-1 rounded-xl px-2",
        variant === "leaf" ? "bg-leaf" : "bg-white",
      )}
    >
      {icon !== undefined && (
        <Icon name={icon} size={14} color={variant === "leaf" ? "#ffffff" : warnInk} />
      )}
      <Text
        numberOfLines={1}
        className={cn("text-xs font-bold", variant === "leaf" ? "text-white" : "text-warn-ink")}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Compact icon-only skip button inside a horizontal pantry tile. */
export function TileIconAction({
  icon,
  label,
  onPress,
}: {
  readonly icon: SymbolName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="size-9 shrink-0 items-center justify-center rounded-xl bg-white"
    >
      <Icon name={icon} size={14} color={muted} />
    </Pressable>
  );
}

export interface FlatRowItem {
  readonly key: string;
  readonly icon: SymbolName;
  readonly title: string;
  readonly subtitle: string;
  readonly onPress: () => void;
}

/**
 * Flat hairline-divided rows directly on paper (0 card nesting).
 * Never draws a trailing bottom hairline; omits top hairline when `topRule === "omit"`.
 */
export function FlatList({
  items,
  topRule,
}: {
  readonly items: readonly FlatRowItem[];
  readonly topRule: "show" | "omit";
}) {
  if (items.length === 0) return null;
  return (
    <View className={cn(topRule === "show" && "border-t border-line")}>
      {Arr.map(items, (item, index) => (
        <Pressable
          key={item.key}
          accessibilityRole="button"
          onPress={item.onPress}
          className={cn(
            "min-h-14 flex-row items-center gap-3 py-2.5",
            index < items.length - 1 && "border-b border-line",
          )}
        >
          <Icon name={item.icon} size={20} color={leaf} />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-base font-bold text-ink">{item.title}</Text>
            {item.subtitle !== "" && (
              <Text className="text-sm tabular-nums text-muted">{item.subtitle}</Text>
            )}
          </View>
          <Text className="text-xl text-muted">›</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Centered calm state mark for empty-household onboarding and caught-up screens. */
export function QuietHero({
  variant,
  title,
  subtitle = "",
}: {
  readonly variant: "empty" | "caughtUp";
  readonly title: string;
  readonly subtitle?: string;
}) {
  return (
    <View className="items-center justify-center gap-2.5 py-6">
      {variant === "empty" ? (
        <PlaceholderIcon name="pot" size={76} />
      ) : (
        <View className="size-18 items-center justify-center rounded-full bg-sage">
          <Icon name="check" size={34} color={leaf} />
        </View>
      )}
      <Text className="text-lg font-extrabold text-ink">{title}</Text>
      {subtitle !== "" && <Text className="text-sm tabular-nums text-muted">{subtitle}</Text>}
    </View>
  );
}
