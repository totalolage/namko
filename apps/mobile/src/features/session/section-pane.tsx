import * as Effect from "effect/Effect";
import { useIsFocused } from "expo-router";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { fork } from "../../runtime/request-intent";
import { curves, durations } from "../../ui/motion";
import { phoneDistance, sectionDistance, sectionEntry } from "../../ui/navigation";

type Active = RefObject<Animated.Value | null>;

const Transition = createContext<
  | {
      readonly current: string;
      readonly last: RefObject<string>;
      readonly enabled: boolean;
      readonly rail: boolean;
      readonly active: Active;
    }
  | undefined
>(undefined);

export function SectionPane({
  current,
  active,
  reduced,
  rail,
  children,
}: {
  readonly current: string;
  readonly rail: boolean;
  readonly children: ReactNode;
  readonly active: Active;
  readonly reduced: boolean;
}) {
  const last = useRef(current);

  const value = useMemo(
    () => ({ current, last, enabled: !reduced, rail, active }),
    [current, rail, reduced, active],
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

function useSectionEntry(offset: Animated.Value, focused: boolean, appeared: boolean) {
  const transition = useContext(Transition);
  useLayoutEffect(() => {
    if (transition === undefined) return;
    const { last, current, enabled, rail } = transition;
    const entry = sectionEntry({
      from: last.current,
      to: current,
      focused,
      enabled,
      appeared,
      rail,
    });
    if (!focused) return;
    offset.setValue(entry.offset);
    if (!entry.ready) return;
    last.current = current;
    if (entry.offset !== 0) return animateEntry(offset, transition.rail);
  }, [transition, focused, offset, appeared]);
}

function useActiveScreen(active: Active | undefined, offset: Animated.Value, focused: boolean) {
  useLayoutEffect(() => {
    if (active === undefined || !focused) return;
    active.current = offset;
    return () => {
      if (active.current === offset) active.current = null;
      offset.stopAnimation();
    };
  }, [active, focused, offset]);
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
  useSectionEntry(offset, focused, appeared);
  useActiveScreen(transition?.active, offset, focused);
  const style =
    transition?.rail === true
      ? { transform: [{ translateY: offset }] }
      : {
          transform: [{ translateX: Animated.multiply(offset, phoneDistance / sectionDistance) }],
          opacity: offset.interpolate({
            inputRange: [-sectionDistance, 0, sectionDistance],
            outputRange: [0, 1, 0],
            extrapolate: "clamp",
          }),
        };
  return (
    <Animated.View
      testID={focused ? "section-view" : undefined}
      style={[StyleSheet.absoluteFill, style]}
    >
      {children}
    </Animated.View>
  );
}

function animateEntry(offset: Animated.Value, rail: boolean) {
  const motion = Animated.timing(offset, {
    toValue: 0,
    duration: rail ? durations.short : durations.quick,
    easing: Easing.bezier(...curves.out),
    useNativeDriver: Platform.OS !== "web",
    isInteraction: false,
  });
  motion.start();
  return () => motion.stop();
}
