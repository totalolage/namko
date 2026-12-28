import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { type ClientOptions, type ClientState, createClient, seenBy } from "../src/client";
import { browserCoordination, hold, localCoordination } from "../src/client-coordination";
import { indexedDbVersion, openIndexedDbStore } from "../src/client-indexeddb";
import { type ClientStore, createMemoryStore, StoreError } from "../src/client-store";
import type { Operation } from "../src/operations";
import { createFakeIndexedDb, fakeKeyRange } from "./client-fake-indexeddb";
import { createFakeServer, type FakeServer } from "./client-fake-server";
import { ids, operation, theirs } from "./client-store-contract";

const never = 1e9;
const milk = { kind: "add", item: "milk", name: "Milk", unit: "l", amount: 3 } as const;
let devices = 0;

function device(
  server: FakeServer,
  store: ClientStore = createMemoryStore(),
  extra: Partial<ClientOptions> = {},
) {
  let counter = 0;
  const prefix = `d${++devices}`;
  const client = createClient({
    origin: "https://namko.test/",
    platform: "pwa",
    store: Effect.succeed(store),
    events: () => Option.none(),
    pollMs: never,
    retryMs: never,
    id: Effect.sync(() => `${prefix}-${++counter}`),
    ...extra,
  });
  const states: ClientState[] = [];
  client.subscribe((next) => states.push(next));
  const run = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    Effect.runPromise(effect.pipe(Effect.provideService(HttpClient.HttpClient, server.client)));
  const exit = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    Effect.runPromiseExit(effect.pipe(Effect.provideService(HttpClient.HttpClient, server.client)));
  return {
    client,
    run,
    store,
    states,
    state: () => states.at(-1),
    start: () => run(client.start),
    sync: () => run(client.sync),
    send: (intent: Parameters<typeof client.send>[0]) => run(client.send(intent)),
    exit,
    stop: () => Effect.runPromise(client.stop),
  };
}

/** Waits up to a second for background work, then lets the assertion report the outcome. */
const eventually = async (check: () => boolean | Promise<boolean>, tries = 200): Promise<void> => {
  if (tries === 0 || (await check())) return;
  await Bun.sleep(5);
  return eventually(check, tries - 1);
};

const session = (store: ClientStore) => Effect.runPromise(store.session);
const journal = (store: ClientStore, membership = "m1") =>
  Effect.runPromise(store.open(membership));

test("first sync pulls every page before the household is ready", async () => {
  const server = createFakeServer();
  server.log.push(operation("s1"), operation("s2"), operation("s3"));
  const phone = device(server);
  expect(phone.state()?.status).toBe("loading");
  await phone.start();
  expect(phone.state()).toMatchObject({ status: "ready", membership: "m1", offline: false });
  expect(ids(phone.state()?.operations ?? [])).toEqual(["s1", "s2", "s3"]);
  const opening = Arr.takeWhile(phone.states, (state) => state.status !== "ready");
  expect(Arr.every(opening, (state) => state.status === "loading")).toBe(true);
  expect(opening.length).toBeGreaterThan(0);
  expect(await session(phone.store)).toEqual(Option.some("m1"));
  await phone.stop();
});

test("an unfinished first sync never opens offline, even for an empty household", async () => {
  const server = createFakeServer();
  server.log.push(operation("a"), operation("b"), operation("c"));
  server.faults.failPullFrom = 2;
  const store = createMemoryStore();
  const phone = device(server, store);
  await phone.start();
  expect(phone.state()).toMatchObject({ status: "error", offline: true });
  expect(await session(store)).toEqual(Option.none());
  expect((await journal(store)).cursor).toBe(2);
  await phone.stop();

  server.faults.offline = true;
  const restarted = device(server, store);
  await restarted.start();
  expect(restarted.state()).toMatchObject({ status: "error", offline: true, operations: [] });
  await restarted.stop();

  server.faults.offline = false;
  server.faults.failPullFrom = Number.POSITIVE_INFINITY;
  await restarted.start();
  expect(restarted.state()?.status).toBe("ready");
  expect(ids(restarted.state()?.operations ?? [])).toEqual(["a", "b", "c"]);
  await restarted.stop();

  const empty = device(createFakeServer());
  await empty.start();
  expect(empty.state()).toMatchObject({ status: "ready", operations: [] });
  expect(await session(empty.store)).toEqual(Option.some("m1"));
  await empty.stop();
});

test("a lost push response retries the same IDs and the server keeps one copy", async () => {
  const server = createFakeServer();
  const phone = device(server);
  await phone.start();
  server.faults.offline = true;
  await phone.send(milk);
  await phone.sync();
  server.faults.offline = false;
  server.faults.dropPushResponse = true;
  await phone.sync();
  expect(phone.state()).toMatchObject({ pending: 1, offline: true });
  expect(server.log.length).toBe(1);
  await phone.sync();
  expect(phone.state()).toMatchObject({ pending: 0, offline: false });
  expect(server.log.length).toBe(1);
  expect(server.log[0]).toMatchObject({ ...milk, v: 1, membership: "m1", trip: 0, seen: [] });
  await phone.stop();
});

test("two devices converge in server order after an offline restart", async () => {
  const server = createFakeServer();
  const { factory } = createFakeIndexedDb();
  const idb = () =>
    Effect.runPromise(openIndexedDbStore({ name: "namko-pwa", factory, keyRange: fakeKeyRange }));
  const first = device(server, await idb());
  const second = device(server);
  await first.start();
  await second.start();
  server.faults.offline = true;
  await first.send(milk);
  await first.send({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p1" });
  await second.send({ kind: "add", item: "bread", name: "Bread", unit: "", amount: null });
  await first.stop();
  await Effect.runPromise(first.store.close);

  const restarted = device(server, await idb());
  await restarted.start();
  expect(restarted.state()).toMatchObject({ status: "ready", offline: true, pending: 2 });
  const queued = ids(restarted.state()?.operations ?? []);
  server.faults.offline = false;
  await second.sync();
  await restarted.sync();
  await second.sync();
  expect(restarted.state()?.pending).toBe(0);
  expect(ids(restarted.state()?.operations ?? [])).toEqual(ids(server.log));
  expect(ids(second.state()?.operations ?? [])).toEqual(ids(server.log));
  expect(ids(server.log).slice(1)).toEqual(queued);
  await restarted.stop();
  await second.stop();
});

test("an interrupted pull resumes from the last applied page", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const phone = device(server, store);
  await phone.start();
  server.log.push(operation("a"), operation("b"), operation("c"), operation("d"));
  server.faults.failPullFrom = 2;
  await phone.sync();
  expect(phone.state()).toMatchObject({ status: "ready", offline: true });
  expect(ids(phone.state()?.operations ?? [])).toEqual(["a", "b"]);
  expect((await journal(store)).cursor).toBe(2);
  server.faults.failPullFrom = Number.POSITIVE_INFINITY;
  await phone.sync();
  expect(ids(phone.state()?.operations ?? [])).toEqual(["a", "b", "c", "d"]);
  expect((await journal(store)).cursor).toBe(4);
  await phone.stop();
});

test("a new membership drops the old journal and its queued writes", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const phone = device(server, store);
  await phone.start();
  server.faults.offline = true;
  await phone.send(milk);
  server.faults.offline = false;
  server.active.delete("m1");
  server.member("m2");
  server.log.push(theirs("other"));
  await phone.sync();
  expect(phone.state()).toMatchObject({ status: "ready", membership: "m2", pending: 0 });
  expect(ids(phone.state()?.operations ?? [])).toEqual(["other"]);
  expect(Arr.some(server.log, (o) => o.membership === "m1")).toBe(false);
  expect((await journal(store)).operations).toEqual([]);
  expect(await session(store)).toEqual(Option.some("m2"));
  await phone.stop();
});

test("a stale rejection with an unchanged membership retries later", async () => {
  const server = createFakeServer();
  const phone = device(server);
  await phone.start();
  server.active.delete("m1");
  server.faults.offline = true;
  await phone.send(milk);
  server.faults.offline = false;
  await phone.sync();
  expect(phone.state()).toMatchObject({
    status: "ready",
    membership: "m1",
    offline: true,
    pending: 1,
  });
  await phone.stop();
});

test("removal clears local data and access refusals withhold the household", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const phone = device(server, store);
  await phone.start();
  server.faults.offline = true;
  await phone.send(milk);
  server.faults.offline = false;
  server.active.delete("m1");
  server.refuse({ status: 200, body: { status: "removed" } });
  await phone.sync();
  expect(phone.state()).toMatchObject({
    status: "removed",
    membership: "",
    operations: [],
    pending: 0,
  });
  expect(await session(store)).toEqual(Option.none());
  expect((await journal(store)).operations).toEqual([]);
  const refused = await phone.exit(phone.client.send(milk));
  expect(refused._tag).toBe("Failure");
  server.refuse({ status: 200, body: { status: "waiting" } });
  await phone.start();
  expect(phone.state()?.status).toBe("waiting");
  server.refuse({ status: 200, body: { status: "declined" } });
  await phone.start();
  expect(phone.state()?.status).toBe("declined");
  server.refuse({ status: 500, body: "oops" });
  await phone.start();
  expect(phone.state()).toMatchObject({ status: "error", offline: true });
  await phone.stop();
});

test("manual retry notices browser approval and local logout locks unsent edits offline", async () => {
  const server = createFakeServer();
  const phone = device(server);
  server.refuse({ status: 401, body: { status: "signed-out" } });
  await phone.start();
  expect(phone.state()?.status).toBe("login");
  server.member("m1");
  await phone.sync();
  expect(phone.state()?.status).toBe("ready");
  server.faults.offline = true;
  await phone.send(milk);
  await Effect.runPromise(phone.client.logout);
  expect(phone.state()).toMatchObject({ status: "login", operations: [] });
  expect(await session(phone.store)).toEqual(Option.none());
  expect((await journal(phone.store)).pending).toHaveLength(1);
  await phone.start();
  expect(phone.state()).toMatchObject({ status: "error", operations: [] });
  await phone.stop();
});

test("a confirmed sign-out keeps the journal but never reopens it offline", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const phone = device(server, store);
  await phone.start();
  server.faults.offline = true;
  await phone.send(milk);
  server.faults.offline = false;
  server.refuse({ status: 401, body: { status: "signed-out" } });
  await phone.start();
  expect(phone.state()).toMatchObject({ status: "login", operations: [] });
  expect(await session(store)).toEqual(Option.none());
  expect((await journal(store)).pending.length).toBe(1);
  await phone.stop();

  server.faults.offline = true;
  const offline = device(server, store);
  await offline.start();
  expect(offline.state()).toMatchObject({ status: "error", operations: [] });
  server.faults.offline = false;
  server.member("m1");
  await offline.start();
  expect(offline.state()).toMatchObject({ status: "ready", pending: 0 });
  expect(server.log.length).toBe(1);
  await offline.stop();
});

test("an event stream from an earlier session cannot steer the new one", async () => {
  const server = createFakeServer();
  const phone = device(server, createMemoryStore(), { events: server.events });
  await phone.start();
  const [old] = server.sources;
  server.active.delete("m1");
  server.member("m2");
  server.refuse({ status: 200, body: { status: "active", membership: "m2" } });
  server.emit("revoked");
  await eventually(() => phone.state()?.status === "ready" && phone.state()?.membership === "m2");
  expect(phone.state()).toMatchObject({ status: "ready", membership: "m2" });
  await eventually(() => server.sources.size === 1);
  expect(server.sources.size).toBe(1);
  server.refuse({ status: 200, body: { status: "removed" } });
  old?.emit("revoked");
  old?.emit("cursor");
  await Bun.sleep(5);
  expect(phone.state()).toMatchObject({ status: "ready", membership: "m2" });
  await phone.stop();
});

test("android requires the SQLite store", async () => {
  const server = createFakeServer();
  const android = createClient({ origin: "https://namko.test", platform: "android" });
  const states: string[] = [];
  android.subscribe((state) => states.push(state.status));
  await Effect.runPromise(
    android.start.pipe(Effect.provideService(HttpClient.HttpClient, server.client)),
  );
  expect(states).toEqual(["loading", "error"]);
  await Effect.runPromise(android.stop);
});

test("invalid intents and sends before the first sync are rejected", async () => {
  const server = createFakeServer();
  const phone = device(server);
  expect((await phone.exit(phone.client.send(milk)))._tag).toBe("Failure");
  await phone.start();
  expect((await phone.exit(phone.client.send({ ...milk, item: "" })))._tag).toBe("Failure");
  expect(phone.state()?.pending).toBe(0);
  await phone.stop();
});

test("stream errors cannot postpone a queued upload retry", async () => {
  const server = createFakeServer();
  const phone = device(server, createMemoryStore(), { events: server.events, retryMs: 40 });
  await phone.start();
  server.faults.offline = true;
  await phone.send(milk);
  await phone.sync();
  expect(phone.state()).toMatchObject({ offline: true, pending: 1 });
  server.emit("error");
  server.emit("error");
  server.faults.offline = false;
  await eventually(() => phone.state()?.pending === 0);
  await phone.stop();
  expect(phone.state()).toMatchObject({ offline: false, pending: 0 });
  expect(server.log).toHaveLength(1);
});

test("cursor events prompt a pull and stream errors fall back to polling", async () => {
  const server = createFakeServer();
  const phone = device(server, createMemoryStore(), { events: server.events, pollMs: 5 });
  await phone.start();
  server.emit("open");
  server.log.push(operation("remote"));
  server.emit("cursor");
  await Bun.sleep(10);
  await phone.sync();
  expect(ids(phone.state()?.operations ?? [])).toEqual(["remote"]);
  server.emit("error");
  server.log.push(operation("polled"));
  await eventually(() => phone.state()?.operations.length === 2);
  expect(ids(phone.state()?.operations ?? [])).toEqual(["remote", "polled"]);
  await phone.stop();
  expect(server.sources.size).toBe(0);
});

test("photos upload apart from the journal, retry and drop permanent rejections", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const phone = device(server, store);
  await phone.start();
  server.faults.photoStatus = 503;
  const bytes = new Uint8Array([7, 8]);
  const id = await phone.exit(phone.client.photo({ bytes, type: "image/jpeg" }));
  const photo = id._tag === "Success" ? id.value : "";
  await phone.send({ kind: "recipe", recipe: "r1", base: "", name: "Soup", photo });
  await phone.sync();
  await Bun.sleep(5);
  expect(phone.state()?.pending).toBe(0);
  expect((await Effect.runPromise(store.photos("m1"))).length).toBe(1);
  server.faults.photoStatus = 201;
  await phone.sync();
  await eventually(async () => (await Effect.runPromise(store.photos("m1"))).length === 0);
  expect(server.photos.get(photo)).toEqual({ type: "image/jpeg", bytes });
  expect(await Effect.runPromise(store.photos("m1"))).toEqual([]);
  server.faults.photoStatus = 422;
  await phone.exit(phone.client.photo({ bytes, type: "image/png" }));
  await eventually(async () => (await Effect.runPromise(store.photos("m1"))).length === 0);
  expect(await Effect.runPromise(store.photos("m1"))).toEqual([]);
  await phone.stop();
});

test("a photo upload for a stale membership rechecks access", async () => {
  const server = createFakeServer();
  const phone = device(server);
  await phone.start();
  server.faults.photoStatus = 403;
  server.refuse({ status: 200, body: { status: "removed" } });
  await phone.exit(phone.client.photo({ bytes: new Uint8Array([1]), type: "image/png" }));
  await eventually(() => phone.state()?.status === "removed");
  expect(phone.state()?.status).toBe("removed");
  await phone.stop();
});

test("seen lists only the events each intent can race with", () => {
  const base = { v: 1, membership: "m1", at: 1 } as const;
  const history: Operation[] = [
    { ...base, id: "a0", trip: 1, kind: "add", item: "milk", name: "Milk", unit: "l", amount: 1 },
    {
      ...base,
      id: "a1",
      trip: 1,
      kind: "add",
      item: "bread",
      name: "Bread",
      unit: "",
      amount: null,
    },
    { ...base, id: "b0", trip: 0, kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p0" },
    { ...base, id: "b1", trip: 1, kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p1" },
    {
      ...base,
      id: "b2",
      trip: 1,
      kind: "buy",
      item: "bread",
      unit: "ks",
      amount: 1,
      purchase: "p2",
    },
    { ...base, id: "j1", trip: 1, kind: "join" },
    { ...base, id: "j0", trip: 0, kind: "join" },
  ];
  const quantity = { item: "milk", unit: "l", amount: 2 } as const;
  const seen = (intent: Parameters<typeof seenBy>[0]["intent"], trip = 1, operations = history) =>
    seenBy({ intent, operations, trip });
  expect(seen({ kind: "add", name: "Milk", ...quantity })).toEqual({ seen: ["a0"] });
  expect(seen({ kind: "buy", purchase: "p3", ...quantity })).toEqual({ seen: ["b0", "b1"] });
  expect(seen({ kind: "set", ...quantity })).toEqual({ seen: ["b0", "b1"] });
  // An older purchase stays listed until a newer one that knew of it stands in for it.
  const buy = { kind: "buy", purchase: "p3", ...quantity } as const;
  expect(seen(buy, 9)).toEqual({ seen: ["b0", "b1"] });
  const chained = Arr.map(history, (o) => (o.id === "b1" ? { ...o, seen: ["b0"] } : o));
  expect(seen(buy, 9, chained)).toEqual({ seen: ["b1"] });
  expect(seen(buy, 1, chained)).toEqual({ seen: ["b0", "b1"] });
  expect(seen({ kind: "remove", item: "milk", unit: "l" })).toEqual({});
});

test("sent ticks list purchases by derived session, not by the trip they were stored with", async () => {
  const server = createFakeServer();
  const at = await Effect.runPromise(Clock.currentTimeMillis);
  const day = 24 * 60 * 60_000;
  const tick = (id: string, item: string, daysAgo: number, trip: number): Operation => ({
    ...{ v: 1, id, membership: "m2", trip, at: at - daysAgo * day },
    ...{ kind: "buy", item, unit: "l", amount: 1, purchase: id },
  });
  // The apple synced late, so the milk belongs to session 1 although it was stored as 0.
  server.log.push(tick("milk", "milk", 2, 0), tick("apple", "apple", 3, 0));
  const phone = device(server);
  await phone.start();
  await phone.send({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "again" });
  const sent = Arr.findFirst(
    phone.state()?.operations ?? [],
    (o) => o.kind === "buy" && o.purchase === "again",
  );
  expect(Option.getOrUndefined(sent)).toMatchObject({ trip: 2, seen: ["milk"] });
  await phone.stop();
});

test("browsers default to IndexedDB and a credentialed EventSource", async () => {
  const server = createFakeServer();
  const opened: string[] = [];
  Reflect.set(
    globalThis,
    "EventSource",
    function Source(url: string, init: { withCredentials: boolean }) {
      opened.push(`${url} ${init.withCredentials}`);
      return { addEventListener: Function.prototype, close: Function.prototype };
    },
  );
  const { factory, databases } = createFakeIndexedDb();
  Reflect.set(globalThis, "indexedDB", factory);
  Reflect.set(globalThis, "IDBKeyRange", fakeKeyRange);
  try {
    const web = createClient({ origin: "https://namko.test", platform: "web", pollMs: never });
    await Effect.runPromise(
      web.start.pipe(Effect.provideService(HttpClient.HttpClient, server.client)),
    );
    await Effect.runPromise(web.stop);
    expect(opened).toEqual(["https://namko.test/api/sync/events?membership=m1 true"]);
    expect([...databases.keys()]).toEqual(["namko-web"]);
  } finally {
    Reflect.deleteProperty(globalThis, "EventSource");
    Reflect.deleteProperty(globalThis, "indexedDB");
    Reflect.deleteProperty(globalThis, "IDBKeyRange");
  }
});

test("incompatible server replies (426 or undecodable 200) and undecodable local storage pause sync and keep local data", async () => {
  const jsonResponse = (status: number, body: Schema.Json) =>
    HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(body, { status }))),
    );

  // 1. 426 on /api/household pauses sync without wiping the remembered session or local journal.
  const store = createMemoryStore();
  await Effect.runPromise(store.remember("m1"));
  await Effect.runPromise(store.record(operation("pending-1")));
  const upgradeClient = createClient({
    origin: "https://namko.test",
    platform: "pwa",
    store: Effect.succeed(store),
    events: () => Option.none(),
    pollMs: never,
    retryMs: never,
  });
  let latest: ClientState | undefined;
  upgradeClient.subscribe((next) => {
    latest = next;
  });
  await Effect.runPromise(
    upgradeClient.start.pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        jsonResponse(426, {
          _tag: "UpgradeRequired",
          minSupportedVersionCode: 1,
          minSupportedJsApiVersion: 99,
        }),
      ),
    ),
  );
  expect(latest).toMatchObject({ status: "incompatible", offline: false, pending: 1 });
  expect(await session(store)).toEqual(Option.some("m1"));
  expect((await journal(store)).pending).toEqual(["pending-1"]);
  await Effect.runPromise(upgradeClient.stop);

  // 2. 200 on /api/sync/pull with an unknown operation shape reports incompatible instead of offline.
  const futurePullHttp = HttpClient.make((request) => {
    const path = new URL(request.url).pathname;
    const body =
      path === "/api/household"
        ? { status: "active", membership: "m1" }
        : {
            operations: [{ v: 2, id: "future-1", kind: "unknown-future-op" }],
            cursor: 1,
            more: false,
          };
    return Effect.succeed(
      HttpClientResponse.fromWeb(request, Response.json(body, { status: 200 })),
    );
  });
  const futureClient = createClient({
    origin: "https://namko.test",
    platform: "pwa",
    store: Effect.succeed(createMemoryStore()),
    events: () => Option.none(),
    pollMs: never,
    retryMs: never,
  });
  let futureState: ClientState | undefined;
  futureClient.subscribe((next) => {
    futureState = next;
  });
  await Effect.runPromise(
    futureClient.start.pipe(Effect.provideService(HttpClient.HttpClient, futurePullHttp)),
  );
  expect(futureState).toMatchObject({ status: "incompatible", offline: false });
  await Effect.runPromise(futureClient.stop);

  // 3. A local storage SchemaError on boot also surfaces as incompatible rather than offline.
  const schemaFailure = Effect.runSync(
    Schema.decodeUnknownEffect(Schema.Struct({ ok: Schema.String }))({ ok: 123 }).pipe(
      Effect.result,
    ),
  );
  expect(schemaFailure._tag).toBe("Failure");
  const badStore: ClientStore = {
    ...createMemoryStore(),
    session: Effect.succeedSome("m1"),
    open: () =>
      Effect.fail(
        StoreError.make({
          cause: schemaFailure._tag === "Failure" ? schemaFailure.failure : new Error("bad"),
        }),
      ),
  };
  const localMismatch = createClient({
    origin: "https://namko.test",
    platform: "pwa",
    store: Effect.succeed(badStore),
    events: () => Option.none(),
    pollMs: never,
    retryMs: never,
  });
  let localState: ClientState | undefined;
  localMismatch.subscribe((next) => {
    localState = next;
  });
  await Effect.runPromise(
    localMismatch.start.pipe(
      Effect.provideService(HttpClient.HttpClient, createFakeServer().client),
    ),
  );
  expect(localState).toMatchObject({ status: "incompatible", offline: false });
  await Effect.runPromise(localMismatch.stop);
});

function webLocks() {
  const held = new Set<string>();
  const request = async <T>(
    name: string,
    options: { ifAvailable?: boolean; signal?: AbortSignal },
    body: (lock: object | null) => Promise<T> | undefined,
  ) => {
    if (options.ifAvailable === true && options.signal !== undefined)
      throw new DOMException(
        "The 'signal' and 'ifAvailable' options cannot be used together.",
        "NotSupportedError",
      );
    if (options.ifAvailable !== true) throw new Error("Expected a nonblocking request");
    if (held.has(name)) return body(null);
    held.add(name);
    try {
      return await body({});
    } finally {
      held.delete(name);
    }
  };
  Reflect.set(navigator, "locks", { request });
  return { held, restore: () => Reflect.deleteProperty(navigator, "locks") };
}

test("browser locks are namespaced, interruptible and degrade after rejection", async () => {
  const locks = webLocks();
  try {
    const web = browserCoordination("web");
    const pwa = browserCoordination("pwa");
    const lease = await Effect.runPromise(hold(web, "events:m1"));
    expect(locks.held.has("namko-web:events:m1")).toBe(true);
    const busy = await Effect.runPromise(hold(web, "events:m1"));
    expect(busy.kind).toBe("busy");
    const other = await Effect.runPromise(hold(pwa, "events:m1"));
    expect(locks.held.has("namko-pwa:events:m1")).toBe(true);
    await Effect.runPromise(lease.release);
    await Effect.runPromise(other.release);
    expect(locks.held.size).toBe(0);
    Reflect.set(navigator, "locks", {
      request: () => {
        throw new Error("disabled");
      },
    });
    const denied = browserCoordination("web");
    expect((await Effect.runPromise(hold(denied, "sync:m1"))).kind).toBe("unsupported");
    expect(denied.locksAvailable).toBe(false);
  } finally {
    locks.restore();
  }
});

test("a skipped follower waits for the leader's journal notice and takes over after a missed write", async () => {
  const locks = webLocks();
  const server = createFakeServer();
  const store = createMemoryStore();
  const leader = device(server, store, {
    coordination: browserCoordination("web"),
    events: server.events,
  });
  const follower = device(server, store, {
    coordination: browserCoordination("web"),
    events: server.events,
  });
  try {
    await leader.start();
    await follower.start();
    expect(server.sources.size).toBe(1);
    locks.held.add("namko-web:sync:m1");
    await follower.send(milk);
    await follower.sync();
    await eventually(() => leader.state()?.pending === 1);
    expect(leader.state()).toMatchObject({ pending: 1, deferred: 1 });
    expect(follower.state()).toMatchObject({ pending: 1, deferred: 0 });
    locks.held.delete("namko-web:sync:m1");
    await leader.sync();
    await eventually(() => follower.state()?.pending === 0);
    expect(follower.state()?.pending).toBe(0);
    expect(Arr.every(follower.states, (state) => state.deferred === 0)).toBe(true);
    await leader.stop();
    await Effect.runPromise(store.record(operation("missed")));
    await follower.run(follower.client.wake);
    expect(server.sources.size).toBe(1);
    expect(ids(server.log)).toContain("missed");
    expect(follower.state()).toMatchObject({ pending: 0, offline: false });
  } finally {
    await leader.stop();
    await follower.stop();
    locks.restore();
  }
});

test("interactive sends hide fast writes, expire on a busy follower and end on session switch", async () => {
  const locks = webLocks();
  const server = createFakeServer();
  const phone = device(server, createMemoryStore(), {
    coordination: browserCoordination("pwa"),
    interactiveWaitMs: 40,
  });
  try {
    await phone.start();
    await phone.send({ kind: "unit", unit: "sáček" });
    await phone.sync();
    expect(Arr.every(phone.states, (state) => state.deferred === 0)).toBe(true);
    locks.held.add("namko-pwa:sync:m1");
    await phone.send({ kind: "unit", unit: "krabice" });
    expect(phone.state()).toMatchObject({ pending: 1, deferred: 0 });
    await eventually(() => phone.state()?.deferred === 1);
    expect(phone.state()).toMatchObject({ pending: 1, deferred: 1 });
    await phone.send(milk);
    expect(phone.state()).toMatchObject({ pending: 2, deferred: 1 });
    server.active.delete("m1");
    server.member("m2");
    locks.held.delete("namko-pwa:sync:m1");
    await phone.sync();
    expect(phone.state()).toMatchObject({
      membership: "m2",
      pending: 0,
      deferred: 0,
    });
    expect(
      Arr.every(phone.states, (state) => state.deferred >= 0 && state.deferred <= state.pending),
    ).toBe(true);
  } finally {
    await phone.stop();
    locks.restore();
  }
});

test("offline sends and crash recovery expose deferred work immediately", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const phone = device(server, store, {
    coordination: { ...localCoordination(), online: Effect.succeed(false) },
  });
  await phone.start();
  server.faults.offline = true;
  await phone.send(milk);
  expect(phone.state()).toMatchObject({ pending: 1, deferred: 1 });
  await phone.stop();
  const restarted = device(server, store);
  await restarted.start();
  expect(restarted.state()).toMatchObject({ pending: 1, deferred: 1, offline: true });
  await restarted.stop();
});

for (const supported of [true, false]) {
  test(`paused sign-out excludes same-tab and peer writes, including peer startup, locks=${supported}`, async () => {
    const locks = webLocks();
    const server = createFakeServer();
    const store = createMemoryStore();
    const tab = () =>
      device(server, store, {
        coordination: supported ? browserCoordination("web") : localCoordination(),
      });
    const first = tab();
    const peer = tab();
    try {
      await first.start();
      const consent = await first.run(first.client.signOutSnapshot);
      const token = await first.run(first.client.beginSignOut(consent));
      expect(token.kind).toBe("started");
      if (token.kind !== "started") return;
      await peer.start();
      expect(await peer.run(peer.client.beginSignOut(consent))).toEqual({ kind: "busy" });
      const blocked = await first.run(
        Effect.all(
          [Effect.result(first.client.send(milk)), Effect.result(peer.client.send(milk))],
          { concurrency: "unbounded" },
        ),
      );
      const notReady = { _tag: "Failure", failure: { reason: "not-ready" } };
      expect(blocked).toMatchObject([notReady, notReady]);
      server.faults.offline = true;
      await first.run(first.client.cancelSignOut(token.attemptId));
      await peer.send(milk);
      const nextConsent = await first.run(first.client.signOutSnapshot);
      expect(nextConsent.pending).toBe(1);
      expect(await first.run(first.client.beginSignOut(consent))).toEqual({
        kind: "changed",
        ...nextConsent,
      });
      const next = await first.run(first.client.beginSignOut(nextConsent));
      expect(next.kind).toBe("started");
      if (next.kind !== "started") return;
      const pending = await journal(store);
      await Effect.runPromise(store.acknowledge(pending.operations));
      expect(await first.run(first.client.finishSignOut(next))).toBe("released");
      expect(first.state()?.status).toBe("login");
      if (supported) await eventually(() => peer.state()?.status === "login");
      expect(peer.state()?.status).toBe(supported ? "login" : "ready");
      const restart = tab();
      await restart.start();
      expect(restart.state()).toMatchObject({ status: "error", operations: [] });
      await restart.stop();
    } finally {
      await first.stop();
      await peer.stop();
      locks.restore();
    }
  });
}

test("expired sign-out isolates the session even after a peer retires its fence", () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const owner = device(server, store);
  const peer = device(server, store);
  return owner.run(
    Effect.gen(function* () {
      yield* owner.client.start;
      yield* peer.client.start;
      const consent = yield* owner.client.signOutSnapshot;
      const token = yield* owner.client.beginSignOut(consent);
      expect(token.kind).toBe("started");
      if (token.kind !== "started") return;
      server.faults.offline = true;
      yield* TestClock.adjust(30_001);
      yield* peer.client.send(milk);
      const result = yield* owner.client.finishSignOut(token);
      expect(result).toBe("expired");
      const remembered = yield* store.session;
      expect(remembered).toEqual(Option.none());
      const pending = yield* store.pendingCount("m1");
      expect(pending).toBe(1);
      yield* peer.client.stop;
      yield* owner.client.stop;
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("failed initial pulls escalate through successful access checks and wake coalesces retries", () => {
  const server = createFakeServer();
  server.faults.failPullFrom = 0;
  let failures = 0;
  const phone = device(server, createMemoryStore(), {
    retryBaseMs: 100,
    retryMaxMs: 300,
    jitter: Effect.sync(() => {
      failures++;
      return 0;
    }),
  });
  const scheduled = TestClock.testClockWith(
    Effect.fn("scheduled")(function* (clock) {
      for (let n = 0; n < 100 && clock.stateUnsafe().sleeps.length === 0; n++)
        yield* Effect.yieldNow;
    }),
  );
  const expectRetry = Effect.fn("expectRetry")(function* (delay: number) {
    const previous = failures;
    yield* TestClock.adjust(delay - 1);
    expect(failures).toBe(previous);
    yield* TestClock.adjust(1);
    yield* scheduled;
    expect(failures).toBe(previous + 1);
  });
  return phone.run(
    Effect.gen(function* () {
      yield* phone.client.start;
      expect(failures).toBe(1);
      yield* expectRetry(50);
      yield* expectRetry(100);
      yield* expectRetry(150);
      yield* Effect.all([phone.client.wake, phone.client.wake, phone.client.wake], {
        concurrency: "unbounded",
      });
      expect(failures).toBe(5);
      yield* expectRetry(50);
      server.faults.failPullFrom = Number.POSITIVE_INFINITY;
      yield* TestClock.adjust(100);
      yield* scheduled;
      expect(phone.state()?.status).toBe("ready");
      server.faults.failPullFrom = 0;
      yield* phone.client.sync;
      yield* expectRetry(50);
      yield* phone.client.stop;
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

function eventHub() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener: (type: string, listener: () => void) => {
      const set = listeners.get(type) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
    emit: (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
}

test("hidden browser tabs release the event stream until a visible wake", async () => {
  const locks = webLocks();
  const server = createFakeServer();
  const events = eventHub();
  const document = Object.assign(eventHub(), { visibilityState: "visible" });
  Reflect.set(globalThis, "document", document);
  Reflect.set(globalThis, "window", events);
  const phone = device(server, createMemoryStore(), { events: server.events });
  try {
    await phone.start();
    expect(server.sources.size).toBe(1);
    document.visibilityState = "hidden";
    document.emit("visibilitychange");
    await eventually(() => server.sources.size === 0);
    expect(locks.held.has("namko-pwa:events:m1")).toBe(false);
    await phone.run(phone.client.wake);
    expect(server.sources.size).toBe(0);
    document.visibilityState = "visible";
    await phone.run(phone.client.wake);
    expect(server.sources.size).toBe(1);
    events.emit("pagehide");
    await eventually(() => server.sources.size === 0);
    expect(locks.held.has("namko-pwa:events:m1")).toBe(false);
  } finally {
    await phone.stop();
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
    locks.restore();
  }
});

test("notices reject excess payload fields and stay within the platform namespace", async () => {
  const web = browserCoordination("web");
  const pwa = browserCoordination("pwa");
  const notices: string[] = [];
  const unsubscribe = web.subscribe(
    (notice) => notices.push(notice.membership),
    () => undefined,
  );
  const other = pwa.subscribe(
    () => notices.push("wrong platform"),
    () => undefined,
  );
  const channel = new BroadcastChannel("namko-web:notices");
  try {
    channel.postMessage({
      kind: "journal",
      membership: "rejected",
      generation: 1,
      payload: "private",
    });
    channel.postMessage({ kind: "journal", membership: "accepted", generation: 1 });
    await eventually(() => notices.length > 0);
    expect(notices).toEqual(["accepted"]);
  } finally {
    channel.close();
    unsubscribe();
    other();
  }
});

test("restricted browsers can sync without locks or a broadcast channel", async () => {
  const Channel = globalThis.BroadcastChannel;
  Reflect.set(
    globalThis,
    "BroadcastChannel",
    class Disabled {
      constructor() {
        throw new Error("disabled");
      }
    },
  );
  const server = createFakeServer();
  const coordination = browserCoordination("web");
  const phone = device(server, createMemoryStore(), { coordination });
  try {
    expect(coordination.locksAvailable).toBe(false);
    await phone.start();
    await phone.send(milk);
    await phone.sync();
    expect(server.log).toHaveLength(1);
    expect(phone.state()).toMatchObject({ pending: 0, offline: false });
  } finally {
    await phone.stop();
    Reflect.set(globalThis, "BroadcastChannel", Channel);
  }
});

test("a missed logout followed by a peer sign-in preserves the previous outbox", async () => {
  const server = createFakeServer();
  const store = createMemoryStore();
  const channel = browserCoordination("web");
  const peer = device(server, store, {
    coordination: {
      ...channel,
      notify: (notice) => (notice.kind === "logout" ? Effect.void : channel.notify(notice)),
    },
  });
  const stale = device(server, store, { coordination: browserCoordination("web") });
  try {
    await peer.start();
    await stale.start();
    await Effect.runPromise(store.record(operation("unsent")));
    await peer.run(peer.client.logout);
    expect(stale.state()?.membership).toBe("m1");
    server.active.delete("m1");
    server.member("m2");
    await peer.start();
    await eventually(() => stale.state()?.membership === "m2");
    expect(stale.state()?.membership).toBe("m2");
    expect((await journal(store)).pending).toEqual(["unsent"]);
  } finally {
    await peer.stop();
    await stale.stop();
  }
});

test("a stale tab cannot start sign-out for a newer account", async () => {
  const server = createFakeServer();
  const stale = device(server);
  const peer = device(server, stale.store);
  try {
    await stale.start();
    await peer.start();
    const consent = await stale.run(stale.client.signOutSnapshot);
    await peer.run(peer.client.logout);
    server.member("m2");
    await peer.start();
    expect(await stale.run(stale.client.beginSignOut(consent))).toEqual({ kind: "stale" });
    expect(await session(stale.store)).toEqual(Option.some("m2"));
    await peer.send(milk);
  } finally {
    await stale.stop();
    await peer.stop();
  }
});

test("one leader stream delivers enrichment to both tabs", async () => {
  const locks = webLocks();
  const server = createFakeServer();
  const store = createMemoryStore();
  const streams = new Set<() => void>();
  const tab = () =>
    device(server, store, {
      coordination: browserCoordination("web"),
      events: () =>
        Option.some({
          addEventListener: (type, listener) => {
            if (type === "enrichment") streams.add(listener);
          },
          close: () => streams.clear(),
        }),
    });
  const leader = tab();
  const follower = tab();
  const local: string[] = [];
  const remote: string[] = [];
  leader.client.onEnrichment((membership) => local.push(membership));
  const unsubscribe = follower.client.onEnrichment((membership) => remote.push(membership));
  try {
    await leader.start();
    await follower.start();
    expect(streams.size).toBe(1);
    for (const emit of streams) emit();
    await eventually(() => remote.length > 0);
    expect(local).toEqual(["m1"]);
    expect(remote).toEqual(["m1"]);
    unsubscribe();
    for (const emit of streams) emit();
    await eventually(() => local.length === 2);
    expect(local).toEqual(["m1", "m1"]);
    expect(remote).toEqual(["m1"]);
  } finally {
    await leader.stop();
    await follower.stop();
    locks.restore();
  }
});

test("a newer IndexedDB version pauses startup and active sync without retries", async () => {
  const fake = createFakeIndexedDb();
  const name = "namko-version";
  const server = createFakeServer();
  const tab = () =>
    device(server, undefined, {
      store: openIndexedDbStore({ name, factory: fake.factory, keyRange: fakeKeyRange }),
      events: server.events,
      pollMs: 50,
      retryMs: 1,
    });
  const active = tab();
  const fresh = tab();
  try {
    await active.start();
    expect(active.state()?.status).toBe("ready");
    const upgraded = Promise.withResolvers<void>();
    fake.factory.open(name, indexedDbVersion + 1).onsuccess = () => upgraded.resolve();
    await upgraded.promise;
    await active.sync();
    await fresh.start();
    const paused = { status: "incompatible", offline: false };
    expect(active.state()).toMatchObject(paused);
    expect(fresh.state()).toMatchObject(paused);
    expect(server.sources.size).toBe(0);
    const opens = fake.opens;
    await Bun.sleep(75);
    expect(fake.opens).toBe(opens);
    expect(active.state()).toMatchObject(paused);
    expect(fresh.state()).toMatchObject(paused);
  } finally {
    await active.stop();
    await fresh.stop();
  }
});

test("access refresh preserves pending edits when logout cleared the durable session", async () => {
  const server = createFakeServer();
  const tab = device(server);
  try {
    await tab.start();
    await Effect.runPromise(tab.store.record(operation("unsent")));
    const consent = await tab.run(tab.client.signOutSnapshot);
    await Effect.runPromise(tab.store.release);
    server.active.delete("m1");
    server.member("m2");
    await tab.sync();
    expect(tab.state()).toMatchObject({ status: "ready", membership: "m2" });
    expect(await tab.run(tab.client.beginSignOut(consent))).toEqual({ kind: "stale" });
    expect(tab.state()).toMatchObject({ status: "ready", membership: "m2" });
    expect((await journal(tab.store)).pending).toEqual(["unsent"]);
  } finally {
    await tab.stop();
  }
});

for (const status of ["waiting", "declined", "removed"]) {
  test(`rejected push after a missed logout preserves the journal for a ${status} account`, async () => {
    const server = createFakeServer();
    const stale = device(server);
    const peer = device(server, stale.store);
    try {
      await stale.start();
      await peer.start();
      await Effect.runPromise(stale.store.record(operation("unsent")));
      await peer.run(peer.client.logout);
      server.active.delete("m1");
      server.refuse({ status: 200, body: { status } });
      await peer.start();
      expect(stale.state()?.status).toBe("ready");
      await stale.sync();
      expect(stale.state()).toMatchObject({ status, operations: [] });
      expect((await journal(stale.store)).pending).toEqual(["unsent"]);
    } finally {
      await stale.stop();
      await peer.stop();
    }
  });
}

test("offline stale sign-out immediately detaches the mirror after a missed logout", async () => {
  const server = createFakeServer();
  server.log.push(operation("private"));
  const stale = device(server);
  const peer = device(server, stale.store);
  try {
    await stale.start();
    await peer.start();
    const consent = await stale.run(stale.client.signOutSnapshot);
    await peer.run(peer.client.logout);
    server.faults.offline = true;
    expect(stale.state()?.operations).toHaveLength(1);
    expect(await stale.run(stale.client.beginSignOut(consent))).toEqual({ kind: "stale" });
    expect(stale.state()).toMatchObject({
      status: "login",
      membership: "",
      offline: false,
      operations: [],
    });
  } finally {
    await stale.stop();
    await peer.stop();
  }
});

test("consent from a previous sign-in cannot fence a replacement edit at the same count", async () => {
  const server = createFakeServer();
  const stale = device(server);
  const peer = device(server, stale.store);
  try {
    await stale.start();
    await peer.start();
    await Effect.runPromise(stale.store.record(operation("first")));
    const consent = await stale.run(stale.client.signOutSnapshot);
    expect(consent.pending).toBe(1);
    await peer.run(peer.client.logout);
    await peer.start();
    await Effect.runPromise(stale.store.record(operation("replacement")));
    expect((await peer.run(peer.client.signOutSnapshot)).pending).toBe(consent.pending);
    expect(await stale.run(stale.client.beginSignOut(consent))).toEqual({ kind: "stale" });
    expect(stale.state()?.status).toBe("login");
    expect(await session(stale.store)).toEqual(Option.some("m1"));
    expect((await journal(stale.store)).pending).toEqual(["replacement"]);
    await peer.send(milk);
  } finally {
    await stale.stop();
    await peer.stop();
  }
});

test("a same-membership refresh during confirmation keeps the replacement session signed in", async () => {
  const server = createFakeServer();
  let unauthorized = false;
  const client = HttpClient.make((request) => {
    if (unauthorized && new URL(request.url).pathname === "/api/sync/push") {
      unauthorized = false;
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json({}, { status: 401 })),
      );
    }
    return server.client.execute(request);
  });
  const tab = device({ ...server, client });
  const peer = device(server, tab.store);
  try {
    await tab.start();
    await peer.start();
    await tab.run(tab.store.record(operation("first")));
    const consent = await tab.run(tab.client.signOutSnapshot);
    expect(consent).toEqual({ membership: "m1", sessionEpoch: 1, pending: 1 });
    await peer.run(peer.client.logout);
    unauthorized = true;
    await tab.sync();
    expect(unauthorized).toBe(false);
    await tab.sync();
    await tab.run(tab.store.record(operation("replacement")));
    const replacement = { ...consent, sessionEpoch: 2 };
    expect(await tab.run(tab.client.signOutSnapshot)).toEqual(replacement);
    expect(await tab.run(tab.client.beginSignOut(consent))).toEqual({ kind: "stale" });
    expect(tab.state()).toMatchObject({ status: "ready", membership: "m1" });
    expect(await tab.run(tab.client.signOutSnapshot)).toEqual(replacement);
    expect((await journal(tab.store)).pending).toEqual(["replacement"]);
    await tab.send(milk);
  } finally {
    await tab.stop();
    await peer.stop();
  }
});

for (const action of ["signOutSnapshot", "beginSignOut"]) {
  test(`${action} reports incompatible storage after an IndexedDB upgrade`, async () => {
    const fake = createFakeIndexedDb();
    const name = "namko-signout";
    const tab = device(createFakeServer(), undefined, {
      store: openIndexedDbStore({ name, factory: fake.factory, keyRange: fakeKeyRange }),
    });
    try {
      await tab.start();
      const upgraded = Promise.withResolvers<void>();
      fake.factory.open(name, indexedDbVersion + 1).onsuccess = () => upgraded.resolve();
      await upgraded.promise;
      const failure =
        action === "signOutSnapshot"
          ? await tab.run(Effect.flip(tab.client.signOutSnapshot))
          : await tab.run(
              Effect.flip(
                tab.client.beginSignOut({ pending: 0, membership: "m1", sessionEpoch: 1 }),
              ),
            );
      expect(failure.reason).toBe("storage");
      expect(tab.state()).toMatchObject({ status: "incompatible", offline: false });
    } finally {
      await tab.stop();
    }
  });
}
