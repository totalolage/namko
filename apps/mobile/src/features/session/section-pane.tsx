import * as Effect from "effect/Effect";
import { useIsFocused } from "expo-router";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { fork } from "../../runtime/request-intent";
import { entryDirection } from "../../ui/navigation";

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    const cancel = fork(
      Effect.tryPromise({
        try: () => AccessibilityInfo.isReduceMotionEnabled(),
        catch: () => "unavailable",
      }).pipe(
        Effect.match({ onFailure: () => true, onSuccess: (value) => value }),
        Effect.map(setReduced),
      ),
    );
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      cancel();
      subscription.remove();
    };
  }, []);
  return reduced;
}

const Transition = createContext<
  | {
      readonly current: string;
      readonly last: RefObject<string>;
      readonly enabled: boolean;
    }
  | undefined
>(undefined);

export function SectionPane({
  current,
  rail,
  children,
}: {
  readonly current: string;
  readonly rail: boolean;
  readonly children: ReactNode;
}) {
  const last = useRef(current);
  const reduced = useReducedMotion();
  const value = useMemo(
    () => ({ current, last, enabled: rail && !reduced }),
    [current, rail, reduced],
  );
  return (
    <View testID="section-pane" className="min-h-0 flex-1 overflow-hidden">
      <Transition.Provider value={value}>{children}</Transition.Provider>
    </View>
  );
}

// Android keeps the outgoing fragment visible while mounting its replacement.
// Give each screen its own offset so only the destination can move.
export function SectionView({ children }: { readonly children: ReactNode }) {
  const focused = useIsFocused();
  const transition = useContext(Transition);
  const [offset] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    if (!focused || transition === undefined) {
      offset.setValue(0);
      return;
    }
    const { last, current, enabled } = transition;
    const direction = entryDirection({ from: last.current, to: current });
    last.current = current;
    return animateEntry(offset, enabled ? direction : 0);
  }, [transition, focused, offset]);
  return (
    <Animated.View
      testID={focused ? "section-view" : undefined}
      style={{ ...StyleSheet.absoluteFill, transform: [{ translateY: offset }] }}
    >
      {children}
    </Animated.View>
  );
}

function animateEntry(offset: Animated.Value, direction: number) {
  if (direction === 0) {
    offset.setValue(0);
    return;
  }
  // A lower destination enters from below. Keep the navigator mounted across resizes.
  offset.setValue(direction * 56);
  const motion = Animated.timing(offset, {
    toValue: 0,
    duration: 300,
    easing: Easing.inOut(Easing.quad),
    useNativeDriver: Platform.OS !== "web",
    isInteraction: false,
  });
  motion.start();
  return () => motion.stop();
}
