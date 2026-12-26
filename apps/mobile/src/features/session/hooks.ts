import * as Effect from "effect/Effect";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import { fork, type RequestServices } from "../../runtime/request-intent";
import { type Intent, project } from "../core";
import { host } from "./app-session";
import { browserWake, canWake, foregroundWake } from "./wake";

/** The client state and whether the last local write failed. */
export const useSession = () => useSyncExternalStore(host.subscribe, host.snapshot, host.snapshot);

/** The projected household for the active membership. */
export function useHousehold() {
  const snapshot = useSession();
  const { operations, membership } = snapshot.client;
  const list = useMemo(() => project(operations), [operations]);
  return { snapshot, list, membership };
}

/** Records intents locally in order. Sync happens in the background. */
export function useSend() {
  return useCallback((...intents: readonly Intent[]) => {
    fork(Effect.forEach(intents, host.send, { discard: true, concurrency: 1 }));
  }, []);
}

/** Starts the session for the app's lifetime and stops it on unmount. */
export const startSession = () => {
  const cancel = fork(host.start);
  const wake = () => {
    if (canWake(host.snapshot().client.status)) fork(host.wake);
  };
  const unsubscribe = subscribeWake(wake);
  return () => {
    unsubscribe();
    cancel();
    fork(host.stop);
  };
};

function subscribeWake(wake: () => void) {
  if (Platform.OS === "web")
    return browserWake({ window: globalThis, page: Reflect.get(globalThis, "document"), wake });
  const subscription = AppState.addEventListener(
    "change",
    foregroundWake({ initial: AppState.currentState, wake }),
  );
  return () => subscription.remove();
}

/** Rechecks access or retries the first sync. */
export const retrySession = () => {
  fork(host.retry);
};

/** The state of an online-only request (sign-in and household decisions). */
export type RequestState<A> =
  | { readonly _tag: "idle" }
  | { readonly _tag: "pending" }
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "failed" };

/** Runs one online request at a time. Any failure shows as `failed`, offline included. */
export function useRequest<A>() {
  const [state, setState] = useState<RequestState<A>>({ _tag: "idle" });
  const run = useCallback(<E>(effect: Effect.Effect<A, E, RequestServices>) => {
    setState({ _tag: "pending" });
    fork(
      effect.pipe(
        Effect.match({
          onFailure: () => setState({ _tag: "failed" }),
          onSuccess: (value) => setState({ _tag: "done", value }),
        }),
      ),
    );
  }, []);
  return [state, run] as const;
}

/** A request's value once it has loaded. */
export const loaded = <A>(state: RequestState<A>) =>
  state._tag === "done" ? state.value : undefined;
