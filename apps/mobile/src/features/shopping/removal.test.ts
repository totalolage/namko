import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { createClient } from "../../../../../packages/core/src/client";
import { createMemoryStore } from "../../../../../packages/core/src/client-store";
import { createFakeServer } from "../../../../../packages/core/test/client-fake-server";
import { type ClientState, projectAt } from "../core";
import { household } from "../operations-fixture";
import { removeIntent } from "./draft";
import { canRestore, restoreIntent, showRemoval, withoutRemoval } from "./removal";

function removed(amount: number | null) {
  const home = household();
  home.send("f", {
    kind: "add",
    name: "Milk",
    item: "milk",
    amount,
    unit: "l",
    itemPhoto: "photo",
  });
  if (amount !== null)
    home.send("f", { kind: "buy", item: "milk", amount: 1, unit: "l", purchase: "one" });
  const [row] = home.list().rows;
  if (row === undefined) throw new Error("Missing need");
  const entry = { row, purchases: home.list().purchases, membership: "f" };
  home.send("f", removeIntent(row));
  return { home, entry };
}

test.each([null, 3])("undo restores the last row, photo and partial purchase for %p", (amount) => {
  const { home, entry } = removed(amount);
  expect(home.list().rows).toEqual([]);
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(true);
  home.send("f", restoreIntent(entry)(home.list()));
  expect(home.list().rows).toEqual([entry.row]);
  expect(home.list().itemPhotos.get("milk")).toBe("photo");
});

test("undo expires across a membership change or a replacement in equivalent units", () => {
  const { home, entry } = removed(3);
  const list = home.list();
  expect(canRestore({ membership: "g", list })(entry)).toBe(false);
  home.send("g", { kind: "add", name: "Milk", item: "milk", amount: 250, unit: "ml" });
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(false);
});

test("rapid removals expire independently and an old timer cannot dismiss a new removal", () => {
  const { entry } = removed(null);
  const other = { ...entry, row: { ...entry.row, item: "bread" } };
  const again = { ...entry };
  const both = showRemoval(other)([entry]);
  expect(withoutRemoval(entry)(both)).toEqual([other]);
  expect(withoutRemoval(entry)(showRemoval(again)(both))).toEqual([other, again]);
});

test("undo respects package links only for the item they describe", () => {
  const { home, entry } = removed(3);
  const link = { kind: "link", from: "karton", fromAmount: 1, to: "ml", toAmount: 1000 } as const;
  home.send("g", { kind: "add", name: "Milk", item: "milk", amount: 1, unit: "karton" });
  home.send("g", { ...link, forItem: "juice" });
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(true);
  home.send("g", { ...link, forItem: "milk" });
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(false);
});

test("undo survives the rollover that removing the last item causes", () => {
  const home = household();
  const milk = { name: "Milk", item: "milk", unit: "l" } as const;
  home.send("f", { kind: "add", ...milk, amount: 3 });
  home.send("f", { kind: "buy", item: "milk", amount: 1, unit: "l", purchase: "one" });
  home.advance(25);
  const { rows, purchases, trip } = home.list();
  const [row] = rows;
  if (row === undefined) throw new Error("Missing need");
  const entry = { row, purchases, membership: "f" };
  home.send("f", removeIntent(row));
  expect(home.list().trip).toBe(trip + 1);
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(true);
  home.send("f", restoreIntent(entry)(home.list()));
  expect(home.list().rows).toMatchObject([{ item: "milk", amount: 2, due: 2 }]);
});

test("undo counts what others bought after the removal, in any unit", () => {
  const buy = (home: ReturnType<typeof household>, amount: number) =>
    home.send("g", { kind: "buy", item: "milk", amount, unit: "ml", purchase: "two" });
  const partly = removed(3);
  buy(partly.home, 500);
  partly.home.send("f", restoreIntent(partly.entry)(partly.home.list()));
  expect(partly.home.list().rows).toMatchObject([{ amount: 3, due: 1.5 }]);

  const wholly = removed(3);
  buy(wholly.home, 2000);
  expect(canRestore({ membership: "f", list: wholly.home.list() })(wholly.entry)).toBe(false);
});

test("undo restores what is owed when the session ends between the removal and the tap", () => {
  const { home, entry } = removed(3);
  home.advance(19.99);
  const shown = home.list();
  home.advance(0.02);
  expect(home.list().trip).toBe(shown.trip + 1);
  home.send("f", restoreIntent(entry)(home.list()));
  expect(home.list().rows).toMatchObject([{ amount: 2, due: 2 }]);
});

test("undo restores what is owed when the session ends while the edit is being recorded", async () => {
  const minute = 60_000;
  const server = createFakeServer();
  let count = 0;
  let delay = 0;
  let operations: ClientState["operations"] = [];
  const client = createClient({
    origin: "https://namko.test/",
    platform: "pwa",
    store: Effect.succeed(createMemoryStore()),
    events: () => Option.none(),
    pollMs: 1e9,
    retryMs: 1e9,
    // The client asks for an ID between the tap and stamping the operation.
    id: Effect.suspend(() => Effect.as(TestClock.adjust(delay), `op-${++count}`)),
  });
  client.subscribe((state) => {
    operations = state.operations;
  });
  const due = await Effect.gen(function* () {
    yield* client.start;
    const milk = { item: "milk", unit: "l" } as const;
    yield* client.send({ kind: "add", name: "Milk", ...milk, amount: 3 });
    yield* client.send({ kind: "buy", ...milk, amount: 1, purchase: "one" });
    yield* TestClock.adjust(20 * minute - 1000);
    const { rows, purchases } = projectAt(20 * minute - 1000)(operations);
    const [row] = rows;
    if (row === undefined) return yield* Effect.die("Missing need");
    yield* client.send(removeIntent(row));
    yield* TestClock.adjust(999);
    delay = 1;
    yield* client.send({ decide: restoreIntent({ row, purchases, membership: "m1" }) });
    const after = projectAt(20 * minute)(operations);
    yield* client.stop;
    return { trip: after.trip, due: after.rows[0]?.due };
  }).pipe(
    Effect.provideService(HttpClient.HttpClient, server.client),
    Effect.provide(TestClock.layer()),
    Effect.runPromise,
  );
  expect(due).toEqual({ trip: 1, due: 2 });
});
