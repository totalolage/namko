import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState, Platform } from "react-native";
import { fork, type RequestServices } from "../../runtime/request-intent";
import { type ClientState, type Edit, projectAt } from "../core";
import { host } from "./app-session";
import { sameJournal, watchForeground } from "./foreground";
import { initialState } from "./gate";
import { browserWake, canWake, foregroundWake } from "./wake";

/** The client state and whether the last local write failed. */
export const useSession = () => useSyncExternalStore(host.subscribe, host.snapshot, host.snapshot);

const readClock = () => DateTime.toEpochMillis(DateTime.nowUnsafe());

function useForeground(refresh: () => void) {
  useEffect(() => {
    const page = Platform.OS === "web" ? Reflect.get(globalThis, "document") : undefined;
    return watchForeground({ app: AppState, page })(refresh);
  }, [refresh]);
}

function useSessionTime(operations: ClientState["operations"]) {
  const [clock, setClock] = useState(() => ({ operations, now: readClock() }));
  const refresh = useCallback(() => {
    const now = readClock();
    setClock((previous) => ({ ...previous, now }));
  }, []);
  useForeground(refresh);
  if (sameJournal({ previous: clock.operations, next: operations })) return clock.now;
  const now = readClock();
  setClock({ operations, now });
  return now;
}

/** One shared clock for the whole stack. Navigating or rendering does not age a basket. */
export function useProjection() {
  const snapshot = useSession();
  const { operations, membership } = snapshot.client;
  const now = useSessionTime(operations);
  const list = useMemo(() => projectAt(now)(operations), [operations, now]);
  return { snapshot, list, membership };
}

export const Projection = createContext<ReturnType<typeof useProjection>>({
  snapshot: { client: initialState, failed: false },
  list: projectAt(0)([]),
  membership: "",
});

export const useHousehold = () => useContext(Projection);

/** Records intents locally in order. Sync happens in the background. */
export function useSend() {
  return useCallback((...edits: readonly Edit[]) => {
    fork(Effect.forEach(edits, host.send, { discard: true, concurrency: 1 }));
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

/** Tries the connection now instead of at the next scheduled retry, then repeats the load. */
export const useRetry = (load: () => void) =>
  useCallback(() => {
    fork(host.wake);
    load();
  }, [load]);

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
