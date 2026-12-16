import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { fork } from "../runtime/request-intent";

export function useReducedMotion(): boolean {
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
