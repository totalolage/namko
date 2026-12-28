import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { createClient } from "../../../packages/core/src/client";
import {
  type ClientCoordination,
  localCoordination,
} from "../../../packages/core/src/client-coordination";
import { createMemoryStore, type SignOutConsent } from "../../../packages/core/src/client-store";
import { emptyEnrichmentManifest } from "../../../packages/core/src/enrichment";
import { Perform } from "../src/app/perform";
import { Household } from "../src/household";
import { makeHousehold } from "../src/local/household";
import { by } from "./fixtures";

const origin = "https://namko.test";
const directory = { me: "m", members: [], requests: [], invitations: [] };
const visits: string[] = [];
const respond = (input: RequestInfo | URL) => {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  visits.push(url.pathname + url.search);
  if (url.pathname === "/api/household")
    return Response.json({ status: "active", membership: "m" });
  if (url.pathname === "/api/sync/pull")
    return Response.json({ operations: [], cursor: 0, more: false });
  if (url.pathname === "/api/household/members") return Response.json(directory);
  if (url.pathname === "/api/auth/sign-in/social") return Response.json({ url: "/google" });
  if (url.pathname === "/api/household/members/denied")
    return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json({});
};
const withTransport = (reply: (input: RequestInfo | URL) => Promise<Response>) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch)(
        Object.assign(reply, {
          preconnect: () => undefined,
        }),
      ),
    ),
  );
const transport = withTransport((input) => Promise.resolve(respond(input)));
const pulls = () => Arr.filter(visits, Str.startsWith("/api/sync/pull")).length;
const pulledAfter = (before: number) =>
  Effect.suspend(() => (pulls() > before ? Effect.void : Effect.fail("not yet"))).pipe(
    Effect.retry(Schedule.spaced("5 millis")),
    Effect.timeout("3 seconds"),
  );

test("the browser adapter scopes member actions and closes the local session on sign-out", () =>
  Effect.gen(function* () {
    const navigated: string[] = [];
    const online = yield* Queue.unbounded<void>();
    const store = createMemoryStore();
    const client = createClient({ origin, platform: "web", store: Effect.succeed(store) });
    const home = yield* makeHousehold(
      {
        origin,
        platform: "web",
        navigate: (url) => navigated.push(url),
        reconnects: Stream.fromQueue(online),
      },
      client,
    );
    yield* home.states.pipe(
      Stream.filter((s) => s.status === "ready"),
      Stream.runHead,
      Effect.timeout("3 seconds"),
    );
    // Regaining a connection catches up at once instead of waiting for the retry timer.
    const before = pulls();
    yield* Queue.offer(online, undefined);
    yield* pulledAfter(before);
    const members = yield* home.members;
    expect(members).toEqual(directory);
    yield* home.invite("someone@example.invalid");
    yield* home.decide({ id: "r", decision: "approve" });
    yield* home.remove("target");
    const refused = yield* Effect.flip(home.remove("denied"));
    expect(refused.reason).toBe("forbidden");
    yield* home.send({
      kind: "settings",
      activeIdleMinutes: 45,
      doneIdleMinutes: 10,
      routeGapMinutes: 30,
    });
    yield* home.sync;
    yield* home.signIn;
    const consent = yield* home.signOutSnapshot;
    const outcome = yield* home.signOut(consent);
    expect(outcome).toEqual({ kind: "signed-out" });
    expect(navigated).toEqual(["/google", "/"]);
    expect(visits).toContain("/api/household/members?membership=m");
    expect(visits).toContain("/api/household/members/target?membership=m");
    const locked = yield* Effect.flip(home.members);
    expect(locked.reason).toBe("stale");
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));

const signOut = (home: Household["Service"], consent?: SignOutConsent) =>
  Perform.make({ action: { _tag: "SignOut", consent } }).effect.pipe(
    Effect.provide(Perform.layer.pipe(Layer.provide(Layer.succeed(Household, home)))),
  );

const signedIn = Effect.fn("test.signedIn")(function* (
  coordination: ClientCoordination = localCoordination(),
) {
  const store = createMemoryStore();
  const navigated: string[] = [];
  const client = createClient({
    origin,
    platform: "web",
    coordination,
    store: Effect.succeed(store),
  });
  const home = yield* makeHousehold(
    { origin, platform: "web", navigate: (url) => navigated.push(url), reconnects: Stream.empty },
    client,
  );
  yield* home.states.pipe(
    Stream.filter((s) => s.status === "ready"),
    Stream.runHead,
    Effect.timeout("3 seconds"),
  );
  return { home, store, navigated, client };
});

const peer = by({ membership: "m", trip: 0 });
const posts = () => Arr.filter(visits, (path) => path === "/api/auth/sign-out").length;

test("zero pending signs out immediately", () =>
  Effect.gen(function* () {
    const { home, navigated } = yield* signedIn();
    const result = yield* signOut(home);
    expect(result).toMatchObject({ _tag: "SucceededAction", action: "SignOut" });
    expect(navigated).toEqual(["/"]);
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));

test("durable peer writes before fencing and after consent require the new exact count", () =>
  Effect.gen(function* () {
    const { home, store, navigated } = yield* signedIn();
    const before = posts();
    const initial = yield* home.signOutSnapshot;
    yield* store.record(peer({ kind: "join" }));
    const racing = { ...home, signOutSnapshot: Effect.succeed(initial) };
    const raced = yield* signOut(racing);
    expect(raced).toMatchObject({
      _tag: "SignOutNeedsConfirm",
      consent: { ...initial, pending: 1 },
    });
    const prompt = yield* signOut(home);
    expect(prompt).toMatchObject({
      _tag: "SignOutNeedsConfirm",
      consent: { ...initial, pending: 1 },
    });
    yield* store.record(peer({ kind: "finish", everyone: false }));
    if (prompt._tag !== "SignOutNeedsConfirm") return yield* Effect.fail("expected prompt");
    const changed = yield* signOut(home, prompt.consent);
    expect(changed).toMatchObject({
      _tag: "SignOutNeedsConfirm",
      consent: { ...initial, pending: 2 },
    });
    expect(posts()).toBe(before);
    expect(navigated).toEqual([]);
    if (changed._tag !== "SignOutNeedsConfirm")
      return yield* Effect.fail("expected reconfirmation");
    const result = yield* signOut(home, changed.consent);
    expect(result).toMatchObject({ _tag: "SucceededAction", action: "SignOut" });
    expect(posts()).toBe(before + 1);
    expect(navigated).toEqual(["/"]);
    const kept = yield* store.pendingCount("m");
    expect(kept).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));

test("a failed browser POST cancels the fence and preserves the session and journal", () =>
  Effect.gen(function* () {
    const { home, store, navigated } = yield* signedIn();
    yield* store.record(peer({ kind: "join" }));
    const consent = yield* home.signOutSnapshot;
    const result = yield* signOut(home, consent);
    expect(result).toMatchObject({
      _tag: "FailedAction",
      reason: "offline",
      detail: "Sign-out needs a connection",
    });
    expect(navigated).toEqual([]);
    yield* store.record(peer({ kind: "finish", everyone: false }));
    const snapshot = yield* home.signOutSnapshot;
    expect(snapshot.pending).toBe(2);
    const members = yield* home.members;
    expect(members).toEqual(directory);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      withTransport((input) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        return url.pathname === "/api/auth/sign-out"
          ? Promise.reject(new TypeError("offline"))
          : Promise.resolve(respond(input));
      }),
    ),
    Effect.runPromise,
  ));

test("a competing sign-out refuses without a second POST", () =>
  Effect.gen(function* () {
    const { home, client, navigated } = yield* signedIn();
    const consent = yield* client.signOutSnapshot;
    const attempt = yield* client.beginSignOut(consent);
    if (attempt.kind !== "started") return yield* Effect.fail("expected a live fence");
    const before = posts();
    const result = yield* signOut(home);
    expect(result).toMatchObject({ _tag: "FailedAction", reason: "rejected" });
    expect(posts()).toBe(before);
    expect(navigated).toEqual([]);
    yield* client.cancelSignOut(attempt.attemptId);
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));

test("a foreground wake refreshes a waiting account without waiting for the poll", () => {
  let waiting = true;
  const server = withTransport((input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (waiting && url.pathname === "/api/household")
      return Promise.resolve(Response.json({ status: "waiting" }));
    return Promise.resolve(respond(input));
  });
  return Effect.gen(function* () {
    const wake = yield* Deferred.make<void>();
    const client = createClient({
      origin,
      platform: "web",
      store: Effect.succeed(createMemoryStore()),
    });
    const home = yield* makeHousehold(
      {
        origin,
        platform: "web",
        navigate: () => undefined,
        reconnects: wake.pipe(Deferred.await, Stream.fromEffect),
      },
      client,
    );
    yield* home.states.pipe(
      Stream.filter((s) => s.status === "waiting"),
      Stream.runHead,
      Effect.timeout("3 seconds"),
    );
    waiting = false;
    yield* Deferred.succeed(wake, undefined);
    yield* home.states.pipe(
      Stream.filter((s) => s.status === "ready"),
      Stream.runHead,
      Effect.timeout("3 seconds"),
    );
    const members = yield* home.members;
    expect(members).toEqual(directory);
  }).pipe(Effect.scoped, Effect.provide(server), Effect.runPromise);
});

test("a stale tab cannot revoke the newer session", () =>
  Effect.gen(function* () {
    const { home, store, navigated } = yield* signedIn();
    const before = posts();
    const consent = yield* home.signOutSnapshot;
    yield* store.remember("new");
    const error = yield* Effect.flip(home.signOut(consent));
    expect(error.reason).toBe("stale");
    expect(posts()).toBe(before);
    expect(navigated).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));

for (const busy of [false, true]) {
  test(`enrichment shares sync events when the events lock is ${busy ? "busy" : "available"}`, async () => {
    const opened: string[] = [];
    const listeners = new Map<string, () => void>();
    let revision = 1;
    const previous = Reflect.get(globalThis, "EventSource");
    class Source {
      constructor(url: string) {
        opened.push(url);
      }
      readonly addEventListener = (type: string, listener: () => void) =>
        listeners.set(type, listener);
      readonly close = () => listeners.clear();
    }
    const coordination: ClientCoordination = {
      ...localCoordination(),
      locksAvailable: true,
      withLock: (name, _, body) =>
        busy && name === "events:m"
          ? Effect.succeed({ kind: "busy" })
          : body.pipe(Effect.map((value) => ({ kind: "acquired" as const, value }))),
      subscribe: (listener) => {
        if (busy)
          listeners.set("enrichment", () =>
            listener({ kind: "enrichment", membership: "m", generation: 1 }),
          );
        return () => undefined;
      },
    };
    const server = withTransport((input) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(
        url.pathname === "/api/enrichment"
          ? Response.json({ ...emptyEnrichmentManifest, revision })
          : respond(input),
      );
    });
    Reflect.set(globalThis, "EventSource", Source);
    try {
      await Effect.gen(function* () {
        const { home } = yield* signedIn(coordination);
        const refreshed = home.enrichments.pipe(
          Stream.filter((snapshot) => snapshot.manifest.revision === revision),
          Stream.runHead,
          Effect.timeout("3 seconds"),
        );
        yield* refreshed;
        revision = 2;
        const signal = listeners.get("enrichment");
        expect(signal).toBeDefined();
        signal?.();
        yield* refreshed;
        expect(opened).toEqual(busy ? [] : [`${origin}/api/sync/events?membership=m`]);
      }).pipe(Effect.scoped, Effect.provide(server), Effect.runPromise);
    } finally {
      Reflect.set(globalThis, "EventSource", previous);
    }
  });
}
