import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { HostInstance } from "react-native";
import { makeMutable, useAnimatedStyle } from "react-native-reanimated";
import {
  createFlightStore,
  type Direction,
  type Endpoint,
  endpointOf,
  type Frames,
  fade,
  hiddenBy,
  type Pair,
  type Rect,
  type Role,
  startProgress,
} from "./shared-photo";

export const flights = createFlightStore();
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

/**
 * Registers a card or hero once it has laid out. `frames` turns its measured photo and title
 * rects into flight frames.
 */
export function useFlightEndpoint({
  role,
  key,
  frames,
}: {
  readonly role: Role;
  readonly key: string;
  readonly frames: (pair: Pair) => Frames;
}) {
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
  const [laidOut, setLaidOut] = useState(false);
  useEffect(
    () => (laidOut === true ? flights.register(role, key, endpoint) : undefined),
    [laidOut, role, key, endpoint],
  );
  return {
    photo: photo satisfies RefObject<HostInstance | null>,
    title: title satisfies RefObject<HostInstance | null>,
    onLayout: () => setLaidOut(true),
    measure: endpoint.measure,
  };
}

/**
 * Measures the source and starts a flight, then navigates. Reduced motion, a flight already in
 * the air or an unmeasurable source navigate without motion.
 */
export function launchFlight({
  measure,
  reduced,
  go,
  ...flight
}: {
  readonly key: string;
  readonly photo: string;
  readonly title: string;
  readonly direction: Direction;
  readonly measure: Endpoint["measure"];
  readonly reduced: boolean;
  readonly go: () => void;
}) {
  if (reduced || flights.flight() !== undefined) return go();
  measure((from) => {
    if (from !== undefined) {
      progress.set(startProgress(flight.direction));
      active.set(1);
      flights.launch({ ...flight, from });
    }
    go();
  });
}
