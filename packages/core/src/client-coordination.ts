import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const Notice = Schema.Struct({
  kind: Schema.Literals(["journal", "session", "logout", "enrichment"]),
  membership: Schema.NonEmptyString,
  generation: Schema.Int,
});
export type Notice = typeof Notice.Type;
const decode = Schema.decodeUnknownOption(Notice, { onExcessProperty: "error" });
type LockResult<A> = { kind: "acquired"; value: A } | { kind: "busy" | "unsupported" };
interface RequestOptions {
  readonly wait: boolean;
}
type Listener = (notice: Notice) => void;

export interface ClientCoordination {
  readonly locksAvailable: boolean;
  readonly withLock: <A, E, R>(
    name: string,
    options: RequestOptions,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<LockResult<A>, E, R>;
  readonly subscribe: (listener: Listener, hidden: () => void) => () => void;
  readonly notify: (notice: Notice) => Effect.Effect<void>;
  readonly online: Effect.Effect<boolean>;
  readonly visible: Effect.Effect<boolean>;
}

export function localCoordination(): ClientCoordination {
  return {
    locksAvailable: false,
    withLock: () => Effect.succeed({ kind: "unsupported" }),
    subscribe: () => () => undefined,
    notify: () => Effect.void,
    online: Effect.succeed(true),
    visible: Effect.succeed(true),
  };
}

interface Locks {
  request: <T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true } | { mode: "exclusive"; signal: AbortSignal },
    body: (lock: object | null) => Promise<T> | undefined,
  ) => Promise<T | undefined>;
}
interface BrowserEvents {
  addEventListener: (name: string, listener: () => void) => void;
  removeEventListener: (name: string, listener: () => void) => void;
}
interface Browser {
  navigator?: { locks?: Locks; onLine?: boolean };
  document?: BrowserEvents & { visibilityState?: string };
  window?: BrowserEvents;
  BroadcastChannel?: typeof BroadcastChannel;
}

function optional<A>(read: () => A) {
  return Result.getOrUndefined(Result.try(read));
}

function browser(): Browser {
  return globalThis;
}

/** The Web Lock callback owns a scoped fiber. Its promise settles only after cleanup. */
function locked<A, E, R>(
  locks: Locks,
  name: string,
  options: RequestOptions,
  effect: Effect.Effect<A, E, R>,
  disable: () => void,
) {
  return Effect.uninterruptibleMask(
    Effect.fn("ClientCoordination.lock")(function* (restore) {
      const run = yield* FiberHandle.makeRuntimePromise<R, Exit.Exit<A, E>, never>();
      const request = Effect.tryPromise({
        try: (signal) => {
          const lockOptions = options.wait
            ? { mode: "exclusive" as const, signal }
            : { mode: "exclusive" as const, ifAvailable: true as const };
          return locks.request(name, lockOptions, (lock) =>
            lock === null || signal.aborted
              ? undefined
              : run(effect.pipe(Effect.interruptible, Effect.exit)),
          );
        },
        catch: () => {
          disable();
          return "unsupported";
        },
      });
      const result = yield* restore(Effect.result(request));
      if (Result.isFailure(result)) {
        yield* Effect.logWarning("Web Locks unavailable, continuing without coordination");
        return { kind: "unsupported" } satisfies LockResult<A>;
      }
      if (result.success === undefined) return { kind: "busy" } satisfies LockResult<A>;
      return { kind: "acquired", value: yield* result.success } satisfies LockResult<A>;
    }, Effect.scoped),
  );
}

export function browserCoordination(platform: "web" | "pwa"): ClientCoordination {
  const prefix = `namko-${platform}:`;
  let locks = optional(() => browser().navigator?.locks);
  const unsupported = missingLocks(locks === undefined);
  const disable = () => {
    locks = undefined;
  };
  const visible = () => optional(() => browser().document?.visibilityState) !== "hidden";
  let channel: InstanceType<NonNullable<Browser["BroadcastChannel"]>> | undefined;
  return {
    get locksAvailable() {
      return locks !== undefined;
    },
    withLock: (name, options, effect) =>
      locks !== undefined ? locked(locks, prefix + name, options, effect, disable) : unsupported,
    online: Effect.sync(() => optional(() => browser().navigator?.onLine) !== false),
    visible: Effect.sync(visible),
    subscribe: (listener, hidden) => {
      channel = listen(prefix, listener);
      const remove = watchVisibility(visible, hidden);
      return () => {
        optional(() => channel?.close());
        channel = undefined;
        remove();
      };
    },
    notify: (notice) =>
      Effect.sync(() => {
        const value = decode(notice);
        if (Option.isSome(value)) optional(() => channel?.postMessage(value.value));
      }),
  };
}

export interface Lease {
  readonly kind: "acquired" | "busy" | "unsupported";
  readonly release: Effect.Effect<void>;
}

/** Retain a lock across separate client calls, without retaining a database transaction. */
export const hold = Effect.fn("ClientCoordination.hold")(function* (
  port: ClientCoordination,
  name: string,
) {
  if (!port.locksAvailable) return { kind: "unsupported", release: Effect.void } satisfies Lease;
  const grant = yield* Deferred.make<Lease["kind"]>();
  const body = Deferred.succeed(grant, "acquired").pipe(Effect.andThen(Effect.never));
  const owner = port.withLock(name, { wait: false }, body).pipe(
    Effect.flatMap((result) => Deferred.succeed(grant, result.kind)),
    Effect.interruptible,
  );
  return yield* Effect.uninterruptibleMask(
    Effect.fn("ClientCoordination.grant")(function* (restore) {
      const fiber = yield* Effect.forkDetach(owner);
      const release = Fiber.interrupt(fiber);
      const kind = yield* restore(Deferred.await(grant)).pipe(Effect.onInterrupt(() => release));
      return { kind, release };
    }),
  );
});

function listen(prefix: string, listener: Listener) {
  return optional(() => {
    const Channel = browser().BroadcastChannel;
    if (Channel === undefined) return;
    const port = new Channel(`${prefix}notices`);
    port.onmessage = (event) => {
      for (const notice of Option.toArray(decode(event.data))) listener(notice);
    };
    return port;
  });
}

function watchVisibility(visible: () => boolean, hidden: () => void) {
  const changed = () => {
    if (!visible()) hidden();
  };
  optional(() => browser().window?.addEventListener("pagehide", hidden));
  optional(() => browser().document?.addEventListener("visibilitychange", changed));
  return () => {
    optional(() => browser().window?.removeEventListener("pagehide", hidden));
    optional(() => browser().document?.removeEventListener("visibilitychange", changed));
  };
}

function missingLocks(warn: boolean) {
  let pending = warn;
  return Effect.suspend(() => {
    const unavailable: LockResult<never> = { kind: "unsupported" };
    if (!pending) return Effect.succeed(unavailable);
    pending = false;
    return Effect.logWarning("Web Locks unavailable, continuing without coordination").pipe(
      Effect.as(unavailable),
    );
  });
}
