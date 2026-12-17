import * as Arr from "effect/Array";

/** Schedules work for the next frame: requestAnimationFrame in the app, a fake in tests. */
export interface Frames {
  readonly request: (run: () => void) => number;
  readonly cancel: (id: number) => void;
}

/** Roughly one frame at 60 Hz. */
const frameMs = 16;

/**
 * Measures once now, then on every frame for as long as the latest burst asks. Bursts overlap
 * by extending the deadline, never by stacking loops, and nothing runs between bursts.
 */
export function followBursts({
  measure,
  frames,
}: {
  readonly measure: () => void;
  readonly frames: Frames;
}) {
  let left = 0;
  let pending: number | undefined;
  let live = true;
  const tick = () => {
    pending = undefined;
    if (!live) return;
    measure();
    left -= 1;
    if (left > 0) pending = frames.request(tick);
  };
  return {
    follow: (ms: number) => {
      left = Math.max(left, Math.ceil(ms / frameMs));
      if (pending === undefined) tick();
    },
    stop: () => {
      live = false;
      if (pending !== undefined) frames.cancel(pending);
    },
  };
}

/** A tiny broadcast: the host tells every open list to follow its anchor for a while. */
export function followers() {
  const listeners = new Set<(ms: number) => void>();
  return {
    follow: (ms: number) => {
      for (const listener of listeners) listener(ms);
    },
    onFollow: (listener: (ms: number) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Runs `run` once both views are mounted. */
export function whenMounted<Host, Target>({
  host,
  target,
  run,
}: {
  readonly host: Host | null;
  readonly target: Target | null;
  readonly run: (host: Host, target: Target) => void;
}) {
  if (host !== null && target !== null) run(host, target);
}

interface ListenerOptions {
  readonly capture: boolean;
  readonly passive: boolean;
}

export interface EventSource {
  readonly addEventListener: (type: string, listener: () => void, options: ListenerOptions) => void;
  readonly removeEventListener: (
    type: string,
    listener: () => void,
    options: ListenerOptions,
  ) => void;
}

/** Subscribes `run` to each event on each present source, returning one cleanup. */
export function listen({
  events,
  run,
}: {
  readonly events: readonly (readonly [EventSource | undefined, string])[];
  readonly run: () => void;
}) {
  const options = { capture: true, passive: true };
  const present = Arr.flatMap(events, ([source, type]) =>
    source === undefined ? [] : [{ source, type }],
  );
  for (const { source, type } of present) source.addEventListener(type, run, options);
  return () => {
    for (const { source, type } of present) source.removeEventListener(type, run, options);
  };
}

/** The part of a DOM keyboard event the Escape guard reads and stops. */
export interface KeyEvent {
  readonly key: string;
  readonly preventDefault: () => void;
  readonly stopPropagation: () => void;
}

/**
 * Escape closes an open list before anything else sees it. A modal sheet listens for Escape on
 * keyup, so the keyup that follows a consumed keydown is swallowed too.
 */
export function escapeGuard(dismiss: () => boolean) {
  let swallow = false;
  return {
    down: (event: KeyEvent) => {
      if (event.key !== "Escape" || !dismiss()) return;
      swallow = true;
      event.preventDefault();
      event.stopPropagation();
    },
    up: (event: KeyEvent) => {
      if (event.key !== "Escape" || !swallow) return;
      swallow = false;
      event.stopPropagation();
    },
  };
}
