export interface ReducedMotionSource {
  readonly initial: () => boolean;
  readonly query: (onResult: (value: boolean) => void) => void;
  readonly listen: (onChange: (value: boolean) => void) => void;
}

/** Caches OS reduced-motion state across mounts so newly mounted screens animate on frame 1. */
export function createReducedMotionStore(source: ReducedMotionSource) {
  let cached = source.initial();
  let started = false;
  const listeners = new Set<() => void>();
  const publish = (value: boolean) => {
    if (cached === value) return;
    cached = value;
    for (const listener of listeners) listener();
  };
  const start = () => {
    if (started) return;
    started = true;
    source.query(publish);
    source.listen(publish);
  };
  return {
    snapshot: () => cached,
    subscribe: (listener: () => void) => {
      start();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
