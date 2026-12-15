import * as Effect from "effect/Effect";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { fork } from "../runtime/request-intent";
import { entryDirection } from "./navigation";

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
  const [offset] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    const direction = entryDirection({ from: last.current, to: current });
    last.current = current;
    if (!rail || reduced || direction === 0) {
      offset.setValue(0);
      return;
    }
    // A lower destination enters from below. Keep the navigator mounted across resizes.
    offset.setValue(direction * 56);
    const motion = Animated.timing(offset, {
      toValue: 0,
      duration: 230,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    });
    motion.start();
    return () => motion.stop();
  }, [current, rail, reduced, offset]);
  return (
    <View className="min-h-0 flex-1 overflow-hidden">
      <Animated.View
        testID="section-pane"
        style={{ ...StyleSheet.absoluteFill, transform: [{ translateY: offset }] }}
      >
        {children}
      </Animated.View>
    </View>
  );
}
