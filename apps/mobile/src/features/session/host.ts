import * as Effect from "effect/Effect";
import type {
  BeginSignOutResult,
  FinishSignOutResult,
  SignOutConsent,
  SignOutFence,
} from "../../../../../packages/core/src/client-store";
import type { ClientState, Intent } from "../core";
import { initialState } from "./gate";

/** The part of the shared sync client the app drives. */
export interface ClientPort<E, R> {
  readonly onEnrichment: (listener: (membership: string) => void) => () => void;
  readonly subscribe: (listener: (state: ClientState) => void) => () => void;
  readonly start: Effect.Effect<void, never, R>;
  readonly wake: Effect.Effect<void, never, R>;
  readonly signOutSnapshot: Effect.Effect<SignOutConsent, E>;
  readonly beginSignOut: (expected: SignOutConsent) => Effect.Effect<BeginSignOutResult, E>;
  readonly cancelSignOut: (id: string) => Effect.Effect<void, E>;
  readonly finishSignOut: (
    token: Pick<SignOutFence, "attemptId" | "sessionEpoch">,
  ) => Effect.Effect<FinishSignOutResult, E>;
  readonly sync: Effect.Effect<void, never, R>;
  readonly send: (intent: Intent) => Effect.Effect<void, E, R>;
  readonly photo: (input: {
    readonly bytes: Uint8Array;
    readonly type: string;
  }) => Effect.Effect<string, E, R>;
  readonly logout: Effect.Effect<void, E>;
  readonly stop: Effect.Effect<void>;
}

/** What screens render: the client's state and whether the last local write failed. */
export interface HostSnapshot {
  readonly client: ClientState;
  readonly failed: boolean;
}

/**
 * Owns one client for the app's lifetime. Opening the client (storage, then the
 * engine) is lazy so the first render never waits on it. Screens read snapshots
 * and hand intents to `send`; nothing here talks to the network directly.
 */
export function makeHost<E, OE, R>(open: Effect.Effect<ClientPort<E, R>, OE>) {
  let port: ClientPort<E, R> | undefined;
  let snapshot: HostSnapshot = { client: initialState, failed: false };
  const listeners = new Set<() => void>();
  const enrichment = enrichmentPort(() => port);
  const publish = (next: HostSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const connect = Effect.suspend(() => (port === undefined ? open : Effect.succeed(port))).pipe(
    Effect.tap((client) =>
      Effect.sync(() => {
        if (port === client) return;
        port = client;
        enrichment.connect(client);
        client.subscribe((state) => publish({ ...snapshot, client: state }));
      }),
    ),
  );
  const unavailable = Effect.sync(() =>
    publish({ ...snapshot, client: { ...initialState, status: "error" } }),
  );
  const start = connect.pipe(
    Effect.flatMap((client) => client.start),
    Effect.catch(() => unavailable),
  );
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEnrichment: enrichment.onEnrichment,
    snapshot: () => snapshot,
    start,
    /** A first sync retry (A7) or an access recheck (A2). */
    retry: Effect.suspend(() => (port === undefined ? start : port.sync)),
    record: (intent: Intent) => connect.pipe(Effect.flatMap((client) => client.send(intent))),
    photo: (input: Parameters<ClientPort<E, R>["photo"]>[0]) =>
      connect.pipe(Effect.flatMap((client) => client.photo(input))),
    wake: Effect.suspend(() => port?.wake ?? start),
    ...signOutPort(() => port),
    logout: Effect.suspend(() => (port === undefined ? Effect.void : port.logout)),
    stop: Effect.suspend(() => (port === undefined ? Effect.void : port.stop)),
    send: (intent: Intent) =>
      Effect.suspend(() => (port === undefined ? Effect.void : port.send(intent))).pipe(
        Effect.match({
          onFailure: () => publish({ ...snapshot, failed: true }),
          onSuccess: () => {
            if (snapshot.failed) publish({ ...snapshot, failed: false });
          },
        }),
      ),
  };
}

// A disconnected host cannot acquire a sign-out fence.
function signOutPort<E, R>(current: () => ClientPort<E, R> | undefined) {
  return {
    signOutSnapshot: Effect.suspend(
      () =>
        current()?.signOutSnapshot ??
        Effect.succeed({ pending: 0, membership: "", sessionEpoch: 0 }),
    ),
    beginSignOut: (expected: SignOutConsent) =>
      Effect.suspend(
        () =>
          current()?.beginSignOut(expected) ?? Effect.succeed<BeginSignOutResult>({ kind: "busy" }),
      ),
    cancelSignOut: (id: string) =>
      Effect.suspend(() => current()?.cancelSignOut(id) ?? Effect.void),
    finishSignOut: (token: Parameters<ClientPort<E, R>["finishSignOut"]>[0]) =>
      Effect.suspend(
        () => current()?.finishSignOut(token) ?? Effect.succeed<FinishSignOutResult>("expired"),
      ),
  };
}

function enrichmentPort<E, R>(current: () => ClientPort<E, R> | undefined) {
  const pending = new Set<(client: ClientPort<E, R>) => void>();
  const onEnrichment: ClientPort<E, R>["onEnrichment"] = (listener) => {
    const port = current();
    if (port !== undefined) return port.onEnrichment(listener);
    let unsubscribe: (() => void) | undefined;
    const attach = (client: ClientPort<E, R>) => {
      unsubscribe = client.onEnrichment(listener);
    };
    pending.add(attach);
    return () => {
      pending.delete(attach);
      unsubscribe?.();
    };
  };
  return {
    onEnrichment,
    connect(client: ClientPort<E, R>) {
      for (const attach of pending) attach(client);
      pending.clear();
    },
  };
}
