import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { ClientStore, StoreError } from "../src/client-store";
import type { Operation } from "../src/operations";

export const operation = (id: string): Operation => ({
  v: 1,
  id,
  membership: "m1",
  trip: 0,
  at: 1,
  kind: "add",
  item: id,
  name: id,
  unit: "l",
  amount: 1,
});

/** An operation another member pushed. */
export const theirs = (id: string): Operation => ({ ...operation(id), membership: "m2" });

export const ids = (operations: readonly Operation[]) => Arr.map(operations, (o) => o.id);

export interface Contract {
  readonly name: string;
  readonly fresh: Effect.Effect<Fresh, StoreError>;
}

interface Fresh {
  readonly store: ClientStore;
  /** Simulates an app restart on the same durable data. */
  readonly reopen: Effect.Effect<ClientStore, StoreError>;
}

const run = (effect: Effect.Effect<void, StoreError>) => Effect.runPromise(effect);

/** Durability rules every ClientStore adapter must meet. */
export function storeContract(contract: Contract) {
  const { name, fresh } = contract;
  const attempt = {
    membership: "m1",
    expectedSessionEpoch: 1,
    expectedPending: 1,
    attemptId: "a",
    now: 10,
    expiresAt: 20,
    lockHeld: false,
  };
  test(`${name}: stale sign-out cannot fence or release another session`, () =>
    run(
      Effect.gen(function* () {
        const { store } = yield* fresh;
        yield* store.remember("m1");
        yield* store.record(operation("mine"));
        yield* store.release;
        const absent = yield* store.beginSignOut(attempt);
        expect(absent).toEqual({ kind: "stale" });
        yield* store.remember("m2");
        const stale = yield* store.beginSignOut({ ...attempt, lockHeld: true });
        expect(stale).toEqual({ kind: "stale" });
        yield* store.record(operation("unfenced"), { now: 11 });
        const remembered = yield* store.session;
        expect(remembered).toEqual(Option.some("m2"));
        yield* store.close;
      }),
    ));
  test(`${name}: old consent cannot fence a new session with the same membership and count`, () =>
    run(
      Effect.gen(function* () {
        const { store } = yield* fresh;
        yield* store.remember("m1");
        yield* store.record(operation("first"));
        const expectedSessionEpoch = yield* store.sessionEpoch;
        const expectedPending = yield* store.pendingCount("m1");
        expect(expectedPending).toBe(1);
        yield* store.release;
        yield* store.remember("m1");
        yield* store.acknowledge([operation("first")]);
        yield* store.record(operation("replacement"));
        const replacementCount = yield* store.pendingCount("m1");
        expect(replacementCount).toBe(expectedPending);
        const renewedEpoch = yield* store.sessionEpoch;
        expect(renewedEpoch).toBe(expectedSessionEpoch + 1);
        const stale = yield* store.beginSignOut({
          ...attempt,
          expectedPending,
          expectedSessionEpoch,
        });
        expect(stale).toEqual({ kind: "stale" });
        yield* store.record(operation("unfenced"), { now: 11 });
        const remembered = yield* store.session;
        expect(remembered).toEqual(Option.some("m1"));
        yield* store.close;
      }),
    ));
  test(`${name}: sign-out checks durable count and blocks writes but permits acknowledgements`, () =>
    run(
      Effect.gen(function* () {
        const { store, reopen } = yield* fresh;
        yield* store.remember("m1");
        const changed = yield* store.beginSignOut(attempt);
        expect(changed).toEqual({ kind: "changed", pending: 0, membership: "m1", sessionEpoch: 1 });
        yield* store.record(operation("mine"));
        const before = yield* store.pendingCount("m1");
        expect(before).toBe(1);
        const started = yield* store.beginSignOut(attempt);
        expect(started.kind).toBe("started");
        if (started.kind !== "started") return;
        yield* store.cancelSignOut("wrong");
        yield* store.clearStaleSignOut({ now: 19, force: false });
        const competing = yield* store.beginSignOut({ ...attempt, attemptId: "b" });
        expect(competing).toEqual({ kind: "busy" });
        const live = yield* Effect.result(store.record(operation("blocked"), { now: 19 }));
        expect(live).toMatchObject({ _tag: "Failure", failure: { reason: "signing-out" } });
        const locked = yield* Effect.result(
          store.record(operation("blocked"), { now: 21, locksAvailable: true }),
        );
        expect(locked).toMatchObject({ _tag: "Failure", failure: { reason: "signing-out" } });
        yield* store.acknowledge([operation("mine")]);
        const after = yield* store.pendingCount("m1");
        expect(after).toBe(0);
        const finished = yield* store.finishSignOut({ ...started, now: 21, lockHeld: true });
        expect(finished).toBe("released");
        yield* store.close;
        const again = yield* reopen;
        const restarted = yield* again.session;
        expect(restarted).toEqual(Option.none());
        expect(ids((yield* again.open("m1")).operations)).toEqual(["mine"]);
        yield* again.close;
      }),
    ));
  test(`${name}: cancellation, stale takeover and expiry preserve subsequent sign-ins`, () =>
    run(
      Effect.gen(function* () {
        const { store } = yield* fresh;
        yield* store.remember("m1");
        yield* store.record(operation("first"));
        yield* store.beginSignOut(attempt);
        yield* store.cancelSignOut("a");
        expect((yield* store.beginSignOut(attempt)).kind).toBe("started");
        yield* store.clearStaleSignOut({ now: 11, force: true });
        expect((yield* store.beginSignOut(attempt)).kind).toBe("started");
        yield* store.clearStaleSignOut({ now: 20, force: false });
        const started = yield* store.beginSignOut(attempt);
        expect(started.kind).toBe("started");
        if (started.kind !== "started") return;
        yield* store.record(operation("late"), { now: 20 });
        const finish = { ...started, now: 21, lockHeld: false };
        const retired = yield* store.finishSignOut({ ...finish, now: 11 });
        expect(retired).toBe("expired");
        const released = yield* store.session;
        expect(released).toEqual(Option.none());
        const count = yield* store.pendingCount("m1");
        expect(count).toBe(2);
        yield* store.remember("m1");
        const delayed = yield* store.finishSignOut(finish);
        expect(delayed).toBe("expired");
        const newer = yield* store.session;
        expect(newer).toEqual(Option.some("m1"));
        yield* store.close;
      }),
    ));
  test(`${name}: pending operations and cursor survive a restart`, () =>
    run(
      Effect.gen(function* () {
        const { store, reopen } = yield* fresh;
        const v1 = yield* store.session;
        expect(v1).toEqual(Option.none());
        yield* store.open("m1");
        const v2 = yield* store.session;
        expect(v2).toEqual(Option.none());
        yield* store.remember("m1");
        yield* store.record(operation("a"));
        const packed: Operation = {
          v: 1,
          id: "b",
          membership: "m1",
          trip: 0,
          at: 2,
          kind: "buy",
          item: "milk",
          purchase: "two-bottles",
          amount: 2,
          unit: "balení",
          pack: { amount: 750, unit: "ml" },
        };
        yield* store.record(packed);
        yield* store.record(operation("a"));
        yield* store.apply({ membership: "m1", operations: [theirs("x")], cursor: 4 });
        yield* store.acknowledge([operation("a")]);
        yield* store.close;
        const again = yield* reopen;
        const v3 = yield* again.session;
        expect(v3).toEqual(Option.some("m1"));
        const journal = yield* again.open("m1");
        expect(ids(journal.operations)).toEqual(["a", "x", "b"]);
        expect(journal.operations[2]).toEqual(packed);
        expect(journal.pending).toEqual(["b"]);
        expect(journal.cursor).toBe(4);
        yield* again.close;
      }),
    ));

  test(`${name}: a repeated page confirms known operations without duplicating them`, () =>
    run(
      Effect.gen(function* () {
        const { store } = yield* fresh;
        yield* store.open("m1");
        yield* store.record(operation("a"));
        yield* store.record(operation("c"));
        const page = { membership: "m1", operations: [theirs("b"), operation("a")], cursor: 2 };
        yield* store.apply(page);
        yield* store.apply(page);
        const journal = yield* store.open("m1");
        expect(ids(journal.operations)).toEqual(["b", "a", "c"]);
        expect(journal.pending).toEqual(["c"]);
        yield* store.close;
      }),
    ));

  test(`${name}: confirmed operations follow server order across a restart`, () =>
    run(
      Effect.gen(function* () {
        const { store, reopen } = yield* fresh;
        yield* store.open("m1");
        yield* store.record(operation("mine"));
        yield* store.acknowledge([operation("mine")]);
        yield* store.apply({
          membership: "m1",
          operations: [theirs("theirs"), operation("mine")],
          cursor: 2,
        });
        yield* store.close;
        const journal = yield* (yield* reopen).open("m1");
        expect(ids(journal.operations)).toEqual(["theirs", "mine"]);
        expect(journal.pending).toEqual([]);
      }),
    ));

  test(`${name}: memberships are isolated and forgetting clears one`, () =>
    run(
      Effect.gen(function* () {
        const { store } = yield* fresh;
        yield* store.remember("m1");
        yield* store.record(operation("a"));
        const bytes = new Uint8Array([1, 2]);
        yield* store.queuePhoto({ id: "p1", membership: "m1", type: "image/jpeg", bytes });
        yield* store.remember("m2");
        yield* store.record(theirs("b"));
        const other = new Uint8Array([3]);
        yield* store.queuePhoto({ id: "p2", membership: "m2", type: "image/png", bytes: other });
        yield* store.forget("m1");
        const v4 = yield* store.session;
        expect(v4).toEqual(Option.some("m2"));
        const v5 = yield* store.photos("m1");
        expect(v5).toEqual([]);
        const v6 = yield* store.photos("m2");
        expect(v6).toEqual([{ id: "p2", membership: "m2", type: "image/png", bytes: other }]);
        yield* store.removePhoto("p2");
        const v7 = yield* store.photos("m2");
        expect(v7).toEqual([]);
        yield* store.release;
        const v8 = yield* store.session;
        expect(v8).toEqual(Option.none());
        const reopened = yield* store.open("m2");
        expect(ids(reopened.operations)).toEqual(["b"]);
        yield* store.remember("m2");
        yield* store.forget("m2");
        const v9 = yield* store.session;
        expect(v9).toEqual(Option.none());
        const v10 = yield* store.open("m1");
        expect(v10).toEqual({ operations: [], pending: [], cursor: 0 });
        yield* store.close;
      }),
    ));
}
