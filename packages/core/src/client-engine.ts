import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Semaphore from "effect/Semaphore";
import { type ClientCoordination, hold, type Lease, type Notice } from "./client-coordination";
import { eventsUrl, type Failure, household, pull, push, type Scoped, upload } from "./client-http";
import { Mirror } from "./client-mirror";
import type { ClientStore, StoreError } from "./client-store";
import type { Operation } from "./operations";

type ClientStatus =
  | "loading"
  | "login"
  | "waiting"
  | "declined"
  | "removed"
  | "ready"
  | "error"
  | "incompatible";

export interface ClientState {
  readonly status: ClientStatus;
  readonly membership: string;
  readonly operations: readonly Operation[];
  readonly offline: boolean;
  readonly pending: number;
  readonly deferred: number;
  readonly deferredClosure: boolean;
}

type StreamEvent = "open" | "error" | "cursor" | "revoked" | "enrichment";

/** The part of the browser EventSource the client uses. */
export interface EventSourceLike {
  readonly addEventListener: (type: StreamEvent, listener: () => void) => void;
  readonly close: () => void;
}

export type Signal =
  | "sync"
  | "refresh"
  | "lost"
  | "poll"
  | Notice
  | { kind: "stream-enrichment"; generation: number };
type Http = HttpClient.HttpClient;

/** The mutable state one client owns. Every step below reads and updates it. */
export interface Engine {
  readonly origin: string;
  readonly pollMs: number;
  readonly retryBaseMs: number;
  readonly retryMaxMs: number;
  readonly jitter: Effect.Effect<number>;
  readonly coordination: ClientCoordination;
  readonly interactiveWaitMs: number;
  readonly awaited: Map<string, number>;
  readonly waking: Semaphore.Semaphore;
  readonly journal: Semaphore.Semaphore;
  readonly events: Semaphore.Semaphore;
  failures: number;
  unsubscribe: () => void;
  lastNotice: number;
  streamLease: Effect.Effect<void>;
  signOut: Option.Option<{ attemptId: string; lease: Lease }>;
  readonly openEvents: (url: string) => Option.Option<EventSourceLike>;
  readonly openStore: Effect.Effect<ClientStore, StoreError>;
  readonly enrichmentListeners: Set<(membership: string) => void>;
  readonly listeners: Set<(state: ClientState) => void>;
  state: ClientState;
  store: Option.Option<ClientStore>;
  mirror: Option.Option<Mirror>;
  running: Option.Option<Fiber.Fiber<void>>;
  again: boolean;
  uploading: boolean;
  stopped: boolean;
  streaming: boolean;
  source: Option.Option<EventSourceLike>;
  signals: Option.Option<Queue.Queue<Signal>>;
  timer: Option.Option<Fiber.Fiber<void>>;
  worker: Option.Option<Fiber.Fiber<void>>;
  /** Increments whenever a membership opens or closes, fencing off stale event streams. */
  session: number;
  durableEpoch: number;
}

/** Opens the remembered session offline, then checks access and syncs. */
export const start = Effect.fn("Client.start")(
  function* (engine: Engine) {
    yield* stop(engine);
    engine.stopped = false;
    const queue = yield* Queue.unbounded<Signal>();
    engine.signals = Option.some(queue);
    const hidden = yield* Queue.unbounded<void>();
    engine.unsubscribe = engine.coordination.subscribe(
      (notice) => signal(engine, notice),
      () => Queue.offerUnsafe(hidden, undefined),
    );
    const work = Effect.forever(
      Queue.take(queue).pipe(
        Effect.flatMap((next) => handle(engine, next).pipe(Effect.catch(checkUpgrade(engine)))),
      ),
    );
    // Visibility changes must release the stream even while a network round is suspended.
    const hide = Effect.forever(Queue.take(hidden).pipe(Effect.andThen(closeEvents(engine))));
    const worker = yield* work.pipe(Effect.raceFirst(hide), Effect.forkDetach);
    engine.worker = Option.some(worker);
    const resumed = yield* Effect.result(resume(engine));
    if (resumed._tag === "Failure") {
      return yield* incompatible(resumed.failure)
        ? requireUpgrade(engine)
        : emit(engine, { status: "error" });
    }
    if (!engine.state.offline) yield* sync(engine);
  },
  (effect, engine) => Effect.catchDefect(effect, () => emit(engine, { status: "error" })),
);

export const stop = Effect.fn("Client.stop")(function* (engine: Engine) {
  engine.stopped = true;
  engine.unsubscribe();
  engine.unsubscribe = () => undefined;
  engine.awaited.clear();
  yield* releaseAttempt(engine);
  yield* interrupt(engine.running);
  engine.signals = Option.none();
  yield* interrupt(engine.timer);
  yield* interrupt(engine.worker);
  yield* closeEvents(engine);
  if (Option.isSome(engine.mirror)) yield* publish(engine);
});

export const releaseAttempt = Effect.fn("Client.releaseAttempt")(function* (
  engine: Engine,
  id?: string,
) {
  const current = engine.signOut;
  if (Option.isNone(current) || (id !== undefined && current.value.attemptId !== id)) return;
  engine.signOut = Option.none();
  yield* current.value.lease.release;
});

export const detachStale = Effect.fn("Client.detachStale")(function* (engine: Engine) {
  yield* leave(engine, "switch");
  yield* emit(engine, { status: "login", membership: "", offline: false });
});

/** Lock the local journal even if remote revocation could not be confirmed. */
export const logout = Effect.fn("Client.logout")(function* (engine: Engine) {
  yield* leave(engine, "release");
  yield* stop(engine);
  yield* emit(engine, { status: "login", membership: "", offline: false });
});

/** Concurrent calls join the running round, which then runs once more. */
export function sync(engine: Engine): Effect.Effect<void, never, Http> {
  return Effect.suspend(() =>
    Option.match(engine.running, {
      onSome: (fiber) => Effect.andThen(again(engine), Fiber.join(fiber)),
      onNone: () =>
        Effect.forkDetach(loop(engine), { startImmediately: false }).pipe(
          Effect.tap((fiber) => track(engine, fiber)),
          Effect.flatMap(Fiber.join),
        ),
    }),
  );
}

/** Uploads queued photos one at a time, apart from journal sync. */
export const drainPhotos = Effect.fn("Client.drainPhotos")(
  function* (engine: Engine) {
    if (engine.uploading || engine.stopped || engine.state.status !== "ready") return;
    engine.uploading = true;
    const scope = { origin: engine.origin, membership: engine.state.membership };
    const target = yield* storage(engine);
    for (const photo of yield* target.photos(scope.membership)) {
      const result = yield* upload({ ...scope, photo });
      if (result === "offline") return;
      if (result === "incompatible") return yield* requireUpgrade(engine);
      if (result === "login" || result === "stale") return yield* recheck(engine);
      // A rejected photo can never upload, so it leaves the queue like a stored one.
      if (result === "rejected") yield* Effect.logWarning("Photo rejected by the server", photo.id);
      yield* target.removePhoto(photo.id);
    }
  },
  (effect, engine) =>
    effect.pipe(Effect.tapError(checkUpgrade(engine)), Effect.ensuring(release(engine))),
);

/** Publishes local edits to subscribers. */
export function publish(engine: Engine) {
  return emit(engine, {});
}

function emit(engine: Engine, change: Partial<ClientState>) {
  return Effect.sync(() => {
    engine.state = {
      ...engine.state,
      ...change,
      ...Option.match(engine.mirror, {
        onNone: () => ({ operations: [], pending: 0, deferred: 0, deferredClosure: false }),
        onSome: (m) => m.snapshot(change.membership ?? engine.state.membership, engine.awaited),
      }),
    };
    for (const listener of engine.listeners) listener(engine.state);
  });
}

export function storage(engine: Engine) {
  return Effect.suspend(() =>
    Option.match(engine.store, {
      onSome: Effect.succeed,
      onNone: () => Effect.tap(engine.openStore, (store) => keep(engine, store)),
    }),
  );
}

export const notify = Effect.fn("Client.notify")(function* (
  engine: Engine,
  kind: Notice["kind"],
  membership: string = engine.state.membership,
) {
  if (membership === "") return;
  yield* engine.coordination.notify({ kind, membership, generation: engine.session });
});

const reload = Effect.fn("Client.reload")(
  function* (engine: Engine, active: Mirror) {
    const target = yield* storage(engine);
    const journal = yield* target.open(engine.state.membership);
    if (!isCurrent(engine, active)) return;
    active.replace(journal);
    yield* publish(engine);
  },
  (effect, engine) => engine.journal.withPermits(1)(effect),
);

const receive = Effect.fn("Client.receive")(function* (engine: Engine, notice: Notice) {
  if (notice.kind === "session") {
    const remembered = yield* (yield* storage(engine)).session;
    if (Option.isNone(remembered)) return yield* detachStale(engine);
    if (engine.state.membership !== "" && !Option.contains(remembered, engine.state.membership))
      yield* detachStale(engine);
    return yield* handleRefresh(engine);
  }
  if (notice.membership !== engine.state.membership) return;
  if (notice.kind === "enrichment") return yield* enriched(engine);
  if (notice.kind === "logout") {
    const session = yield* (yield* storage(engine)).session;
    if (Option.isNone(session)) yield* detachStale(engine);
    return;
  }
  engine.lastNotice = yield* Clock.currentTimeMillis;
  for (const active of Option.toArray(engine.mirror)) {
    yield* reload(engine, active);
    if (engine.state.pending > 0) yield* sync(engine);
  }
});

const handleRefresh = Effect.fn("Client.handleRefresh")(function* (engine: Engine) {
  yield* refresh(engine);
  if (!engine.state.offline) yield* sync(engine);
});

const poll = Effect.fn("Client.poll")(function* (engine: Engine) {
  if (engine.coordination.locksAvailable && Option.isNone(engine.source)) {
    yield* connectEvents(engine, engine.state.membership);
    const now = yield* Clock.currentTimeMillis;
    if (Option.isNone(engine.source) && now - engine.lastNotice < 45_000)
      return yield* schedule(engine, { ms: engine.pollMs, next: "poll" });
  }
  yield* sync(engine);
});

function enriched(engine: Engine) {
  return Effect.sync(() => {
    for (const listener of engine.enrichmentListeners) listener(engine.state.membership);
  });
}

function handle(engine: Engine, next: Signal) {
  if (engine.state.status === "incompatible") return Effect.void;
  if (!Predicate.isString(next) && next.kind === "stream-enrichment") {
    if (next.generation !== engine.session) return Effect.void;
    return enriched(engine).pipe(Effect.andThen(notify(engine, "enrichment")));
  }
  if (!Predicate.isString(next)) return receive(engine, next);
  if (next === "poll") return poll(engine);
  if (next === "sync") return sync(engine);
  if (next === "refresh") return handleRefresh(engine);
  // A reconnecting stream can fail faster than the retry or poll interval.
  if (Option.exists(engine.timer, (timer) => timer.pollUnsafe() === undefined)) return Effect.void;
  return schedule(engine, { ms: engine.pollMs, next: "sync" });
}

const resume = Effect.fn("Client.resume")(function* (engine: Engine) {
  const remembered = yield* (yield* storage(engine)).session;
  if (Option.isNone(remembered) && engine.state.status === "ready") {
    yield* leave(engine, "switch");
    yield* emit(engine, { status: "loading", membership: "", offline: false });
  }
  for (const membership of Option.toArray(remembered)) {
    yield* clearStale(engine, membership);
    yield* use(engine, membership);
    yield* emit(engine, { status: "ready", membership, offline: true });
  }
  yield* refresh(engine);
});

const clearStale = Effect.fn("Client.clearStale")(function* (engine: Engine, membership: string) {
  const target = yield* storage(engine);
  const now = yield* Clock.currentTimeMillis;
  const result = yield* engine.coordination.withLock(
    `signout:${membership}`,
    { wait: false },
    target.clearStaleSignOut({ now, force: true }),
  );
  if (result.kind === "unsupported") yield* target.clearStaleSignOut({ now, force: false });
});

export const wake = Effect.fn("Client.wake")(
  function* (engine: Engine) {
    if (engine.stopped) return;
    engine.failures = 0;
    yield* interrupt(engine.timer);
    const { status, membership } = engine.state;
    if (status === "ready" && !engine.streaming) {
      yield* closeEvents(engine);
      yield* connectEvents(engine, membership);
    }
    if (status === "error" || status === "waiting") return yield* handleRefresh(engine);
    yield* sync(engine);
  },
  (effect, engine) =>
    effect.pipe(
      Effect.catch((error) => (incompatible(error) ? requireUpgrade(engine) : retry(engine))),
      engine.waking.withPermitsIfAvailable(1),
      Effect.asVoid,
    ),
);

function loop(engine: Engine) {
  return Effect.gen(function* () {
    do {
      engine.again = false;
      yield* round(engine);
    } while (engine.again);
  }).pipe(
    Effect.catchCause((cause) => {
      if (engine.stopped) return Effect.void;
      if (cause.pipe(Cause.findErrorOption, Option.exists(incompatible)))
        return requireUpgrade(engine);
      return retry(engine);
    }),
    Effect.ensuring(untrack(engine)),
  );
}

const round = Effect.fn("Client.round")(function* (engine: Engine) {
  const { status } = engine.state;
  if (engine.stopped || (status !== "ready" && status !== "loading")) return;
  for (const active of Option.toArray(engine.mirror)) {
    const scope = { origin: engine.origin, membership: engine.state.membership };
    const work = uploadRound(engine, scope, active);
    const result = yield* engine.coordination.withLock(
      `sync:${scope.membership}`,
      { wait: false },
      work,
    );
    if (result.kind === "unsupported") yield* work;
    if (result.kind === "busy" && isCurrent(engine, active))
      yield* schedule(engine, { ms: engine.pollMs, next: "poll" });
  }
});

const uploadRound = Effect.fn("Client.uploadRound")(function* (
  engine: Engine,
  scope: Scoped,
  active: Mirror,
) {
  yield* reload(engine, active);
  if (!isCurrent(engine, active)) return;
  const pushed = yield* pushAll(engine, scope, active);
  const result = pushed === true ? yield* pullAll(engine, scope, active) : pushed;
  if (!isCurrent(engine, active)) return;
  if (result !== true) return yield* recover(engine, result);
  yield* settle(engine, scope.membership);
});

const pushAll = Effect.fn("Client.pushAll")(function* (
  engine: Engine,
  scope: Scoped,
  active: Mirror,
) {
  const target = yield* storage(engine);
  for (let batch = active.outbox(); batch.length > 0; batch = active.outbox()) {
    const result = yield* push({ ...scope, operations: batch });
    if (result !== true) return result;
    if (!isCurrent(engine, active)) return true;
    yield* target.acknowledge(batch).pipe(
      Effect.tap(() => Effect.sync(() => active.acknowledge(batch))),
      engine.journal.withPermits(1),
    );
    yield* notify(engine, "journal", scope.membership);
    yield* emit(engine, { offline: false });
  }
  return true;
});

const pullAll = Effect.fn("Client.pullAll")(function* (
  engine: Engine,
  scope: Scoped,
  active: Mirror,
) {
  const target = yield* storage(engine);
  for (let more = true; more; ) {
    const result = yield* pull({ ...scope, cursor: active.cursor });
    if (Predicate.isString(result)) return result;
    if (!isCurrent(engine, active)) return true;
    more = result.more === true && result.cursor > active.cursor;
    yield* target.apply({ ...scope, operations: result.operations, cursor: result.cursor }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          for (const operation of result.operations) active.put(operation, false);
          active.cursor = result.cursor;
        }),
      ),
      engine.journal.withPermits(1),
    );
    yield* notify(engine, "journal", scope.membership);
    yield* emit(engine, { offline: false });
  }
  return true;
});

/** Becomes ready, and remembered for offline start, only after a complete pull. */
const settle = Effect.fn("Client.settle")(function* (engine: Engine, membership: string) {
  if (engine.state.status !== "ready") {
    const target = yield* storage(engine);
    yield* target.remember(membership);
    engine.durableEpoch = yield* target.sessionEpoch;
    yield* notify(engine, "session", membership);
  }
  engine.failures = 0;
  yield* emit(engine, { status: "ready", offline: false });
  if (!engine.streaming) yield* schedule(engine, { ms: engine.pollMs, next: "poll" });
  else yield* interrupt(engine.timer);
  yield* Effect.forkDetach(drainPhotos(engine).pipe(Effect.ignore));
});

/** A stale membership rechecks access. Only a changed membership syncs again at once. */
const recover = Effect.fn("Client.recover")(function* (engine: Engine, failure: Failure) {
  if (failure === "incompatible") return yield* requireUpgrade(engine);
  const before = engine.state.membership;
  if (failure === "login" || failure === "stale") {
    yield* refresh(engine);
    if (engine.state.offline) return;
  }
  const { status, membership } = engine.state;
  if (status !== "ready" && status !== "loading") return;
  if (membership === before) return yield* retry(engine);
  engine.again = true;
});

/** An unfinished first sync retries through the household check, a later one by syncing. */
const retry = Effect.fn("Client.retry")(function* (engine: Engine, refreshAccess?: boolean) {
  if (engine.stopped) return;
  const ready = engine.state.status === "ready";
  const delay = Math.min(engine.retryBaseMs * 2 ** engine.failures, engine.retryMaxMs);
  engine.failures = Math.min(10, engine.failures + 1);
  const ms = delay * (0.5 + 0.5 * (yield* engine.jitter));
  yield* emit(engine, { status: ready ? "ready" : "error", offline: true });
  yield* schedule(engine, { ms, next: ready && refreshAccess !== true ? "sync" : "refresh" });
});

const recheck = Effect.fn("Client.recheck")(function* (engine: Engine) {
  yield* refresh(engine);
  signal(engine, "sync");
});

/** Applies the server's answer about this account. */
const refresh = Effect.fn("Client.refresh")(function* (engine: Engine) {
  const session = engine.session;
  const access = yield* household(engine.origin);
  if (engine.stopped || session !== engine.session) return;
  switch (access.kind) {
    case "member":
      return yield* admit(engine, access.membership);
    case "offline":
      return yield* retry(engine, true);
    case "incompatible":
      return yield* requireUpgrade(engine);
    case "login":
      yield* leave(engine, "release");
      return yield* emit(engine, { status: "login", membership: "", offline: false });
    default: {
      const remembered = yield* (yield* storage(engine)).session;
      yield* leave(
        engine,
        engine.state.membership !== "" && Option.contains(remembered, engine.state.membership)
          ? "forget"
          : "switch",
      );
      yield* emit(engine, { status: access.kind, membership: "", offline: false });
      if (access.kind === "waiting")
        yield* schedule(engine, { ms: engine.pollMs, next: "refresh" });
    }
  }
});

function incompatible(error: StoreError) {
  return error.reason === "version-changed" || Schema.isSchemaError(error.cause);
}

export function checkUpgrade(engine: Engine) {
  return (error: StoreError) => {
    if (incompatible(error)) return requireUpgrade(engine);
    return Effect.void;
  };
}

const requireUpgrade = Effect.fn("Client.requireUpgrade")(function* (engine: Engine) {
  engine.failures = 0;
  yield* interrupt(engine.timer);
  yield* closeEvents(engine);
  yield* emit(engine, { status: "incompatible", offline: false });
});

/** Opens the membership. Until its first pull completes it stays loading and never opens offline. */
const admit = Effect.fn("Client.admit")(function* (engine: Engine, membership: string) {
  const current = engine.state.membership;
  const remembered = yield* (yield* storage(engine)).session;
  if (membership !== current || Option.isNone(engine.mirror)) {
    const replaced =
      current !== "" && membership !== current && Option.contains(remembered, current);
    yield* leave(engine, replaced ? "forget" : "switch");
    yield* use(engine, membership);
  }
  const status = Option.contains(remembered, membership) ? "ready" : "loading";
  yield* emit(engine, { status, membership, offline: false });
});

const use = Effect.fn("Client.use")(function* (engine: Engine, membership: string) {
  const target = yield* storage(engine);
  const journal = yield* target.open(membership);
  engine.durableEpoch = yield* target.sessionEpoch;
  engine.session++;
  engine.mirror = Option.some(new Mirror(journal));
  yield* closeEvents(engine);
  yield* connectEvents(engine, membership);
});

/** Ends the session. A confirmed sign-out keeps the journal but stops it opening offline. */
const leave = Effect.fn("Client.leave")(function* (
  engine: Engine,
  end: "forget" | "release" | "switch",
) {
  const { membership } = engine.state;
  engine.session++;
  engine.lastNotice = Number.NEGATIVE_INFINITY;
  engine.mirror = Option.none();
  engine.failures = 0;
  engine.awaited.clear();
  yield* releaseAttempt(engine);
  yield* interrupt(engine.timer);
  yield* closeEvents(engine);
  if (end === "switch") return;
  const target = yield* storage(engine);
  if (end === "release") {
    yield* target.release;
    yield* notify(engine, "logout", membership);
  }
  if (end === "forget" && membership !== "") {
    yield* target.forget(membership);
    yield* notify(engine, "session", membership);
  }
});

const connectEvents = Effect.fn("Client.connectEvents")(
  function* (engine: Engine, membership: string) {
    if (engine.stopped || Option.isSome(engine.source) || !(yield* engine.coordination.visible))
      return;
    const lease = yield* hold(engine.coordination, `events:${membership}`);
    if (lease.kind === "busy") return;
    engine.streamLease = lease.release;
    engine.source = yield* Effect.try({
      try: () => engine.openEvents(eventsUrl({ origin: engine.origin, membership })),
      catch: () => Option.none<EventSourceLike>(),
    }).pipe(Effect.catch(Effect.succeed));
    Option.map(engine.source, listen(engine, engine.session));
    if (Option.isNone(engine.source)) yield* lease.release;
  },
  (effect, engine) => effect.pipe(Effect.uninterruptible, engine.events.withPermits(1)),
);

/** Listeners belong to one session generation, so a stale stream cannot steer a newer one. */
function listen(engine: Engine, generation: number) {
  return (open: EventSourceLike) => {
    const current = (react: () => void) => () => {
      if (generation === engine.session && Option.contains(engine.source, open)) react();
    };
    open.addEventListener(
      "open",
      current(() => opened(engine)),
    );
    open.addEventListener(
      "cursor",
      current(() => signal(engine, "sync")),
    );
    open.addEventListener(
      "enrichment",
      current(() => signal(engine, { kind: "stream-enrichment", generation })),
    );
    open.addEventListener(
      "revoked",
      current(() => signal(engine, "refresh")),
    );
    open.addEventListener(
      "error",
      current(() => dropped(engine)),
    );
  };
}

function opened(engine: Engine) {
  engine.streaming = true;
  signal(engine, "sync");
}

function dropped(engine: Engine) {
  engine.streaming = false;
  signal(engine, "lost");
}

const closeEvents = Effect.fn("Client.closeEvents")(
  function* (engine: Engine) {
    for (const open of Option.toArray(engine.source)) open.close();
    engine.source = Option.none();
    engine.streaming = false;
    yield* engine.streamLease;
    engine.streamLease = Effect.void;
  },
  (effect, engine) => effect.pipe(Effect.uninterruptible, engine.events.withPermits(1)),
);

interface Wake {
  readonly ms: number;
  readonly next: Signal;
}

/** Keeps one pending wake-up. A newer one replaces it. */
const schedule = Effect.fn("Client.schedule")(function* (engine: Engine, request: Wake) {
  if (engine.stopped) return;
  yield* interrupt(engine.timer);
  const fiber = yield* Effect.forkDetach(
    Effect.sleep(request.ms).pipe(Effect.andThen(Effect.sync(() => signal(engine, request.next)))),
  );
  engine.timer = Option.some(fiber);
});

function signal(engine: Engine, next: Signal) {
  for (const queue of Option.toArray(engine.signals)) Queue.offerUnsafe(queue, next);
}

function interrupt(fiber: Option.Option<Fiber.Fiber<void>>) {
  return Option.match(fiber, { onNone: () => Effect.void, onSome: Fiber.interrupt });
}

function isCurrent(engine: Engine, active: Mirror) {
  return !engine.stopped && Option.contains(engine.mirror, active);
}

function again(engine: Engine) {
  return Effect.sync(() => {
    engine.again = true;
  });
}

function track(engine: Engine, fiber: Fiber.Fiber<void>) {
  return Effect.sync(() => {
    engine.running = Option.some(fiber);
  });
}

function untrack(engine: Engine) {
  return Effect.sync(() => {
    engine.running = Option.none();
  });
}

function release(engine: Engine) {
  return Effect.sync(() => {
    engine.uploading = false;
  });
}

function keep(engine: Engine, store: ClientStore) {
  return Effect.sync(() => {
    engine.store = Option.some(store);
  });
}
