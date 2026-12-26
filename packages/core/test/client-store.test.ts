import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as References from "effect/References";
import {
  type IndexedDbFactory,
  indexedDbVersion,
  openIndexedDbStore,
} from "../src/client-indexeddb";
import { createMemoryStore } from "../src/client-store";
import { createFakeIndexedDb, fakeKeyRange } from "./client-fake-indexeddb";
import { ids, operation, storeContract, theirs } from "./client-store-contract";

storeContract({
  name: "memory",
  fresh: Effect.sync(() => {
    const store = createMemoryStore();
    return { store, reopen: Effect.succeed(store) };
  }),
});

const idb = (factory = createFakeIndexedDb().factory) =>
  openIndexedDbStore({ name: "namko-test", factory, keyRange: fakeKeyRange });

storeContract({
  name: "IndexedDB",
  fresh: Effect.gen(function* () {
    const { factory } = createFakeIndexedDb();
    const store = yield* idb(factory);
    return { store, reopen: idb(factory) };
  }),
});

/** Opens a raw connection the way another tab would. */
const rawOpen = (factory: IndexedDbFactory, version: number) =>
  Effect.runPromise(
    Effect.callback<number>((resume) => {
      const request = factory.open("namko-test", version);
      request.onupgradeneeded = (event) => resume(Effect.succeed(event.oldVersion));
      request.onsuccess = () => resume(Effect.succeed(version));
      request.onblocked = () => resume(Effect.succeed(-1));
    }),
  );

test("an interrupted page leaves the cursor and journal at the last commit", async () => {
  const { factory, interrupt } = createFakeIndexedDb();
  const store = await Effect.runPromise(idb(factory));
  await Effect.runPromise(store.open("m1"));
  await Effect.runPromise(store.record(operation("a")));
  await Effect.runPromise(store.apply({ membership: "m1", operations: [theirs("b")], cursor: 1 }));
  interrupt(true);
  const page = { membership: "m1", operations: [theirs("c")], cursor: 2 };
  expect((await Effect.runPromiseExit(store.apply(page)))._tag).toBe("Failure");
  expect((await Effect.runPromiseExit(store.acknowledge([operation("a")])))._tag).toBe("Failure");
  interrupt(false);
  await Effect.runPromise(store.close);
  const journal = await Effect.runPromise(idb(factory).pipe(Effect.flatMap((s) => s.open("m1"))));
  expect(ids(journal.operations)).toEqual(["b", "a"]);
  expect(journal.pending).toEqual(["a"]);
  expect(journal.cursor).toBe(1);
});

test("an open tab steps aside when a newer schema upgrades", async () => {
  const { factory, databases } = createFakeIndexedDb();
  const store = await Effect.runPromise(idb(factory));
  await Effect.runPromise(store.record(operation("a")));
  expect(await rawOpen(factory, indexedDbVersion + 1)).toBe(indexedDbVersion);
  expect(databases.get("namko-test")?.tables.get("operations")?.rows.size).toBe(1);
  const closed = await Effect.runPromiseExit(store.session);
  expect(closed._tag).toBe("Failure");
});

test("an older tab that ignores the upgrade reports blocked storage", async () => {
  const { factory } = createFakeIndexedDb();
  await rawOpen(factory, 0);
  const exit = await Effect.runPromiseExit(idb(factory));
  expect(exit._tag).toBe("Failure");
});

test("a newer stored version or a missing factory fails to open", async () => {
  const { factory } = createFakeIndexedDb();
  await rawOpen(factory, indexedDbVersion + 1);
  expect((await Effect.runPromiseExit(idb(factory)))._tag).toBe("Failure");
  const missing = await Effect.runPromiseExit(openIndexedDbStore({ name: "namko-test" }));
  expect(missing._tag).toBe("Failure");
});

const driverError = (name: string) =>
  Object.assign(new Error("secret-photo-and-operation"), { name });
test("strict writes use narrow scopes even with forced scheduler yields", async () => {
  const fake = createFakeIndexedDb();
  const store = await Effect.runPromise(idb(fake.factory));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* store.remember("m1");
      yield* store.record(operation("a"));
      yield* store.queuePhoto({
        membership: "m1",
        id: "x",
        type: "image/png",
        bytes: new Uint8Array(),
      });
      yield* store.open("m1");
      yield* store.forget("m1");
    }).pipe(Effect.provideService(References.MaxOpsBeforeYield, 1)),
  );
  expect(fake.history).toEqual([
    { names: ["meta"], durability: "strict" },
    { names: ["operations", "meta"], durability: "strict" },
    { names: ["photos"], durability: "strict" },
    { names: ["operations", "meta"], durability: undefined },
    { names: ["operations", "meta", "photos"], durability: "strict" },
  ]);
});

test("quota aborts redact driver payloads and keep the previous journal", async () => {
  const fake = createFakeIndexedDb();
  const store = await Effect.runPromise(idb(fake.factory));
  fake.failCommit(driverError("QuotaExceededError"));
  const error = await store.record(operation("private")).pipe(Effect.flip, Effect.runPromise);
  expect(error.reason).toBe("quota");
  expect(String(error.cause)).not.toContain("secret-photo-and-operation");
  fake.failCommit(null);
  expect(await Effect.runPromise(store.pendingCount("m1"))).toBe(0);
});

test("eviction reopens once for concurrent readers and bounds Safari retries", async () => {
  const fake = createFakeIndexedDb();
  const store = await Effect.runPromise(idb(fake.factory));
  await Effect.runPromise(store.record(operation("a")));
  fake.evict();
  await Effect.runPromise(
    Effect.all([store.session, store.open("m1")], { concurrency: "unbounded" }),
  );
  expect(fake.opens).toBe(2);
  fake.errors.push(driverError("UnknownError"), driverError("InvalidStateError"));
  expect(await Effect.runPromise(store.pendingCount("m1"))).toBe(1);
  expect(fake.opens).toBe(4);
  for (let i = 0; i < 4; i++) fake.errors.push(driverError("InvalidStateError"));
  expect((await store.session.pipe(Effect.flip, Effect.runPromise)).reason).toBe("unavailable");
  expect(fake.opens).toBe(7);
});

test("a version change closes synchronously and never retries the obsolete schema", async () => {
  const fake = createFakeIndexedDb();
  const store = await Effect.runPromise(idb(fake.factory));
  await rawOpen(fake.factory, indexedDbVersion + 1);
  expect((await store.record(operation("x")).pipe(Effect.flip, Effect.runPromise)).reason).toBe(
    "version-changed",
  );
  expect((await idb(fake.factory).pipe(Effect.flip, Effect.runPromise)).reason).toBe(
    "version-changed",
  );
  expect(fake.opens).toBe(3);
});

test("two IndexedDB connections serialize competing fences and count changes", async () => {
  const fake = createFakeIndexedDb();
  const first = await Effect.runPromise(idb(fake.factory));
  const second = await Effect.runPromise(idb(fake.factory));
  await Effect.runPromise(first.remember("m1"));
  const attempt = {
    membership: "m1",
    attemptId: "a",
    expectedSessionEpoch: 1,
    expectedPending: 0,
    now: 1,
    expiresAt: 10,
    lockHeld: false,
  };
  const results = await Effect.runPromise(
    Effect.all([first.beginSignOut(attempt), second.beginSignOut({ ...attempt, attemptId: "b" })], {
      concurrency: "unbounded",
    }),
  );
  expect(results).toMatchObject([{ kind: "started" }, { kind: "busy" }]);
  const rejected = await second
    .record(operation("peer"), { now: 2 })
    .pipe(Effect.flip, Effect.runPromise);
  expect(rejected.reason).toBe("signing-out");
  await Effect.runPromise(first.cancelSignOut("a"));
  await Effect.runPromise(second.record(operation("peer")));
  expect(await Effect.runPromise(first.beginSignOut(attempt))).toEqual({
    kind: "changed",
    membership: "m1",
    sessionEpoch: 1,
    pending: 1,
  });
});

test("interrupting a live transaction aborts its staged writes", () =>
  Effect.gen(function* () {
    const fake = createFakeIndexedDb();
    const store = yield* idb(fake.factory);
    const writer = yield* Effect.forkChild(store.record(operation("cancelled")), {
      startImmediately: true,
    });
    expect(fake.history).toHaveLength(1);
    yield* Fiber.interrupt(writer);
    const pending = yield* store.pendingCount("m1");
    expect(pending).toBe(0);
    yield* store.close;
  }).pipe(Effect.runPromise));
