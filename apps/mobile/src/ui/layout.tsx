import * as Arr from "effect/Array";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Brand } from "./text";

const gaps = { sm: "gap-2", md: "gap-4", lg: "gap-6" } as const;

/** Vertical rhythm for content. */
export function Stack({
  gap = "md",
  children,
}: {
  readonly gap?: keyof typeof gaps;
  readonly children: ReactNode;
}) {
  return <View className={gaps[gap]}>{children}</View>;
}

/** Two or three controls side by side that wrap on narrow phones. */
export function Pair({ children }: { readonly children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-2.5">{children}</View>;
}

export interface PageProps {
  readonly title: string;
  readonly onBack?: () => void;
  readonly footer?: ReactNode;
  readonly children?: ReactNode;
}

/** A focused screen: back link, large title, scrollable body and bottom actions. */
export function Page({ title, onBack, footer, children }: PageProps) {
  return (
    <SafeAreaView className="flex-1 bg-paper" edges={["top", "bottom"]}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 p-5"
        keyboardShouldPersistTaps="handled"
      >
        {onBack !== undefined && (
          <Pressable
            accessibilityRole="link"
            onPress={onBack}
            className="min-h-11 justify-center self-start"
          >
            <Text className="text-base font-semibold text-leaf">‹ Zpět</Text>
          </Pressable>
        )}
        <Text
          accessibilityRole="header"
          className="text-3xl font-extrabold tracking-tight text-ink"
        >
          {title}
        </Text>
        {children}
      </ScrollView>
      {footer !== undefined && (
        <View className="gap-2.5 border-t border-line bg-paper px-5 py-3">{footer}</View>
      )}
    </SafeAreaView>
  );
}

/** A large centred mark for empty and access states. */
export function Hero({ symbol }: { readonly symbol: string }) {
  return (
    <View className="items-center py-6">
      <Text accessibilityElementsHidden className="text-6xl" importantForAccessibility="no">
        {symbol}
      </Text>
    </View>
  );
}

/** Brand header with the household entry, as in the gallery's compact layout. */
export function Header({ onHousehold }: { readonly onHousehold: () => void }) {
  return (
    <View className="flex-row items-center justify-between bg-cream px-5 py-2.5">
      <Brand />
      <Pressable
        accessibilityRole="button"
        onPress={onHousehold}
        className="min-h-11 justify-center"
      >
        <Text className="text-base font-semibold text-leaf">Domácnost</Text>
      </Pressable>
    </View>
  );
}

interface NavItem {
  readonly key: string;
  readonly label: string;
  readonly symbol: string;
}

export interface NavProps {
  readonly items: readonly NavItem[];
  readonly current: string;
  readonly onNavigate: (key: string) => void;
}

function NavButton({
  item,
  current,
  onNavigate,
}: {
  readonly item: NavItem;
  readonly current: boolean;
  readonly onNavigate: (key: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: current }}
      onPress={() => onNavigate(item.key)}
      className="min-h-12 flex-1 items-center justify-center gap-1 py-1.5"
    >
      <Text className={current ? "text-lg text-tomato" : "text-lg text-muted"}>{item.symbol}</Text>
      <Text className={current ? "text-xs font-bold text-tomato" : "text-xs text-muted"}>
        {item.label}
      </Text>
    </Pressable>
  );
}

/** Bottom navigation between list, plan, restock and cooking. */
export function Nav({ items, current, onNavigate }: NavProps) {
  return (
    <SafeAreaView
      accessibilityRole="tablist"
      className="flex-row border-t border-line bg-white px-1"
      edges={["bottom"]}
    >
      {Arr.map(items, (item) => (
        <NavButton
          current={item.key === current}
          item={item}
          key={item.key}
          onNavigate={onNavigate}
        />
      ))}
    </SafeAreaView>
  );
}

/** The progress track over the list. */
export function Progress({ value, label }: { readonly value: number; readonly label: string }) {
  return (
    <View
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
      className="h-1.5 overflow-hidden rounded-lg bg-track"
    >
      <View className="h-full rounded-lg bg-progress" style={{ width: `${value * 100}%` }} />
    </View>
  );
}
