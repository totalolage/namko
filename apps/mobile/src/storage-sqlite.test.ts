import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Operation } from "../../../packages/core/src/operations";
import {
  ids,
  operation,
  storeContract,
  theirs,
} from "../../../packages/core/test/client-store-contract";
import { createSqliteStore, migrations, type SqlDatabase } from "./storage-sqlite";

type Value = string | number | null | Uint8Array;

/** bun:sqlite behind expo-sqlite's async surface. Writes past `failAfter` fail like a killed process. */
function bunDatabase(db: Database) {
  const control = { writes: 0, failAfter: Number.POSITIVE_INFINITY };
  const wrapper: SqlDatabase = {
    execAsync: (source) =>
      Promise.try(() => {
        db.run(source);
      }),
    runAsync: (source, ...params: Value[]) =>
      Promise.try(() => {
        control.writes++;
        if (control.writes > control.failAfter) throw new Error("Process killed");
        return db.query(source).run(...params);
      }),
    getAllAsync: (source, ...params: Value[]) => Promise.try(() => db.query(source).all(...params)),
    closeAsync: () => Promise.try(() => db.close()),
  };
  return { wrapper, control, db };
}

/** A restart reopens the bytes the previous process left on disk. */
const restart = (db: Database) => Database.deserialize(db.serialize());

storeContract({
  name: "SQLite",
  fresh: Effect.gen(function* () {
    let disk = new Database(":memory:");
    const store = yield* createSqliteStore(bunDatabase(disk).wrapper);
    const reopen = Effect.suspend(() => {
      disk = restart(disk);
      return createSqliteStore(bunDatabase(disk).wrapper);
    });
    return {
      store: { ...store, close: Effect.void },
      reopen,
    };
  }),
});

test("migrations run once and record the schema version", async () => {
  const disk = new Database(":memory:");
  await Effect.runPromise(createSqliteStore(bunDatabase(disk).wrapper));
  await Effect.runPromise(createSqliteStore(bunDatabase(disk).wrapper));
  expect(disk.query("PRAGMA user_version").get()).toEqual({ user_version: migrations.length });
});

test("a killed page leaves the previous cursor and pending IDs", async () => {
  const disk = new Database(":memory:");
  const first = bunDatabase(disk);
  const store = await Effect.runPromise(createSqliteStore(first.wrapper));
  await Effect.runPromise(store.record(operation("a")));
  await Effect.runPromise(store.apply({ membership: "m1", operations: [theirs("b")], cursor: 1 }));
  first.control.failAfter = first.control.writes + 2;
  const page = { membership: "m1", operations: [theirs("c"), theirs("d")], cursor: 3 };
  const exit = await Effect.runPromiseExit(store.apply(page));
  expect(exit._tag).toBe("Failure");
  const reopened = await Effect.runPromise(createSqliteStore(bunDatabase(restart(disk)).wrapper));
  const journal = await Effect.runPromise(reopened.open("m1"));
  expect(ids(journal.operations)).toEqual(["b", "a"]);
  expect(journal.pending).toEqual(["a"]);
  expect(journal.cursor).toBe(1);
});

test("a failed driver surfaces a storage error", async () => {
  const disk = new Database(":memory:");
  const { wrapper } = bunDatabase(disk);
  const store = await Effect.runPromise(createSqliteStore(wrapper));
  disk.close();
  expect((await Effect.runPromiseExit(store.session))._tag).toBe("Failure");
  expect((await Effect.runPromiseExit(store.open("m1")))._tag).toBe("Failure");
});

test("reopening SQLite decodes legacy unmeasured buy operations already stored on disk", async () => {
  const disk = new Database(":memory:");
  const { wrapper } = bunDatabase(disk);
  await Effect.runPromise(createSqliteStore(wrapper));
  const legacyBuy: Operation = {
    v: 1,
    id: "legacy-203",
    membership: "m1",
    trip: 0,
    at: 1_700_000_000_203,
    kind: "buy",
    item: "bread",
    unit: "",
    amount: null,
    purchase: "p-203",
  };
  const body = await Effect.runPromise(
    Schema.encodeEffect(Schema.fromJsonString(Operation))(legacyBuy),
  );
  disk
    .query("INSERT INTO operations (membership, id, seq, pending, body) VALUES (?, ?, ?, ?, ?)")
    .run("m1", legacyBuy.id, 1, 0, body);
  const reopened = await Effect.runPromise(createSqliteStore(bunDatabase(restart(disk)).wrapper));
  const journal = await Effect.runPromise(reopened.open("m1"));
  expect(journal.operations).toEqual([legacyBuy]);
});
