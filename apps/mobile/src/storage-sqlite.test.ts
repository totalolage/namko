import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { StoreError } from "../../../packages/core/src/client-store";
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
  expect((await failure(store.session)).reason).toBe("unavailable");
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

const run = Effect.runPromise;
const failure = <A>(effect: Effect.Effect<A, StoreError>) => effect.pipe(Effect.flip, run);
const attempt = {
  membership: "m1",
  expectedSessionEpoch: 1,
  expectedPending: 0,
  attemptId: "owner",
  now: 10,
  expiresAt: 20,
  lockHeld: false,
};
const finish = { attemptId: "owner", sessionEpoch: 1, now: 15, lockHeld: false };

test("SQLite page limit rolls back a record and a partial page including fence retirement", async () => {
  const disk = new Database(":memory:");
  const store = await run(createSqliteStore(bunDatabase(disk).wrapper));
  await run(store.remember("m1"));
  await run(store.record(operation("pending")));
  await run(store.apply({ membership: "m1", operations: [theirs("before")], cursor: 1 }));
  const before = await run(store.open("m1"));
  await run(store.beginSignOut({ ...attempt, expectedPending: 1 }));
  disk.run("PRAGMA max_page_count = 1");
  const huge: Operation = {
    v: 1,
    id: "huge",
    membership: "m1",
    trip: 0,
    at: 1,
    kind: "add",
    name: "big",
    item: "big",
    unit: Str.repeat("x", 131072),
    amount: 1,
  };
  expect((await failure(store.record(huge, { now: 20 }))).reason).toBe("quota");
  expect((await failure(store.record(operation("blocked"), { locksAvailable: true }))).reason).toBe(
    "signing-out",
  );
  expect(await run(store.open("m1"))).toEqual(before);
  const page = { membership: "m1", operations: [operation("pending"), huge], cursor: 3 };
  expect((await failure(store.apply(page))).reason).toBe("quota");
  expect(await run(store.open("m1"))).toEqual(before);
});

test("interruption drains the native write before rollback and releases the permit", async () => {
  const { wrapper } = bunDatabase(new Database(":memory:"));
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const events: string[] = [];
  const store = await run(
    createSqliteStore({
      ...wrapper,
      execAsync: (source) => {
        if (source === "ROLLBACK") events.push("rollback");
        return wrapper.execAsync(source);
      },
      runAsync: async (source, ...params) => {
        entered.resolve();
        await resume.promise;
        await wrapper.runAsync(source, ...params);
        events.push("write");
      },
    }),
  );
  const controller = new AbortController();
  const exit = Effect.runPromiseExit(store.record(operation("lost")), {
    signal: controller.signal,
  });
  await entered.promise;
  controller.abort();
  const next = run(store.record(operation("kept")));
  await Bun.sleep(0);
  expect(events).toEqual([]);
  resume.resolve();
  expect((await exit)._tag).toBe("Failure");
  await next;
  expect(events).toEqual(["write", "rollback", "write"]);
  expect((await run(store.open("m1"))).pending).toEqual(["kept"]);
});

test("interruption after setting version rolls back migration two before reopening", async () => {
  const { wrapper, db } = bunDatabase(new Database(":memory:"));
  db.run(migrations[0] ?? "");
  db.run("PRAGMA user_version = 1");
  db.run("INSERT INTO session VALUES (0, 'old')");
  const controller = new AbortController();
  const opening = createSqliteStore({
    ...wrapper,
    execAsync: async (source) => {
      await wrapper.execAsync(source);
      if (source === "PRAGMA user_version = 2") controller.abort();
    },
  });
  expect((await Effect.runPromiseExit(opening, { signal: controller.signal }))._tag).toBe(
    "Failure",
  );
  expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 1 });
  const reopened = await run(createSqliteStore(bunDatabase(restart(db)).wrapper));
  expect(await run(reopened.session)).toEqual(Option.some("old"));
  expect(await run(reopened.pendingCount("old"))).toBe(0);
});

test("future versions fail before any configuration or mutation", async () => {
  const { wrapper, db } = bunDatabase(new Database(":memory:"));
  db.run(
    "CREATE TABLE future (id TEXT); INSERT INTO future VALUES ('existing'); PRAGMA user_version = 99",
  );
  const before = db.serialize();
  const error = await failure(
    createSqliteStore({
      ...wrapper,
      execAsync: () => Promise.reject(new Error("unexpected exec")),
    }),
  );
  expect(error.reason).toBe("version-changed");
  expect(db.serialize()).toEqual(before);
});

test("driver messages with bound operation data are redacted", async () => {
  const { wrapper } = bunDatabase(new Database(":memory:"));
  const store = await run(
    createSqliteStore({
      ...wrapper,
      runAsync: (source, ...params) => Promise.reject(new Error(source + String(params))),
    }),
  );
  const error = await failure(store.record(operation("private")));
  expect(error.reason).toBe("aborted");
  expect(`${String(error)} ${error.message} ${String(error.cause)}`).not.toContain("private");
});

test("sign-out rechecks pending, fences competing writes across restart and accepts acknowledgements", async () => {
  const { wrapper, db } = bunDatabase(new Database(":memory:"));
  const store = await run(createSqliteStore(wrapper));
  await run(store.remember("m1"));
  await run(store.remember("m1"));
  await run(store.record(operation("pending")));
  expect(await run(store.beginSignOut(attempt))).toEqual({
    kind: "changed",
    pending: 1,
    membership: "m1",
    sessionEpoch: 1,
  });
  expect(await run(store.beginSignOut({ ...attempt, expectedPending: 1 }))).toEqual({
    kind: "started",
    attemptId: "owner",
    sessionEpoch: 1,
  });
  const peer = await run(createSqliteStore(bunDatabase(restart(db)).wrapper));
  await run(peer.cancelSignOut("stranger"));
  await run(peer.clearStaleSignOut({ now: 19, force: false }));
  expect(await run(peer.beginSignOut({ ...attempt, attemptId: "peer" }))).toEqual({ kind: "busy" });
  expect((await failure(peer.record(operation("blocked"), { now: 19 }))).reason).toBe(
    "signing-out",
  );
  await run(peer.record(theirs("other")));
  await run(peer.acknowledge([operation("pending")]));
  expect(await run(peer.finishSignOut(finish))).toBe("released");
  expect(await run(peer.session)).toEqual(Option.none());
  expect(await run(peer.pendingCount("m1"))).toBe(0);
});

test("a retired attempt still isolates its session and retains post-expiry edits", async () => {
  const store = await run(createSqliteStore(bunDatabase(new Database(":memory:")).wrapper));
  await run(store.remember("m1"));
  await run(store.beginSignOut(attempt));
  await run(store.record(operation("late"), { now: 20 }));
  expect(await run(store.finishSignOut({ ...finish, lockHeld: true }))).toBe("expired");
  expect(await run(store.session)).toEqual(Option.none());
  expect((await run(store.open("m1"))).pending).toEqual(["late"]);
});

test("expired revocation cannot release a newer session or clear another attempt", async () => {
  const store = await run(createSqliteStore(bunDatabase(new Database(":memory:")).wrapper));
  await run(store.remember("m1"));
  await run(store.beginSignOut(attempt));
  await run(store.release);
  await run(store.remember("m1"));
  const renewed = { ...attempt, expectedSessionEpoch: 2 };
  expect(await run(store.beginSignOut({ ...renewed, attemptId: "new" }))).toEqual({
    kind: "started",
    attemptId: "new",
    sessionEpoch: 2,
  });
  expect(await run(store.finishSignOut(finish))).toBe("expired");
  expect(await run(store.session)).toEqual(Option.some("m1"));
  expect(await run(store.beginSignOut(renewed))).toEqual({ kind: "busy" });
  await run(store.cancelSignOut("new"));
  await run(store.record(operation("allowed"), { now: 15 }));
});

test("lease expiry isolates offline access while lock takeover allows recovery", async () => {
  const store = await run(createSqliteStore(bunDatabase(new Database(":memory:")).wrapper));
  await run(store.remember("m1"));
  await run(store.beginSignOut(attempt));
  expect(await run(store.finishSignOut({ ...finish, now: 20 }))).toBe("expired");
  expect(await run(store.session)).toEqual(Option.none());
  await run(store.remember("m1"));
  const renewed = { ...attempt, expectedSessionEpoch: 2 };
  await run(store.beginSignOut(renewed));
  await run(store.clearStaleSignOut({ now: 15, force: true }));
  expect(await run(store.beginSignOut(renewed))).toEqual({
    kind: "started",
    attemptId: "owner",
    sessionEpoch: 2,
  });
  await run(store.forget("m2"));
  expect(await run(store.beginSignOut(renewed))).toEqual({ kind: "busy" });
  await run(store.forget("m1"));
  await run(store.record(operation("new"), { now: 15 }));
});
