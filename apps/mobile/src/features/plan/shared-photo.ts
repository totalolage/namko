/** The photo and title one recipe shares between its cookbook card and its recipe screen. */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Window rects of a photo and its title, with the title's font size. */
export interface Frames {
  readonly photo: Rect;
  readonly title: Rect;
  readonly size: number;
  readonly radius: number;
  readonly counter?: boolean;
}

/** The card sits in the cookbook; the hero heads the recipe screen. */
export type Role = "card" | "hero";

/** Progress runs from the card (0) to the hero (1) in both directions. */
export type Direction = "open" | "close";

export interface Flight {
  readonly key: string;
  readonly photo: string;
  readonly title: string;
  readonly direction: Direction;
  readonly from: Frames;
  readonly to: Frames | undefined;
}

export const flightMillis = 390;
/** A destination that has not laid out by then is abandoned without motion. */
export const landingMillis = 600;

export const destination = (direction: Direction): Role => (direction === "open" ? "hero" : "card");
export const startProgress = (direction: Direction) => (direction === "open" ? 0 : 1);
export const endProgress = (direction: Direction) => 1 - startProgress(direction);

const mix = (from: number, to: number, p: number) => {
  "worklet";
  return from + (to - from) * p;
};

const clamp = (value: number) => {
  "worklet";
  return Math.min(1, Math.max(0, value));
};

/** Card and hero frames of one flight, oriented by role rather than by direction. */
export interface Ends {
  readonly card: Frames;
  readonly hero: Frames;
}

/** The flying photo: card and hero rects blend, and the corner radius with them. */
export function photoFrame({ card, hero, p }: Ends & { readonly p: number }) {
  "worklet";
  return {
    left: mix(card.photo.x, hero.photo.x, p),
    top: mix(card.photo.y, hero.photo.y, p),
    width: mix(card.photo.width, hero.photo.width, p),
    height: mix(card.photo.height, hero.photo.height, p),
    borderRadius: mix(card.radius, hero.radius, p),
  };
}

/** Both layouts follow the same center. Blend between them without rewrapping either in flight. */
export function titleFrame({
  card,
  hero,
  role,
  p,
}: Ends & { readonly role: Role; readonly p: number }) {
  "worklet";
  const source = role === "card" ? card : hero;
  const { width, height } = source.title;
  const centerX = mix(card.title.x + card.title.width / 2, hero.title.x + hero.title.width / 2, p);
  const centerY = mix(
    card.title.y + card.title.height / 2,
    hero.title.y + hero.title.height / 2,
    p,
  );
  const heading = clamp((p - 0.4) * 5);
  return {
    width,
    opacity: role === "card" ? 1 - heading : heading,
    transform: [
      { translateX: centerX - width / 2 },
      { translateY: centerY - height / 2 },
      { scale: mix(card.size, hero.size, p) / source.size },
    ] as const,
  };
}

/** The cookbook fades out early and the recipe body fades in late, so their text never overlaps. */
export function fade({ role, p }: { readonly role: Role; readonly p: number }) {
  "worklet";
  return role === "card" ? clamp(1 - p * 2.8) : clamp((p - 0.36) * 1.6);
}

/** Window rects of a photo and its title. */
export interface Pair {
  readonly photo: Rect;
  readonly title: Rect;
}

export const cardFrames = ({ photo, title }: Pair): Frames => ({
  photo,
  title,
  size: 16,
  radius: 12,
});

/** Matches the page header's type ramp. */
export const heroFrames =
  (windowWidth: number) =>
  ({ photo, title }: Pair): Frames => ({
    photo,
    title,
    size: windowWidth >= 600 ? 26 : 20,
    radius: 16,
  });

/** A measurement is usable only once the view has a size on screen. */
export const measured = (rect: Rect) => rect.width > 0 && rect.height > 0;

/** An endpoint reports its frames once it can, or undefined when it cannot be measured. */
export interface Endpoint {
  readonly measure: (done: (frames: Frames | undefined) => void) => void;
}

/** Reads one window rect of an endpoint, or undefined when its view is gone. */
export type ReadRect = (part: keyof Pair, done: (rect: Rect | undefined) => void) => void;

const usable = (rect: Rect | undefined) =>
  rect !== undefined && measured(rect) ? rect : undefined;

/** An endpoint that measures its photo, then its title, and fails if either has no size. */
export const endpointOf = ({
  read,
  frames,
}: {
  readonly read: ReadRect;
  readonly frames: () => (pair: Pair) => Frames;
}): Endpoint => ({
  measure: (done) =>
    read("photo", (photo) => {
      const photoRect = usable(photo);
      if (photoRect === undefined) return done(undefined);
      read("title", (title) => {
        const titleRect = usable(title);
        done(
          titleRect === undefined ? undefined : frames()({ photo: photoRect, title: titleRect }),
        );
      });
    }),
});

const endpointKey = (role: Role, key: string) => `${role}:${key}`;

/** One flight at a time, and the card and hero endpoints that may take part. */
export function createFlightStore() {
  let flight: Flight | undefined;
  const endpoints = new Map<string, Endpoint>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    flight: () => flight,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    endpoint: (role: Role, key: string) => endpoints.get(endpointKey(role, key)),
    /** The latest registration for a role and recipe wins; its cleanup removes only itself. */
    register: (role: Role, key: string, endpoint: Endpoint) => {
      const id = endpointKey(role, key);
      endpoints.set(id, endpoint);
      notify();
      return () => {
        if (endpoints.get(id) === endpoint) endpoints.delete(id);
      };
    },
    /** Starts a flight unless one is already in the air. */
    launch: (next: Omit<Flight, "to">) => {
      if (flight !== undefined) return false;
      flight = { ...next, to: undefined };
      notify();
      return true;
    },
    land: (key: string, to: Frames) => {
      if (flight?.key !== key || flight.to !== undefined) return;
      flight = { ...flight, to };
      notify();
    },
    finish: () => {
      if (flight === undefined) return;
      flight = undefined;
      notify();
    },
  };
}

type FlightStore = ReturnType<typeof createFlightStore>;

/**
 * Lands a waiting flight once its destination registers: one measurement, run by `frame` after
 * the next layout. An unmeasurable destination ends the flight. Returns the unsubscribe.
 */
export function awaitLanding({
  store,
  flight,
  frame,
}: {
  readonly store: FlightStore;
  readonly flight: Flight;
  readonly frame: (run: () => void) => void;
}) {
  let asked = false;
  const attempt = () => {
    const endpoint = store.endpoint(destination(flight.direction), flight.key);
    if (asked || endpoint === undefined) return;
    asked = true;
    frame(() =>
      endpoint.measure((to) => {
        if (store.flight() !== flight) return;
        if (to === undefined) store.finish();
        else store.land(flight.key, to);
      }),
    );
  };
  const stop = store.subscribe(attempt);
  attempt();
  return stop;
}

/** Ends the flight only if it is still the one that started the timer. */
export const abandon =
  ({ store, flight }: { readonly store: FlightStore; readonly flight: Flight }) =>
  () => {
    if (store.flight() === flight) store.finish();
  };

/** Endpoints of the recipe in flight stay hidden behind the overlay until it lands. */
export const hiddenBy = (key: string) => (flight: Flight | undefined) => flight?.key === key;

export function rolesOf(flight: Flight): Ends | undefined {
  if (flight.to === undefined) return undefined;
  return flight.direction === "open"
    ? { card: flight.from, hero: flight.to }
    : { card: flight.to, hero: flight.from };
}
