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
import { sectionEntry } from "../../ui/navigation";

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
interface ScreenNavigation {
  readonly addListener: (event: "transitionEnd", listener: () => void) => () => void;
}

function useAppeared(navigation: ScreenNavigation) {
  const [appeared, setAppeared] = useState<boolean>(Platform.OS !== "android");
  useLayoutEffect(() => {
    if (appeared) return;
    const show = () => setAppeared(true);
    const unsubscribe = navigation.addListener("transitionEnd", show);
    // Initial routes can be mounted without a transition event.
    const cancel = fork(Effect.sleep("600 millis").pipe(Effect.map(show)));
    return () => {
      cancel();
      unsubscribe();
    };
  }, [navigation, appeared]);
  return appeared;
}

export function SectionView({
  children,
  navigation,
}: {
  readonly children: ReactNode;
  readonly navigation: ScreenNavigation;
}) {
  const focused = useIsFocused();
  const transition = useContext(Transition);
  const appeared = useAppeared(navigation);
  const [offset] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    if (transition === undefined) return;
    const { last, current, enabled } = transition;
    const entry = sectionEntry({ from: last.current, to: current, focused, enabled, appeared });
    offset.setValue(entry.offset);
    if (!entry.ready) return;
    last.current = current;
    if (entry.offset !== 0) return animateEntry(offset);
  }, [transition, focused, offset, appeared]);
  return (
    <Animated.View
      testID={focused ? "section-view" : undefined}
      style={{ ...StyleSheet.absoluteFill, transform: [{ translateY: offset }] }}
    >
      {children}
    </Animated.View>
  );
}

function animateEntry(offset: Animated.Value) {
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
