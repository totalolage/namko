import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Str from "effect/String";
import {
  browserCoordination,
  type ClientCoordination,
  hold,
  localCoordination,
} from "./client-coordination";
import {
  type ClientState,
  checkUpgrade,
  detachStale,
  drainPhotos,
  type Engine,
  type EventSourceLike,
  logout,
  notify,
  publish,
  releaseAttempt,
  start,
  stop,
  storage,
  sync,
  wake,
} from "./client-engine";
import { openIndexedDbStore } from "./client-indexeddb";
import { seenBy } from "./client-mirror";
import type {
  BeginSignOutResult,
  ClientStore,
  FinishSignOutResult,
  SignOutConsent,
  SignOutFence,
  StoreError,
} from "./client-store";
import { type project, projectAt, sessionsAt } from "./list";
import { type Intent, NewOperation, type Operation } from "./operations";

export type { ClientState, EventSourceLike } from "./client-engine";
export { seenBy } from "./client-mirror";

export interface ClientOptions {
  readonly origin: string;
  readonly platform: "web" | "pwa" | "android";
  /** Android passes the SQLite store. Web and PWA default to their own IndexedDB databases. */
  readonly store?: Effect.Effect<ClientStore, StoreError>;
  readonly events?: (url: string) => Option.Option<EventSourceLike>;
  readonly pollMs?: number;
  readonly retryMs?: number;
  readonly retryBaseMs?: number;
  readonly retryMaxMs?: number;
  readonly jitter?: Effect.Effect<number>;
  readonly coordination?: ClientCoordination;
  readonly interactiveWaitMs?: number;
  readonly id?: Effect.Effect<string>;
}

class ClientError extends Schema.TaggedError<ClientError, { readonly brand: unique symbol }>()(
  "ClientError",
  {
    reason: Schema.Literals(["not-ready", "invalid", "storage"]),
    cause: Schema.Defect(),
  },
) {}

interface NewPhoto {
  readonly bytes: Uint8Array;
  readonly type: string;
}

/** Every effect needs an HttpClient. Provide `clientHttp` at the UI boundary. */
export interface Client {
  readonly wake: Effect.Effect<void, never, HttpClient.HttpClient>;
  readonly signOutSnapshot: Effect.Effect<SignOutConsent, ClientError>;
  readonly beginSignOut: (
    consent: SignOutConsent,
  ) => Effect.Effect<BeginSignOutResult, ClientError>;
  readonly cancelSignOut: (attemptId: string) => Effect.Effect<void, ClientError>;
  readonly finishSignOut: (token: Token) => Effect.Effect<FinishSignOutResult, ClientError>;
  readonly onEnrichment: (listener: (membership: string) => void) => () => void;
  readonly subscribe: (listener: (state: ClientState) => void) => () => void;
  readonly start: Effect.Effect<void, never, HttpClient.HttpClient>;
  readonly sync: Effect.Effect<void, never, HttpClient.HttpClient>;
  readonly send: (edit: Edit) => Effect.Effect<void, ClientError, HttpClient.HttpClient>;
  /** Queues photo bytes apart from the journal and returns the photo ID for a recipe operation. */
  readonly photo: (photo: NewPhoto) => Effect.Effect<string, ClientError, HttpClient.HttpClient>;
  readonly logout: Effect.Effect<void, ClientError>;
  readonly stop: Effect.Effect<void>;
}

/** Fetch transport that sends the session cookie. */
export const clientHttp = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: "include" })),
);

export function createClient(options: ClientOptions): Client {
  const engine = engineFor(options);
  const freshId = options.id ?? Effect.sync(() => SecureRandom.uuidV4Unsafe());
  return {
    onEnrichment: (listener) => {
      engine.enrichmentListeners.add(listener);
      return () => engine.enrichmentListeners.delete(listener);
    },
    subscribe: (listener) => {
      engine.listeners.add(listener);
      listener(engine.state);
      return () => engine.listeners.delete(listener);
    },
    start: start(engine),
    wake: wake(engine),
    signOutSnapshot: signOutSnapshot(engine),
    beginSignOut: (consent) => beginSignOut(engine, consent),
    cancelSignOut: (id) => cancelSignOut(engine, id),
    finishSignOut: (token) => finishSignOut(engine, token),
    sync: Effect.suspend(() => (engine.state.status === "ready" ? sync(engine) : start(engine))),
    logout: logout(engine).pipe(storageErrors(engine)),
    send: (edit) => send(engine, { edit, freshId }),
    photo: (photo) => queuePhoto(engine, { photo, freshId }),
    stop: stop(engine),
  };
}

function storageErrors(engine: Engine) {
  return <A>(effect: Effect.Effect<A, StoreError>) =>
    effect.pipe(Effect.tapError(checkUpgrade(engine)), Effect.mapError(failed("storage")));
}

/** An intent, or how to decide one from the list as of the moment it is recorded. */
export type Edit = Intent | { readonly decide: (list: ReturnType<typeof project>) => Intent };

interface Sending {
  readonly edit: Edit;
  readonly freshId: Effect.Effect<string>;
}

/** The intent, its session and what it was decided against, all from one moment. */
function decided(edit: Edit, journal: readonly Operation[], at: number) {
  const { operations, trip } = sessionsAt(at)(journal);
  const intent = "decide" in edit ? edit.decide(projectAt(at)(journal)) : edit;
  return { ...intent, ...seenBy({ intent, operations, trip }), trip };
}

/** Records the intent as a pending operation of the current session, then syncs in the background. */
const send = Effect.fn("Client.send")(function* (engine: Engine, sending: Sending) {
  const { edit } = sending;
  const active = yield* ready(engine);
  const membership = engine.state.membership;
  const id = yield* sending.freshId;
  const at = yield* Clock.currentTimeMillis;
  const operation = yield* decodeOperation({
    ...decided(edit, active.operations(), at),
    v: 1,
    id,
    membership,
    at,
  }).pipe(Effect.mapError(failed("invalid")));
  const target = yield* storage(engine).pipe(storageErrors(engine));
  const online = yield* engine.coordination.online;
  yield* engine.journal.withPermits(1)(
    Effect.gen(function* () {
      if (!Option.contains(engine.mirror, active) || engine.stopped) return yield* notReady;
      yield* target
        .record(operation, { now: at, locksAvailable: engine.coordination.locksAvailable })
        .pipe(
          Effect.tapError(checkUpgrade(engine)),
          Effect.mapError((error) =>
            failed(error.reason === "signing-out" ? "not-ready" : "storage")(error),
          ),
        );
      if (!Option.contains(engine.mirror, active) || engine.stopped) return;
      active.put(operation, true);
      const wait = online && !engine.state.offline;
      if (wait) engine.awaited.set(id, (engine.awaited.get(id) ?? 0) + 1);
      yield* publish(engine);
      yield* notify(engine, "journal", membership);
      if (wait) yield* Effect.forkDetach(waitForAck(engine, id, engine.session));
      else yield* Effect.forkDetach(sync(engine));
    }),
  );
});

function outcome(engine: Engine, id: string, session: number) {
  return Effect.callback<void>((resume) => {
    const check = (state: ClientState) => {
      if (
        engine.stopped ||
        session !== engine.session ||
        state.offline ||
        state.status !== "ready" ||
        !Option.exists(engine.mirror, (active) => active.pending(id))
      ) {
        engine.listeners.delete(check);
        resume(Effect.void);
      }
    };
    engine.listeners.add(check);
    check(engine.state);
    return Effect.sync(() => {
      engine.listeners.delete(check);
    });
  });
}

const waitForAck = Effect.fn("Client.waitForAck")(
  function* (engine: Engine, id: string, session: number) {
    yield* Effect.forkDetach(sync(engine));
    yield* outcome(engine, id, session).pipe(Effect.timeoutOption(engine.interactiveWaitMs));
  },
  (effect, engine, id, session) =>
    Effect.ensuring(
      effect,
      Effect.suspend(() => {
        if (session !== engine.session || !engine.awaited.has(id)) return Effect.void;
        const count = engine.awaited.get(id) ?? 0;
        if (count <= 1) engine.awaited.delete(id);
        else engine.awaited.set(id, count - 1);
        return publish(engine);
      }),
    ),
);

type Token = Pick<SignOutFence, "attemptId" | "sessionEpoch">;
const SIGN_OUT_LEASE_MS = 30_000;

const currentSession = Effect.fn("Client.currentSession")(function* (
  engine: Engine,
  target: ClientStore,
) {
  const membership = engine.state.membership;
  const sessionEpoch = engine.durableEpoch;
  const epoch = yield* target.sessionEpoch;
  const remembered = yield* target.session;
  if (membership !== engine.state.membership || sessionEpoch !== engine.durableEpoch) return;
  if (epoch !== sessionEpoch || !Option.contains(remembered, membership)) {
    yield* detachStale(engine);
    return;
  }
  return { membership, sessionEpoch };
});

const signOutSnapshot = Effect.fn("Client.signOutSnapshot")(function* (engine: Engine) {
  yield* ready(engine);
  const target = yield* storage(engine).pipe(storageErrors(engine));
  const session = yield* currentSession(engine, target).pipe(storageErrors(engine));
  if (session === undefined) return yield* notReady;
  const pending = yield* target.pendingCount(session.membership).pipe(storageErrors(engine));
  return { ...session, pending };
});

const beginSignOut = Effect.fn("Client.beginSignOut")(function* (
  engine: Engine,
  consent: SignOutConsent,
) {
  const { membership, pending: expectedPending, sessionEpoch: expectedSessionEpoch } = consent;
  if (membership !== engine.state.membership) return { kind: "stale" } satisfies BeginSignOutResult;
  const active = yield* ready(engine);
  const target = yield* storage(engine).pipe(storageErrors(engine));
  const lease = yield* hold(engine.coordination, `signout:${membership}`);
  if (lease.kind === "busy") return { kind: "busy" } satisfies BeginSignOutResult;
  if (!Option.contains(engine.mirror, active) || engine.stopped) {
    yield* lease.release;
    return yield* notReady;
  }
  const attemptId = SecureRandom.uuidV4Unsafe();
  const now = yield* Clock.currentTimeMillis;
  const result = yield* target
    .beginSignOut({
      membership,
      expectedPending,
      expectedSessionEpoch,
      attemptId,
      now,
      expiresAt: now + SIGN_OUT_LEASE_MS,
      lockHeld: lease.kind === "acquired",
    })
    .pipe(
      Effect.onError(() => lease.release),
      storageErrors(engine),
    );
  if (result.kind === "started") {
    engine.signOut = Option.some({ attemptId, lease });
    yield* notify(engine, "session", membership);
  } else {
    yield* lease.release;
    if (result.kind === "stale") yield* currentSession(engine, target).pipe(storageErrors(engine));
  }
  return result;
}, Effect.uninterruptible);

const cancelSignOut = Effect.fn("Client.cancelSignOut")(
  function* (engine: Engine, id: string) {
    const target = yield* storage(engine);
    yield* target.cancelSignOut(id);
    yield* notify(engine, "session");
  },
  (effect, engine, id) =>
    effect.pipe(
      Effect.ensuring(releaseAttempt(engine, id)),
      storageErrors(engine),
      Effect.uninterruptible,
    ),
);

const finishSignOut = Effect.fn("Client.finishSignOut")(
  function* (engine: Engine, token: Token) {
    const target = yield* storage(engine);
    const now = yield* Clock.currentTimeMillis;
    const lockHeld = Option.exists(
      engine.signOut,
      (current) => current.attemptId === token.attemptId && current.lease.kind === "acquired",
    );
    const result = yield* target.finishSignOut({ ...token, now, lockHeld });
    const remembered = yield* target.session;
    if (Option.isNone(remembered)) {
      yield* notify(engine, "logout");
      yield* detachStale(engine);
    }
    return result;
  },
  (effect, engine, token) =>
    effect.pipe(
      Effect.ensuring(releaseAttempt(engine, token.attemptId)),
      storageErrors(engine),
      Effect.uninterruptible,
    ),
);

interface Queuing {
  readonly photo: NewPhoto;
  readonly freshId: Effect.Effect<string>;
}

const queuePhoto = Effect.fn("Client.photo")(function* (engine: Engine, queuing: Queuing) {
  yield* ready(engine);
  const id = yield* queuing.freshId;
  const queued = { ...queuing.photo, id, membership: engine.state.membership };
  const target = yield* storage(engine).pipe(storageErrors(engine));
  yield* target.queuePhoto(queued).pipe(storageErrors(engine));
  yield* Effect.forkDetach(drainPhotos(engine).pipe(Effect.ignore));
  return queued.id;
});

function engineFor(options: ClientOptions): Engine {
  return {
    origin: Str.replace(trailingSlashes, "")(options.origin),
    pollMs: options.pollMs ?? 30_000,
    retryBaseMs: options.retryBaseMs ?? options.retryMs ?? 1_000,
    retryMaxMs: options.retryMaxMs ?? 60_000,
    jitter: options.jitter ?? Random.next,
    interactiveWaitMs: options.interactiveWaitMs ?? 10_000,
    coordination: options.coordination ?? defaultCoordination(options.platform),
    awaited: new Map(),
    waking: Semaphore.makeUnsafe(1),
    journal: Semaphore.makeUnsafe(1),
    events: Semaphore.makeUnsafe(1),
    failures: 0,
    lastNotice: Number.NEGATIVE_INFINITY,
    unsubscribe: () => undefined,
    streamLease: Effect.void,
    signOut: Option.none(),
    openEvents: options.events ?? defaultEvents,
    openStore: options.store ?? defaultStore(options.platform),
    listeners: new Set(),
    enrichmentListeners: new Set(),
    state: {
      status: "loading",
      membership: "",
      operations: [],
      offline: false,
      pending: 0,
      deferred: 0,
    },
    store: Option.none(),
    mirror: Option.none(),
    running: Option.none(),
    again: false,
    uploading: false,
    stopped: true,
    streaming: false,
    source: Option.none(),
    signals: Option.none(),
    timer: Option.none(),
    worker: Option.none(),
    durableEpoch: 0,
    session: 0,
  };
}

function defaultCoordination(platform: ClientOptions["platform"]) {
  if (platform === "android" || !Reflect.has(globalThis, "window")) return localCoordination();
  return browserCoordination(platform);
}

function defaultStore(platform: ClientOptions["platform"]) {
  return platform === "android"
    ? Effect.die(new Error("Android needs the SQLite store"))
    : openIndexedDbStore({ name: `namko-${platform}` });
}

function defaultEvents(url: string): Option.Option<EventSourceLike> {
  const Source:
    | (new (
        url: string,
        init: { withCredentials: boolean },
      ) => EventSourceLike)
    | undefined = Reflect.get(globalThis, "EventSource");
  return Option.map(
    Option.fromNullishOr(Source),
    (Make) => new Make(url, { withCredentials: true }),
  );
}

function ready(engine: Engine) {
  return Effect.suspend(() =>
    Option.match(engine.mirror, {
      onSome: (mirror) =>
        !engine.stopped && engine.state.status === "ready" ? Effect.succeed(mirror) : notReady,
      onNone: () => notReady,
    }),
  );
}

const notReady = Effect.fail(
  ClientError.make({ reason: "not-ready", cause: new Error("No active household") }),
);

function failed(reason: "invalid" | "storage" | "not-ready") {
  return (cause: Error) => ClientError.make({ reason, cause });
}

const decodeOperation = Schema.decodeUnknownEffect(NewOperation);
const trailingSlashes = /\/+$/u;
