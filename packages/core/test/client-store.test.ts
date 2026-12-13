import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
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
