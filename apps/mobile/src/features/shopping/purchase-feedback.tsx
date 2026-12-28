import * as Effect from "effect/Effect";
import {
  type ComponentRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Animated, BackHandler, Easing, Platform, Pressable, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Icon } from "../../ui/art";
import { tactile } from "../../ui/haptics";
import type { Buy, List } from "../core";
import { useLocalizedName } from "../enrichment/hooks";
import { host } from "../session/app-session";
import { useSend } from "../session/hooks";
import { undo } from "./purchase";
import { Latest, type Point, type Receipt, Record, type RecordPurchase } from "./use-purchase";

// Shared by the list and its picker routes. Synced purchases never create a receipt.
export function PurchaseFeedback({ children }: { readonly children: ReactNode }) {
  const [latest, setLatest] = useState<Receipt | undefined>(undefined);
  const record = useCallback<RecordPurchase>((intent, origin) => {
    fork(
      host
        .send(intent)
        .pipe(
          Effect.map(() =>
            host.snapshot().failed ? undefined : setLatest({ purchase: intent.purchase, origin }),
          ),
        ),
    );
  }, []);
  useExpiry(latest, setLatest);
  return (
    <Record.Provider value={record}>
      <Latest.Provider value={latest}>{children}</Latest.Provider>
    </Record.Provider>
  );
}

function useExpiry(
  latest: Receipt | undefined,
  setLatest: Dispatch<SetStateAction<Receipt | undefined>>,
) {
  useEffect(() => {
    if (latest === undefined) return;
    return fork(
      Effect.sleep("5 seconds").pipe(
        Effect.map(() => setLatest((old) => (old === latest ? undefined : old))),
      ),
    );
  }, [latest, setLatest]);
}

export function PurchaseToast({
  buy,
  origin,
  list,
}: {
  readonly buy: Buy;
  readonly origin: Point | undefined;
  readonly list: List;
}) {
  const name = useLocalizedName({
    kind: "ingredient",
    id: buy.item,
    fallbackName: list.catalog.get(buy.item) ?? buy.item,
  });
  const { dismissed, revert } = useQuickUndo(buy);
  if (dismissed === true) return null;
  const message = t(`V košíku: ${name}`, `У кошику: ${name}`);
  const action = t("Klepnutím vrátíte", "Торкніться: повернути");
  return (
    // Float over the list without resizing it. The side gaps keep the tick circles reachable.
    <View pointerEvents="box-none" className="absolute inset-x-16 bottom-3 items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${message}. ${action}`}
        className="min-h-12 max-w-full flex-row items-center gap-3 rounded-full bg-ink py-2 pl-4 pr-5 shadow-lg"
        onPress={tactile(revert)}
      >
        <Arrival origin={origin} />
        <View className="shrink">
          <Text numberOfLines={1} className="text-base font-bold text-white">
            {name}
          </Text>
          <Text numberOfLines={1} className="text-sm text-white">
            {action}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

function useQuickUndo(buy: Buy) {
  const send = useSend();
  const used = useRef<boolean>(false);
  const [dismissed, setDismissed] = useState<boolean>(false);
  const revert = useCallback(() => {
    if (used.current) return false;
    used.current = true;
    setDismissed(true);
    send(undo(buy));
    return true;
  }, [buy, send]);
  useEffect(() => {
    if (Platform.OS !== "android" || dismissed === true) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", revert);
    return () => subscription.remove();
  }, [dismissed, revert]);
  return { dismissed, revert };
}

// Start at the former item icon and land on the cart without delaying the list commit.
function Arrival({ origin }: { readonly origin: Point | undefined }) {
  const target = useRef<ComponentRef<typeof View>>(null);
  const reduced = useReducedMotion();
  const [offset, setOffset] = useState<Point | undefined>(undefined);
  const place = () => {
    if (reduced || offset !== undefined) return;
    const node = target.current;
    if (node === null) return;
    const box = node.getBoundingClientRect();
    setOffset(
      origin === undefined
        ? { left: 0, top: -64 }
        : { left: origin.left + 8 - box.left, top: origin.top + 8 - box.top },
    );
  };
  return (
    <View ref={target} onLayout={place} collapsable={false}>
      <Icon name="cart" size={24} color="white" />
      {offset !== undefined && <FlyingCheck offset={offset} />}
    </View>
  );
}

function FlyingCheck({ offset }: { readonly offset: Point }) {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const motion = Animated.timing(progress, {
      toValue: 1,
      duration: 340,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    });
    motion.start();
    return () => motion.stop();
  }, [progress]);
  const travel = (start: number) =>
    progress.interpolate({ inputRange: [0, 1], outputRange: [start, 0] });
  return (
    <Animated.View
      pointerEvents="none"
      aria-hidden
      style={{
        opacity: progress.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
        transform: [
          { translateX: travel(offset.left) },
          { translateY: travel(offset.top) },
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1.5, 0.6] }) },
        ],
      }}
      className="absolute size-6 items-center justify-center rounded-full bg-leaf"
    >
      <Icon name="check" size={18} color="white" />
    </Animated.View>
  );
}
