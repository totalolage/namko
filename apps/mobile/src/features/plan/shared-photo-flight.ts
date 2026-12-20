import * as Effect from "effect/Effect";
import { useNavigation } from "expo-router";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostInstance } from "react-native";
import {
  Easing,
  makeMutable,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { fork } from "../../runtime/request-intent";
import { curves, durations } from "../../ui/motion";
import {
  arrivingPhoto,
  beginFlight,
  createFlightStore,
  type Direction,
  endpointOf,
  type Frames,
  fade,
  hiddenBy,
  ingredientsAction,
  ingredientsFrame,
  landingMillis,
  type Pair,
  type Rect,
  type Role,
  startProgress,
} from "./shared-photo";
import { useResolvedSurfaceSource } from "./use-resolved-surface-source";

export const flights = createFlightStore((clear) => {
  fork(Effect.sleep(`${landingMillis} millis`).pipe(Effect.map(clear)));
});
/** 0 at the card, 1 at the hero. */
export const progress = makeMutable(0);
/** 1 while a flight is waiting or flying, so faded screens stay fully opaque otherwise. */
const active = makeMutable(0);

flights.subscribe(() => {
  const flight = flights.flight();
  if (flight === undefined) active.set(0);
});

const current = () => flights.flight();

/** Whether this recipe's photo and title should hide behind the overlay. */
export function useFlightHidden(key: string) {
  return hiddenBy(key)(useSyncExternalStore(flights.subscribe, current, current));
}

/** Opacity for the content around an endpoint while a flight runs. */
export function useFlightFade(role: Role) {
  return useAnimatedStyle(() => ({
    opacity: active.get() === 1 ? fade({ role, p: progress.get() }) : 1,
  }));
}

function readRect(view: HostInstance | null, done: (rect: Rect | undefined) => void) {
  if (view === null) return done(undefined);
  view.measureInWindow((x, y, width, height) => done({ x, y, width, height }));
}

function useEndpointSource(role: Role, key: string, photoId: string) {
  const resolved = useResolvedSurfaceSource({
    id: photoId,
    entity: { kind: "recipe", id: key },
    variant: "hero",
  });
  // The destination may still be reading its illustration after the overlay unmounts.
  const [arrival, setArrival] = useState(() =>
    arrivingPhoto({ flight: flights.arrival(), role, key }),
  );
  useEffect(() => {
    if (resolved.kind !== "loading") setArrival(undefined);
  }, [resolved.kind]);
  return resolved.kind === "loading" && arrival !== undefined ? arrival : resolved;
}

/**
 * Registers a card or hero once it has laid out. `frames` turns its measured photo and title
 * rects into flight frames.
 */
export function useFlightEndpoint({
  role,
  photoId,
  key,
  frames,
}: {
  readonly role: Role;
  readonly photoId: string;
  readonly key: string;
  readonly frames: (pair: Pair) => Frames;
}) {
  const navigation = useNavigation();
  const photo = useRef<HostInstance>(null);
  const title = useRef<HostInstance>(null);
  const build = useRef(frames);
  build.current = frames;
  const [endpoint] = useState(() =>
    endpointOf({
      read: (part, done) => readRect((part === "photo" ? photo : title).current, done),
      frames: () => build.current,
    }),
  );
  const [laidOut, setLaidOut] = useState<boolean>(false);
  useEffect(
    () => (laidOut === true ? flights.register(role, key, endpoint) : undefined),
    [laidOut, role, key, endpoint],
  );
  return {
    source: useEndpointSource(role, key, photoId),
    photo: photo satisfies RefObject<HostInstance | null>,
    title: title satisfies RefObject<HostInstance | null>,
    onLayout: () => setLaidOut(true),
    measure: endpoint.measure,
    focused: () => navigation.isFocused(),
  };
}

const ingredientsClipDeadline =
  landingMillis + durations.ingredientsDelay + durations.ingredientsEnter + 150;

const ingredientsEnterEasing = Easing.bezier(...curves.out);
const ingredientsExitEasing = Easing.bezier(...curves.exit);

/**
 * Choreographs the ingredients list sliding down from below the hero photo.
 * Clips only while animating so lifted rows and shadows stay unclipped during drag-to-reorder.
 */
export function useIngredientsEntrance({
  key,
  reduced,
}: {
  readonly key: string;
  readonly reduced: boolean;
}) {
  const flight = useSyncExternalStore(flights.subscribe, current, current);
  const reveal = useSharedValue(reduced ? 1 : 0);
  const [clipping, setClipping] = useState<boolean>(!reduced);
  const started = useRef(false);

  useLayoutEffect(() => {
    const action = ingredientsAction({ key, flight, reduced, started: started.current });
    applyIngredientsAction({ action, reveal, started, setClipping });
  }, [key, flight, reduced, reveal]);

  useClipDeadline(clipping, reduced, setClipping);
  return { style: useAnimatedStyle(() => ingredientsFrame(reveal.get())), clipping };
}

function applyIngredientsAction({
  action,
  reveal,
  started,
  setClipping,
}: {
  readonly action: ReturnType<typeof ingredientsAction>;
  readonly reveal: SharedValue<number>;
  readonly started: RefObject<boolean>;
  readonly setClipping: (value: boolean) => void;
}) {
  if (action.kind === "wait") return;
  if (action.kind === "instant") return settleInstant(reveal, started, setClipping);
  if (action.kind === "cancel") return cancelIngredientsEnter(reveal, setClipping);
  started.current = true;
  runIngredientsEnter(reveal, action.delay, setClipping);
}

function settleInstant(
  reveal: SharedValue<number>,
  started: RefObject<boolean>,
  setClipping: (value: boolean) => void,
) {
  started.current = true;
  reveal.set(1);
  setClipping(false);
}

function cancelIngredientsEnter(
  reveal: SharedValue<number>,
  setClipping: (value: boolean) => void,
) {
  setClipping(true);
  reveal.set(
    withTiming(0.5, { duration: durations.ingredientsExit, easing: ingredientsExitEasing }),
  );
}

function useClipDeadline(
  clipping: boolean,
  reduced: boolean,
  setClipping: (value: boolean) => void,
) {
  useEffect(() => {
    if (!clipping || reduced) return;
    return fork(
      Effect.sleep(`${ingredientsClipDeadline} millis`).pipe(
        Effect.andThen(Effect.sync(() => setClipping(false))),
      ),
    );
  }, [clipping, reduced, setClipping]);
}

function runIngredientsEnter(
  reveal: SharedValue<number>,
  delay: number,
  setClipping: (value: boolean) => void,
) {
  setClipping(true);
  reveal.set(0);
  const enter = withTiming(
    1,
    { duration: durations.ingredientsEnter, easing: ingredientsEnterEasing },
    (finished) => {
      if (finished === true) scheduleOnRN(setClipping, false);
    },
  );
  reveal.set(delay > 0 ? withDelay(delay, enter) : enter);
}

/**
 * Measures the source and starts a flight, then navigates. Reduced motion, a flight already in
 * the air or an unmeasurable source navigate without motion.
 */
export function launchFlight({
  endpoint,
  reduced,
  go,
  ...flight
}: {
  readonly key: string;
  readonly endpoint: ReturnType<typeof useFlightEndpoint>;
  readonly title: string;
  readonly direction: Direction;
  readonly reduced: boolean;
  readonly go: () => void;
}) {
  const photo = endpoint.source;
  if (flights.overlay() !== flights.flight()) return;
  const skipMotion = () => flights.navigate({ ...flight, photo }, go);
  if (reduced || flights.flight() !== undefined || photo.kind === "loading") return skipMotion();
  endpoint.measure((from) => {
    if (flights.overlay() !== undefined) return;
    if (from === undefined) return skipMotion();
    progress.set(startProgress(flight.direction));
    beginFlight({
      store: flights,
      overlay: { ...flight, photo, from, to: undefined },
      focused: endpoint.focused,
      activate: () => active.set(1),
      go,
    });
  });
}
