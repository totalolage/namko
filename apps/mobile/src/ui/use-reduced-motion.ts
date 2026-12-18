import * as Effect from "effect/Effect";
import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { fork } from "../runtime/request-intent";
import { createReducedMotionStore } from "./reduced-motion";

function initialReduced(): boolean {
  if (Platform.OS !== "web") return true;
  const query = Reflect.get(globalThis, "matchMedia")?.("(prefers-reduced-motion: reduce)");
  return query?.matches === true;
}

const store = createReducedMotionStore({
  initial: initialReduced,
  query: (onResult) => {
    fork(
      Effect.tryPromise({
        try: () => AccessibilityInfo.isReduceMotionEnabled(),
        catch: () => "unavailable",
      }).pipe(
        Effect.match({ onFailure: () => store.snapshot(), onSuccess: (value) => value }),
        Effect.map(onResult),
      ),
    );
  },
  listen: (onChange) => {
    AccessibilityInfo.addEventListener("reduceMotionChanged", onChange);
  },
});

/** Shared OS reduced-motion state, cached across mounts so entering screens animate on frame 1. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}
