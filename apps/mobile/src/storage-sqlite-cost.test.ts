import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { operation } from "../../../packages/core/test/client-store-contract";
import { createSqliteStore, type SqlDatabase } from "./storage-sqlite";

const run = Effect.runPromise;
type Value = string | number | null | Uint8Array;

function measuredDatabase() {
  const db = new Database(":memory:");
  const plans = new Map<string, string>();
  function explain(source: string, params: Value[]) {
    const query = db.prepare<{ detail: string }, Value[]>(`EXPLAIN QUERY PLAN ${source}`);
    const rows = query.all(...params);
    query.finalize();
    plans.set(
      source,
      Arr.join(
        Arr.map(rows, (row) => row.detail),
        "\n",
      ),
    );
  }
  const driver: SqlDatabase = {
    execAsync: (source) =>
      Promise.try(() => {
        db.run(source);
      }),
    runAsync: (source, ...params) =>
      Promise.try(() => {
        explain(source, params);
        return db.query(source).run(...params);
      }),
    getAllAsync: (source, ...params) =>
      Promise.try(() => {
        explain(source, params);
        return db.query(source).all(...params);
      }),
    closeAsync: () => Promise.try(() => db.close()),
  };
  const writes = () =>
    db.query<{ count: number }, []>("SELECT total_changes() AS count").get()?.count ?? 0;
  return { driver, plans, writes };
}

const unbounded = /\bSCAN (?!session(?:_state)?\b)/i;
const indexes: [string, string][] = [
  ["SELECT id, membership, type, bytes FROM photos WHERE membership", "photos_membership"],
  ["DELETE FROM photos WHERE membership", "photos_membership"],
  ["MAX(seq)", "operations_membership_seq"],
  ["ORDER BY pending, seq", "operations_order"],
  ["COUNT(*) AS count FROM operations", "COVERING INDEX operations_order"],
];

test("SQLite executes journal and photo queries with indexed membership lookups", async () => {
  const { driver, plans } = measuredDatabase();
  const store = await run(createSqliteStore(driver));
  const edit = operation("a");
  await run(store.remember("m1"));
  await run(store.session);
  await run(store.record(edit));
  await run(store.pendingCount("m1"));
  await run(store.acknowledge([edit]));
  await run(store.apply({ membership: "m1", operations: [edit], cursor: 1 }));
  await run(store.open("m1"));
  await run(
    store.queuePhoto({
      membership: "m1",
      id: "photo",
      type: "image/png",
      bytes: new Uint8Array([1]),
    }),
  );
  await run(store.photos("m1"));
  await run(store.removePhoto("photo"));
  const attempt = {
    membership: "m1",
    attemptId: "a",
    now: 0,
    expiresAt: 1,
    expectedSessionEpoch: 1,
    expectedPending: 0,
    lockHeld: false,
  };
  await run(store.beginSignOut(attempt));
  await run(store.finishSignOut({ ...attempt, sessionEpoch: 1 }));
  await run(store.cancelSignOut("a"));
  await run(store.clearStaleSignOut({ now: 1, force: false }));
  await run(store.release);
  await run(store.forget("m1"));
  for (const [source, plan] of plans) expect(plan, source).not.toMatch(unbounded);
  for (const [fragment, index] of indexes) {
    const found = Arr.findFirst(plans, ([source]) => Str.includes(source, fragment));
    expect(Option.getOrThrow(found)[1], fragment).toContain(index);
  }
  await run(store.close);
});

test("one edit writes only the affected rows in a populated journal", async () => {
  const { driver, writes } = measuredDatabase();
  const store = await run(createSqliteStore(driver));
  const operations = Array.from({ length: 256 }, (_, i) => operation(String(i)));
  await run(store.apply({ membership: "m1", operations, cursor: 256 }));
  const edit = operation("edit");
  const before = writes();
  await run(store.record(edit));
  expect(writes() - before).toBe(1);
  const recorded = writes();
  await run(store.acknowledge([edit]));
  expect(writes() - recorded).toBe(1);
  const acknowledged = writes();
  await run(store.apply({ membership: "m1", operations: [edit], cursor: 257 }));
  expect(writes() - acknowledged).toBeLessThanOrEqual(3);
  expect((await run(store.open("m1"))).cursor).toBe(257);
  await run(store.close);
});
