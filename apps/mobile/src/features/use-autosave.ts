import type * as Effect from "effect/Effect";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { fork, type RequestServices } from "../runtime/request-intent";
import { type AutosaveOutcome, createAutosave } from "./autosave";

/** Binds an autosave effect to screen focus and unmount without interrupting flushed writes. */
export function useAutosave(
  build: (mounted: () => boolean) => Effect.Effect<AutosaveOutcome, never, RequestServices>,
) {
  const focused = useIsFocused();
  const [error, setError] = useState("");
  const mounted = useRef<boolean>(true);
  const [controller] = useState(() =>
    createAutosave({
      fork,
      onError: setError,
      save: build(() => mounted.current),
    }),
  );
  useEffect(() => disposeOnUnmount(mounted, controller.dispose), [controller]);
  useEffect(() => flushOnBlur(focused, controller.flush), [focused, controller]);
  return { schedule: controller.schedule, flush: controller.flush, error };
}

function disposeOnUnmount(mounted: { current: boolean }, dispose: () => void) {
  return () => {
    mounted.current = false;
    dispose();
  };
}

function flushOnBlur(focused: boolean, flush: () => void) {
  if (!focused) flush();
}
