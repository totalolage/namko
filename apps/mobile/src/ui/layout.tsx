import * as Arr from "effect/Array";
import { type ReactNode, type Ref, useState } from "react";
import {
  type HostInstance,
  Pressable,
  ScrollView,
  type StyleProp,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { t } from "../locale";
import { ReorderScrollView } from "./anchored-list";
import { Icon, PlaceholderIcon, type SymbolName } from "./art";
import { cn } from "./cn";
import { useFloatingFollow } from "./floating-context";
import { pageMetrics, phoneNavLayout, phoneTabs, tabs } from "./navigation";
import { pageTitleClass, pageTitleType } from "./page-title";
import { Brand } from "./text";

const leaf = "#14573b";

/** Two or three controls side by side that wrap on narrow phones. */
export function Pair({ children }: { readonly children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-2.5">{children}</View>;
}

export interface PageProps {
  readonly title: string;
  readonly action?: ReactNode;
  readonly onBack?: (() => void) | undefined;
  readonly onEdit?: (() => void) | undefined;
  readonly reorderable?: boolean;
  readonly footer?: ReactNode;
  readonly children?: ReactNode;
  /** Lets a shared title transition measure the heading and hide it while a copy flies in. */
  readonly titleRef?: Ref<HostInstance>;
  readonly titleStyle?: StyleProp<TextStyle>;
}

/** Equal side insets keep the title centered independently of the back label. */
function PageHeader({ title, action, onBack, onEdit, titleRef, titleStyle }: PageProps) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 380;
  const inset = compact ? 44 : 76;
  const back = t("Zpět", "Назад");
  return (
    <View className="min-h-11 flex-row items-center">
      {onBack !== undefined && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={back}
          onPress={onBack}
          className="min-h-11 flex-row gap-1 items-center"
          style={{ width: inset }}
        >
          <Icon name="back" color={leaf} />
          {!compact && <Text className="text-base font-semibold text-leaf">{back}</Text>}
        </Pressable>
      )}
      <Text
        ref={titleRef}
        accessibilityRole="header"
        className={cn("flex-1", pageTitleClass, action === undefined && "text-center")}
        style={[
          {
            ...pageTitleType(width >= 600 ? 26 : 20),
            marginLeft: onBack === undefined && onEdit !== undefined ? inset : 0,
            marginRight: onBack !== undefined && onEdit === undefined ? inset : 0,
          },
          titleStyle,
        ]}
      >
        {title}
      </Text>
      {onEdit !== undefined && (
        <View className="items-end" style={{ width: inset }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Upravit", "Редагувати")}
            onPress={onEdit}
            className="size-11 items-center justify-center"
          >
            <Icon name="pencil" color={leaf} />
          </Pressable>
        </View>
      )}
      {action}
    </View>
  );
}

export function Page({ footer, children, reorderable, ...header }: PageProps) {
  const Scroll = reorderable === true ? ReorderScrollView : ScrollView;
  const { width } = useWindowDimensions();
  const metrics = pageMetrics(width);
  const follow = useFloatingFollow();
  return (
    <View className="flex-1 bg-paper">
      <Scroll
        className="flex-1"
        contentContainerStyle={{ gap: metrics.gap, padding: metrics.padding }}
        keyboardShouldPersistTaps="handled"
        onScroll={() => follow(120)}
        scrollEventThrottle={16}
      >
        <PageHeader {...header} />
        {children}
      </Scroll>
      {footer !== undefined && (
        <View className={cn("gap-2.5 border-t border-line bg-paper", metrics.footer)}>
          {footer}
        </View>
      )}
    </View>
  );
}

export function EmptyState({
  symbol,
  message,
  children,
}: {
  readonly symbol: "emptyCalendar" | "emptyPantry" | "pot" | "bag";
  readonly message: string;
  readonly children?: ReactNode;
}) {
  const { height } = useWindowDimensions();
  // Anchor the message independently of the actions below it. Let short screens scroll.
  const paddingTop = Math.max(0, (height - 480) / 2);
  return (
    <View className="gap-5" style={{ paddingTop }}>
      <View testID="empty-state" className="items-center gap-5">
        <PlaceholderIcon name={symbol} size={96} />
        <Text className="max-w-80 text-center text-base leading-6 text-muted">{message}</Text>
      </View>
      {children}
    </View>
  );
}

/** A large centred mark for access and confirmation states. */
export function Hero({ symbol }: { readonly symbol: SymbolName }) {
  return (
    <View className="min-h-36 items-center justify-center rounded-hero bg-cream">
      <Icon name={symbol} size={66} color={leaf} />
    </View>
  );
}

export function Header({
  deferredClosure,
  onHousehold,
  onHome,
  initials,
}: {
  readonly deferredClosure: boolean;
  readonly onHousehold: () => void;
  readonly onHome: () => void;
  readonly initials: readonly string[];
}) {
  const { height, width } = useWindowDimensions();
  return (
    <View className="shrink-0 bg-cream">
      <View
        className={cn(
          "flex-row items-center justify-between",
          height < 700 ? "py-1" : "py-2.5",
          width <= 365 ? "px-3.5" : "px-5",
        )}
      >
        <Pressable
          accessibilityLabel={t("Ňamko", "Нямко")}
          accessibilityRole="button"
          onPress={onHome}
          className="min-h-11 justify-center"
        >
          <Brand />
        </Pressable>
        <Pressable
          accessibilityLabel={t("Domácnost", "Домівка")}
          accessibilityRole="button"
          onPress={onHousehold}
          className="min-h-11 flex-row items-center"
        >
          {initials.length === 0 && <Icon name="people" color={leaf} />}
          {Arr.map(initials, (letter, index) => (
            <View
              key={index === 0 ? "first" : "second"}
              className={cn(
                "size-9.5 items-center justify-center rounded-full border-2 border-cream",
                index === 0 ? "bg-apricot" : "-ml-2 bg-mint",
              )}
            >
              <Text className={cn("text-sm font-bold", index === 0 ? "text-cocoa" : "text-pine")}>
                {letter}
              </Text>
            </View>
          ))}
          <Text className="ml-2 text-home font-bold text-leaf">{t("Doma", "Вдома")}</Text>
        </Pressable>
      </View>
      <View accessibilityLiveRegion="polite" className="h-6 justify-center px-2">
        {deferredClosure && (
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            className="text-center text-sm font-bold text-warn-ink"
          >
            {t("Minulý nákup čeká na spojení", "Минула покупка чекає на з’єднання")}
          </Text>
        )}
      </View>
    </View>
  );
}
interface NavProps {
  readonly current: string;
  readonly onNavigate: (key: (typeof tabs)[number]["key"]) => void;
  readonly rail: boolean;
}

type NavEntry = (typeof tabs)[number];

export function Nav({ current, onNavigate, rail }: NavProps) {
  const { width } = useWindowDimensions();
  if (rail) return <RailNav current={current} desktop={width >= 1050} onNavigate={onNavigate} />;
  return <PhoneNav current={current} width={width} onNavigate={onNavigate} />;
}

function RailNav({
  current,
  desktop,
  onNavigate,
}: {
  readonly current: string;
  readonly desktop: boolean;
  readonly onNavigate: NavProps["onNavigate"];
}) {
  return (
    <View
      accessibilityRole="tablist"
      className={cn("gap-2 bg-cream py-5.5", desktop ? "w-52.5 px-4.5" : "w-48.5 px-2.5")}
    >
      {Arr.map(tabs, (item) => (
        <RailTab
          key={item.key}
          item={item}
          selected={current === item.key}
          onPress={() => onNavigate(item.key)}
        />
      ))}
    </View>
  );
}

function PhoneNav({
  current,
  width,
  onNavigate,
}: {
  readonly current: string;
  readonly width: number;
  readonly onNavigate: NavProps["onNavigate"];
}) {
  const layout = phoneNavLayout(width);
  return (
    <View accessibilityRole="tablist" className={layout.row}>
      {Arr.map(phoneTabs, (item) => (
        <PhoneTab
          key={item.key}
          item={item}
          selected={current === item.key}
          compact={layout.compact}
          homeSlot={layout.homeSlot}
          onPress={() => onNavigate(item.key)}
        />
      ))}
    </View>
  );
}

function RailTab({
  item,
  selected,
  onPress,
}: {
  readonly item: NavEntry;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={item.label()}
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      className={cn(
        "min-h-12 flex-row items-center gap-2.5 rounded-control p-3",
        selected && "bg-selected",
        item.key === "/household" && "mt-auto",
      )}
    >
      <Icon name={item.symbol} active={selected} color={selected ? "#b32315" : "#596358"} />
      <Text
        numberOfLines={1}
        className={cn("text-rail font-bold", selected ? "text-current-tab" : "text-muted")}
      >
        {item.label()}
      </Text>
    </Pressable>
  );
}

function PhoneTab({
  item,
  selected,
  compact,
  homeSlot,
  onPress,
}: {
  readonly item: NavEntry;
  readonly selected: boolean;
  readonly compact: boolean;
  readonly homeSlot: string;
  readonly onPress: () => void;
}) {
  if (item.key === "/") {
    return (
      <HomeTabButton
        label={item.label()}
        selected={selected}
        compact={compact}
        slotClass={homeSlot}
        onPress={onPress}
      />
    );
  }
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={item.label()}
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      className="min-h-13.5 flex-1 items-center justify-center gap-1 py-2"
    >
      <Icon name={item.symbol} active={selected} color={selected ? "#b32315" : "#596358"} />
      <Text
        numberOfLines={1}
        className={cn(
          "font-bold",
          compact ? "text-tab-compact" : "text-xs",
          selected ? "text-current-tab" : "text-muted",
        )}
      >
        {item.label()}
      </Text>
    </Pressable>
  );
}

function HomeTabButton({
  label,
  selected,
  compact,
  slotClass,
  onPress,
}: {
  readonly label: string;
  readonly selected: boolean;
  readonly compact: boolean;
  readonly slotClass: string;
  readonly onPress: () => void;
}) {
  return (
    <View className={slotClass}>
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        aria-selected={selected}
        onPress={onPress}
        className={cn(
          "items-center justify-center rounded-full border-2 shadow-sm",
          compact ? "size-16" : "size-17",
          selected ? "border-white bg-action" : "border-outline bg-cream",
        )}
      >
        <Icon
          name="home"
          size={compact ? 26 : 28}
          active={selected}
          color={selected ? "#ffffff" : leaf}
        />
      </Pressable>
    </View>
  );
}

const progressTextClass = "px-2 py-0.5 text-center text-xs font-semibold leading-4 tabular-nums";

/** The progress track over the list with a centered count that inverts over the fill. */
export function Progress({
  value,
  label,
  text,
}: {
  readonly value: number;
  readonly label: string;
  readonly text: string;
}) {
  const [width, setWidth] = useState(0);
  const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      className="relative min-h-6 justify-center overflow-hidden rounded-full bg-track"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <Text aria-hidden className={cn(progressTextClass, "text-good-ink")} numberOfLines={1}>
        {text}
      </Text>
      <View
        className="absolute inset-y-0 left-0 overflow-hidden bg-progress"
        style={{ width: `${clamped * 100}%` }}
      >
        {clamped > 0 && width > 0 && (
          <View aria-hidden className="absolute inset-y-0 left-0 justify-center" style={{ width }}>
            <Text className={cn(progressTextClass, "text-white")} numberOfLines={1}>
              {text}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}
