import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, type SymbolName } from "./art";
import { cn } from "./cn";

const leaf = "#14573b";
const muted = "#596358";
const cocoa = "#763a19";

/** A quiet heading over a group of cards or fields. */
export function GroupLabel({ children }: { readonly children: string }) {
  return (
    <Text
      accessibilityRole="header"
      className="text-xs font-bold tracking-wide text-muted uppercase"
    >
      {children}
    </Text>
  );
}

/** A label and the cards it introduces. */
export function Group({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="px-1">
        <GroupLabel>{label}</GroupLabel>
      </View>
      {children}
    </View>
  );
}

const surfaces = {
  white: "border-line bg-white",
  quiet: "border-line bg-aside",
  cream: "border-line bg-cream",
} as const;

export interface CardProps {
  readonly tone?: keyof typeof surfaces;
  readonly children: ReactNode;
}

export function Card({ tone = "white", children }: CardProps) {
  return <View className={cn(surfaces[tone], "gap-3.5 rounded-card border p-4")}>{children}</View>;
}

/** One card whose rows are divided by hairlines. */
export function RowCard({ children }: { readonly children: ReactNode }) {
  return (
    <View className="overflow-hidden rounded-card border border-line bg-white">{children}</View>
  );
}

export function Divider() {
  return <View className="h-px bg-line" />;
}

const pills = {
  good: { box: "bg-sage", text: "text-good-ink" },
  neutral: { box: "bg-card", text: "text-muted" },
  outline: { box: "border border-line bg-white", text: "text-muted" },
} as const;

export interface PillProps {
  readonly label: string;
  readonly tone?: keyof typeof pills;
}

export function Pill({ label, tone = "neutral" }: PillProps) {
  return (
    <View className={cn(pills[tone].box, "shrink-0 rounded-full px-2.5 py-1")}>
      <Text className={cn(pills[tone].text, "text-xs font-bold")}>{label}</Text>
    </View>
  );
}

/** Confirms a finished save. Live so screen readers hear it. */
export function SavedBadge({ label }: { readonly label: string }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="min-h-9 flex-row items-center gap-2 self-start rounded-full bg-sage px-3.5 py-2"
    >
      <Icon active color={leaf} name="check" size={16} />
      <Text className="shrink text-sm font-bold text-good-ink">{label}</Text>
    </View>
  );
}

const details = {
  muted: "text-muted",
  leaf: "font-semibold text-leaf",
  offline: "text-muted",
} as const;

export interface NavRowProps {
  readonly icon: SymbolName;
  readonly title: string;
  readonly detail: string;
  /** `offline` marks a destination that waits for a connection. */
  readonly tone: keyof typeof details;
  readonly badge: string;
  readonly onPress: () => void;
}

function NavText({ title, detail, tone, badge }: Omit<NavRowProps, "icon" | "onPress">) {
  return (
    <View className="min-w-0 flex-1 gap-0.5">
      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
        <Text className="shrink text-base font-bold text-ink">{title}</Text>
        {badge !== "" && <Pill label={badge} tone="good" />}
      </View>
      <View className="flex-row items-center gap-1.5">
        {tone === "offline" && <Icon color={muted} name="cloud" size={14} />}
        <Text className={cn(details[tone], "shrink text-sm tabular-nums")}>{detail}</Text>
      </View>
    </View>
  );
}

/** A destination inside a `RowCard`. */
export function NavRow({ icon, onPress, ...text }: NavRowProps) {
  const offline = text.tone === "offline";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-18 flex-row items-center gap-3 px-4 py-3.5"
    >
      <View
        className={cn(
          offline ? "bg-card" : "bg-cream",
          "size-10 shrink-0 items-center justify-center rounded-xl",
        )}
      >
        <Icon color={offline ? muted : leaf} name={icon} size={20} />
      </View>
      <NavText {...text} />
      <Icon color={muted} name="go" size={18} />
    </Pressable>
  );
}

/** A destination in a master list. The selected one shows its detail beside the list. */
export function MasterRow({
  icon,
  onPress,
  selected,
  ...text
}: NavRowProps & { readonly selected: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      className={cn(
        selected ? "border-leaf bg-white" : "border-transparent",
        "min-h-18 flex-row items-center gap-3 rounded-card border p-3",
      )}
    >
      <View
        className={cn(
          selected ? "bg-sage" : "bg-white",
          "size-9 shrink-0 items-center justify-center rounded-xl",
        )}
      >
        <Icon color={selected ? leaf : muted} name={icon} size={20} />
      </View>
      <NavText {...text} />
    </Pressable>
  );
}

/** Something waiting for a decision. Without `onPress` it is read only. */
export function PendingCard({
  icon,
  title,
  detail,
  action = "",
  onPress,
}: {
  readonly icon?: SymbolName;
  readonly title: string;
  readonly detail: string;
  readonly action?: string;
  readonly onPress?: (() => void) | undefined;
}) {
  const disabled = onPress === undefined;
  return (
    <Pressable
      accessibilityRole={disabled ? "none" : "button"}
      disabled={disabled}
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-card border border-mint bg-sage p-4"
    >
      {icon !== undefined && (
        <View className="size-10 shrink-0 items-center justify-center rounded-full bg-white">
          <Icon color={leaf} name={icon} size={20} />
        </View>
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-extrabold text-good-ink">{title}</Text>
        <Text className="text-sm text-leaf">{detail}</Text>
        {!disabled && action !== "" && (
          <Text className="pt-1 text-sm font-bold text-leaf underline">{action}</Text>
        )}
      </View>
      {!disabled && <Icon color={leaf} name="go" size={18} />}
    </Pressable>
  );
}

/** One person or address in its own card. A pressable card shows a chevron. */
export function PersonCard({
  name,
  note = "",
  detail,
  tone = "white",
  pill = "",
  onPress,
}: {
  readonly name: string;
  /** Muted text beside the name, such as "you". */
  readonly note?: string;
  readonly detail: string;
  readonly tone?: "white" | "quiet";
  readonly pill?: string;
  readonly onPress?: (() => void) | undefined;
}) {
  const disabled = onPress === undefined;
  return (
    <Pressable
      accessibilityRole={disabled ? "none" : "button"}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        surfaces[tone],
        "min-h-16 flex-row items-center gap-3 rounded-2xl border px-4 py-3",
      )}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-bold text-ink">
          {name}
          {note !== "" && <Text className="font-semibold text-muted"> · {note}</Text>}
        </Text>
        <Text className="text-sm text-muted">{detail}</Text>
      </View>
      {pill !== "" && <Pill label={pill} />}
      {!disabled && <Icon color={muted} name="go" size={18} />}
    </Pressable>
  );
}

/** Children of the card above, set in behind a vertical branch line. */
export function Branch({ children }: { readonly children: ReactNode }) {
  return <View className="ml-3.5 gap-2 border-l-2 border-line pl-3">{children}</View>;
}

/** The signed-in person, or a stand-in icon until they are known. */
export function IdentityCard({
  initial,
  name,
  detail,
}: {
  readonly initial: string;
  readonly name: string;
  readonly detail: string;
}) {
  return (
    <Card tone="cream">
      <View className="flex-row items-center gap-3">
        <View className="size-10.5 shrink-0 items-center justify-center rounded-full bg-apricot">
          {initial === "" ? (
            <Icon color={cocoa} name="user" size={20} />
          ) : (
            <Text aria-hidden className="text-base font-extrabold text-cocoa">
              {initial}
            </Text>
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-base font-bold text-ink">{name}</Text>
          {detail !== "" && <Text className="text-sm text-muted">{detail}</Text>}
        </View>
      </View>
    </Card>
  );
}

/** A quiet fact with its value at the end. */
export function InfoRow({
  icon,
  label,
  value,
}: {
  readonly icon: SymbolName;
  readonly label: string;
  readonly value: string;
}) {
  return (
    <View className="min-h-12 flex-row items-center gap-3 rounded-2xl bg-card px-4 py-3">
      <Icon color={muted} name={icon} size={18} />
      <Text className="min-w-0 flex-1 text-base font-semibold text-ink">{label}</Text>
      <Text className="text-base font-semibold tabular-nums text-muted">{value}</Text>
    </View>
  );
}
