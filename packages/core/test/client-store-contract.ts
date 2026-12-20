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
