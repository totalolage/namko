import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  type ClientState,
  drainPhotos,
  type Engine,
  type EventSourceLike,
  logout,
  publish,
  start,
  stop,
  storage,
  sync,
} from "./client-engine";
import { openIndexedDbStore } from "./client-indexeddb";
import { seenBy } from "./client-mirror";
import type { ClientStore, StoreError } from "./client-store";
import { projectAt } from "./list";
import { type Intent, NewOperation } from "./operations";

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
  readonly subscribe: (listener: (state: ClientState) => void) => () => void;
  readonly start: Effect.Effect<void, never, HttpClient.HttpClient>;
  readonly sync: Effect.Effect<void, never, HttpClient.HttpClient>;
  readonly send: (intent: Intent) => Effect.Effect<void, ClientError, HttpClient.HttpClient>;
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
    subscribe: (listener) => {
      engine.listeners.add(listener);
      listener(engine.state);
      return () => engine.listeners.delete(listener);
    },
    start: start(engine),
    sync: Effect.suspend(() => (engine.state.status === "ready" ? sync(engine) : start(engine))),
    logout: logout(engine).pipe(Effect.mapError(failed("storage"))),
    send: (intent) => send(engine, { intent, freshId }),
    photo: (photo) => queuePhoto(engine, { photo, freshId }),
    stop: stop(engine),
  };
}

interface Sending {
  readonly intent: Intent;
  readonly freshId: Effect.Effect<string>;
}

/** Records the intent as a pending operation of the current session, then syncs in the background. */
const send = Effect.fn("Client.send")(function* (engine: Engine, sending: Sending) {
  const { intent } = sending;
  const active = yield* ready(engine);
  const operations = active.operations();
  const id = yield* sending.freshId;
  const at = yield* Clock.currentTimeMillis;
  const trip = projectAt(at)(operations).trip;
  const membership = engine.state.membership;
  const operation = yield* decodeOperation({
    ...intent,
    ...seenBy({ intent, operations, trip }),
    v: 1,
    id,
    membership,
    trip,
    at,
  }).pipe(Effect.mapError(failed("invalid")));
  const target = yield* storage(engine).pipe(Effect.mapError(failed("storage")));
  yield* target.record(operation).pipe(Effect.mapError(failed("storage")));
  active.put(operation, true);
  yield* publish(engine);
  yield* Effect.forkDetach(sync(engine));
});

interface Queuing {
  readonly photo: NewPhoto;
  readonly freshId: Effect.Effect<string>;
}

const queuePhoto = Effect.fn("Client.photo")(function* (engine: Engine, queuing: Queuing) {
  yield* ready(engine);
  const id = yield* queuing.freshId;
  const queued = { ...queuing.photo, id, membership: engine.state.membership };
  const target = yield* storage(engine).pipe(Effect.mapError(failed("storage")));
  yield* target.queuePhoto(queued).pipe(Effect.mapError(failed("storage")));
  yield* Effect.forkDetach(drainPhotos(engine).pipe(Effect.ignore));
  return queued.id;
});

function engineFor(options: ClientOptions): Engine {
  return {
    origin: Str.replace(trailingSlashes, "")(options.origin),
    pollMs: options.pollMs ?? 30_000,
    retryMs: options.retryMs ?? 5_000,
    openEvents: options.events ?? defaultEvents,
    openStore: options.store ?? defaultStore(options.platform),
    listeners: new Set(),
    state: { status: "loading", membership: "", operations: [], offline: false, pending: 0 },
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
    session: 0,
  };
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
      onSome: (mirror) => (engine.state.status === "ready" ? Effect.succeed(mirror) : notReady),
      onNone: () => notReady,
    }),
  );
}

const notReady = Effect.fail(
  ClientError.make({ reason: "not-ready", cause: new Error("No active household") }),
);

function failed(reason: "invalid" | "storage") {
  return (cause: Error) => ClientError.make({ reason, cause });
}

const decodeOperation = Schema.decodeUnknownEffect(NewOperation);
const trailingSlashes = /\/+$/u;
