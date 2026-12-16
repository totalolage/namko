import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { project, projectAt } from "../src/list";
import type { Intent, Operation } from "../src/operations";

function event(at: number, intent: Intent, trip = 0, membership = "m"): Operation {
  return { v: 1, id: String(at), membership, trip, at, ...intent };
}
const milk = { item: "milk", name: "Mléko", unit: "l", amount: 3 };
const add = event(1, { kind: "add", ...milk });
function tick(at: number, amount: number, item = "milk", trip = 0, membership = "m") {
  return event(
    at,
    { kind: "buy", item, unit: "l", amount, purchase: String(at) },
    trip,
    membership,
  );
}
const join = event(2, { kind: "join" });
const close = event(5, { kind: "finish", everyone: false });
const next = event(6, { kind: "add", ...milk, amount: 2 }, 1);
test("late purchase reduces only carryover in either delivery order", () => {
  const late = tick(4, 1, "milk", 0, "b");
  const done = { ...close, seen: [join.id] };
  for (const events of [
    [add, join, late, done, next],
    [next, done, join, add, late],
  ]) {
    const state = project(events);
    expect(state.trip).toBe(1);
    expect(state.rows[0]?.due).toBe(4);
    expect(
      project([...events, { ...event(7, { kind: "set", ...milk, amount: 8 }, 1), seen: [] }])
        .conflicts,
    ).toHaveLength(1);
  }
});
test("editors cannot finish and every participant must finish unless overridden", () => {
  expect(project([add, close]).trip).toBe(0);
  const other = event(3, { kind: "join" }, 0, "b");
  expect(project([join, other, close]).trip).toBe(0);
  expect(project([join, other, close, event(7, { kind: "finish", everyone: true })]).trip).toBe(1);
});
test("retries deduplicate and independent purchases remain until first resolution", () => {
  const ops = [add, tick(2, 1), tick(2, 1), tick(3, 1, "milk", 0, "b")];
  const state = project(ops);
  expect(state.purchases).toHaveLength(2);
  const conflict = state.conflicts[0]?.id ?? "";
  const one = event(5, { kind: "resolve", conflict, choice: "Jeden nákup" });
  const both = event(4, { kind: "resolve", conflict, choice: "Oba nákupy" });
  expect(project([...ops, one, both]).purchases).toHaveLength(1);
  expect(project([...ops, both, one]).purchases).toHaveLength(2);
});
test("package decay handles all approved examples, undo and older shortcuts", () => {
  for (const [history, expected] of [
    [
      [12, 2],
      [2, 12],
    ],
    [[12, 12, 12, 12, 2], [12]],
    [
      [12, 12, 12, 12, 2, 2],
      [12, 2],
    ],
    [[2, 12, 12, 12, 12, 12], [12]],
  ] as const) {
    const ops = Arr.map(history, (amount, i) => tick(i + 2, amount));
    const row = project([add, ...ops]).rows[0];
    expect(Arr.map(row?.usual ?? [], (b) => b.amount)).toEqual([...expected]);
    expect(row?.sizes).toHaveLength(2);
  }
  expect(
    project([add, tick(2, 12), event(3, { kind: "undo", purchase: "2" })]).rows[0]?.usual,
  ).toEqual([]);
});
test("plan changes preserve direct needs and purchased quantities", () => {
  const recipe = event(2, {
    kind: "recipe",
    recipe: "r",
    base: "",
    name: "Каша",
    ingredients: [{ ...milk, amount: 2 }],
  });
  const plan = event(3, { kind: "plan", recipe: "r", batch: "a", multiplier: 1 });
  const ops = [event(1, { kind: "add", ...milk, amount: 1 }), recipe, plan];
  expect(project(ops).kitchen[0]?.proposed).toBe(3);
  ops.push(
    event(4, { kind: "check", ...milk, share: 2, expected: 2 }),
    tick(5, 1),
    event(6, { kind: "plan", recipe: "r", batch: "a", multiplier: 0.5 }),
  );
  expect(project(ops).kitchen[0]).toMatchObject({ proposed: 2, current: 3, changed: true });
  ops.push(event(7, { kind: "check", ...milk, amount: 2, share: 1, expected: 1 }));
  expect(project(ops).rows[0]?.due).toBe(1);
  ops.push(
    event(8, { kind: "plan", recipe: "r", batch: "b", multiplier: 1 }),
    event(9, { kind: "finish", everyone: true }),
  );
  expect(project(ops).cooking).toHaveLength(2);
  ops.push(event(10, { kind: "cook", batch: "a" }, 1));
  expect(project(ops).cooking[0]).toMatchObject({ batch: "b", missing: ["milk"] });
  expect(project([...ops, tick(11, 1, "milk", 1)]).cooking[0]?.missing).toEqual([]);
});
test("kitchen groups exact units only and lists unmeasured ingredients once", () => {
  const i = { item: "p", name: "Brambory" };
  const salt = { item: "s", name: "Sůl", unit: "", amount: null };
  const state = project([
    event(1, {
      kind: "recipe",
      recipe: "r",
      base: "",
      name: "Polévka",
      ingredients: [
        { ...i, unit: "g", amount: 500 },
        { ...i, unit: "kg", amount: 1 },
        { ...i, unit: "ks", amount: 3 },
        salt,
        salt,
      ],
    }),
    event(2, { kind: "plan", recipe: "r", batch: "a", multiplier: 1 }),
  ]);
  expect(Arr.map(state.kitchen, (n) => [n.unit, n.amount])).toEqual([
    ["kg", 1.5],
    ["ks", 3],
    ["", null],
  ]);
});
test("routes use each shopper's final ticks and ignore a one-off detour", () => {
  const events: Operation[] = [];
  for (let trip = 0; trip < 4; trip++) {
    const start = trip * 10;
    const first = trip === 3 ? "b" : "a";
    events.push(
      tick(start + 1, 1, first, trip),
      tick(start + 2, 1, first === "a" ? "b" : "a", trip),
      event(start + 3, { kind: "finish", everyone: true }, trip),
    );
  }
  const adds = Arr.map(["a", "b", "c"], (item, i) =>
    event(51 + i, { kind: "add", ...milk, item }, 4),
  );
  expect(Arr.map(project([...events, ...adds]).rows, (r) => r.item)).toEqual(["b", "a", "c"]);
  events.push(
    tick(55, 1, "b", 4),
    tick(56, 1, "a", 4),
    event(57, { kind: "finish", everyone: true }, 4),
  );
  expect(Arr.map(project([...events, ...adds]).rows, (r) => r.item)).toEqual(["a", "b", "c"]);
});
test("restock is optional, skipped only this trip or hidden indefinitely", () => {
  const history = [add, tick(2, 1), tick(3, 1)];
  expect(project(history).restock[0]?.name).toBe("Mléko");
  const skipped = event(4, { kind: "skip", item: "milk", forever: false });
  expect(project([...history, skipped]).restock).toEqual([]);
  expect(project([...history, skipped, close]).restock).toHaveLength(1);
  expect(
    project([...history, event(4, { kind: "skip", item: "milk", forever: true }), close]).restock,
  ).toHaveLength(0);
});
test("recipe edits merge independent fields, surface collisions and preserve merged items", () => {
  const original = event(1, {
    kind: "recipe",
    recipe: "r",
    base: "",
    name: "Mléko",
    ingredients: [milk],
  });
  const photo = event(2, { kind: "recipe", recipe: "r", base: "1", photo: "p" });
  const name = event(3, { kind: "recipe", recipe: "r", base: "1", name: "Каша" });
  const other = event(4, { kind: "recipe", recipe: "r", base: "1", name: "Kaše" });
  const ops = [original, photo, name, event(5, { kind: "merge", item: "milk", into: "new" })];
  expect(project(ops).conflicts).toEqual([]);
  expect(project(ops).recipes[0]).toMatchObject({
    name: "Каша",
    photo: "p",
    ingredients: [{ ...milk, item: "new" }],
  });
  expect(project([...ops, other]).conflicts).toHaveLength(1);
});
test("different next lists retain overlapping additions until reviewed", () => {
  const second = { ...next, id: "other", membership: "b", seen: [] };
  const ops = [join, close, { ...next, seen: [] }, second];
  const state = project(ops);
  expect(state.rows[0]?.due).toBe(4);
  expect(state.conflicts).toHaveLength(1);
  const conflict = state.conflicts[0]?.id ?? "";
  expect(
    project([...ops, event(7, { kind: "resolve", conflict, choice: "Pouze jednou" }, 1)]).rows[0]
      ?.due,
  ).toBe(2);
});
test("volume conversion matches an integer millilitre oracle without touching counts", () => {
  for (let requested = 1; requested <= 8; requested++) {
    for (let bought = 0; bought <= 10000; bought += 137) {
      const topUp = event(2, { kind: "add", ...milk, amount: 250, unit: "ml" });
      const buy = event(3, {
        kind: "buy",
        item: "milk",
        unit: "ml",
        amount: bought,
        purchase: "partial",
      });
      const other = event(4, { kind: "add", ...milk, unit: "ks", amount: 2 });
      const list = project([
        event(1, { kind: "add", ...milk, amount: requested }),
        topUp,
        buy,
        other,
      ]);
      expect(Arr.map(list.rows, (r) => r.due)).toEqual([
        Math.max(0, requested * 1000 + 250 - bought) / 1000,
        2,
      ]);
    }
  }
});
test("restock scales the next interval by the actual last purchase", () => {
  const history = [add, tick(10, 1), tick(20, 3)];
  expect(projectAt(49)(history).restock).toEqual([]);
  expect(projectAt(50)(history).restock).toHaveLength(1);
});

test("item photos follow merges, survive ordinary edits and never replace the recipe cover", () => {
  const withPhoto = event(1, { kind: "add", ...milk, itemPhoto: "carton" });
  const recipe = event(2, {
    kind: "recipe",
    recipe: "soup",
    base: "",
    photo: "bowl",
    ingredients: [{ ...milk, item: "alias", itemPhoto: "bottle" }],
  });
  const merge = event(3, { kind: "merge", item: "alias", into: "milk" });
  const quantity = event(4, { kind: "set", item: "milk", amount: 5, unit: "l" });
  const updated = event(5, { kind: "set", item: "milk", amount: 5, unit: "l", itemPhoto: "jug" });
  expect(project([withPhoto]).itemPhotos.get("milk")).toBe("carton");
  const history = [quantity, merge, withPhoto, recipe];
  const state = project(history);
  expect([...state.itemPhotos]).toEqual([["milk", "bottle"]]);
  expect(state.recipes[0]?.photo).toBe("bowl");
  expect(state.recipes[0]?.ingredients).toEqual([milk]);
  const retry = project([updated, ...history, updated, recipe]);
  expect([...retry.itemPhotos]).toEqual([["milk", "jug"]]);
  expect(retry.rows).toEqual(state.rows);
  expect(retry.recipes).toEqual(state.recipes);
});

test("replacing an ingredient photo from a recipe merges with an independent amount edit", () => {
  const original = event(1, { kind: "recipe", recipe: "soup", base: "", ingredients: [milk] });
  const edit = { kind: "recipe", recipe: "soup", base: original.id } as const;
  for (const at of [2, 4]) {
    const quantity = event(3, { ...edit, ingredients: [{ ...milk, amount: 6 }] });
    const picture = event(at, { ...edit, ingredients: [{ ...milk, itemPhoto: "milk-photo" }] });
    const state = project([original, quantity, picture]);
    expect(state.conflicts).toEqual([]);
    expect(state.recipes[0]?.ingredients[0]?.amount).toBe(6);
    expect(state.itemPhotos.get("milk")).toBe("milk-photo");
    expect(state.rows).toEqual([]);
  }
});

test("a photo-only row edit cannot undo another shopper's addition or removal", () => {
  const change = event(4, {
    kind: "set",
    item: "milk",
    unit: "l",
    amount: 3,
    itemPhoto: "jug",
    photoOnly: true,
  });
  const more = event(2, { kind: "add", ...milk, amount: 1 });
  const removed = event(3, { kind: "remove", item: "milk", unit: "l" });
  for (const events of [
    [add, more, change],
    [change, more, add, change],
  ]) {
    expect(project(events).rows[0]?.amount).toBe(4);
    expect(project([...events, removed]).rows).toEqual([]);
    expect(project(events).itemPhotos.get("milk")).toBe("jug");
  }
});

test("an explicit household rename survives old recipe labels and out-of-order delivery", () => {
  const rename = event(4, {
    kind: "set",
    ...milk,
    name: "Plnotučné mléko",
    amount: 1,
    photoOnly: true,
  });
  const recipe = event(5, {
    kind: "recipe",
    recipe: "p",
    base: "",
    name: "Pudink",
    ingredients: [milk],
  });
  for (const events of [
    [add, rename, recipe],
    [recipe, rename, add],
  ]) {
    const list = project(events);
    expect(list.rows[0]).toMatchObject({ name: "Plnotučné mléko", amount: 3 });
    expect(list.recipes[0]?.ingredients[0]?.name).toBe("Plnotučné mléko");
    expect(list.purchases).toEqual([]);
  }
});

test("drag moves only the selected unit and teaches no route", () => {
  const carton = event(2, { kind: "add", ...milk, unit: "karton" });
  const bread = event(3, { kind: "add", ...milk, item: "bread", name: "Chléb", unit: "ks" });
  const drag = event(4, { kind: "move", item: "milk", unit: "karton", index: 2 });
  const events = [add, carton, bread];
  const moved = project([...events, drag]);
  expect(Arr.map(moved.rows, (row) => row.unit)).toEqual(["l", "ks", "karton"]);
  expect(moved.participants).toEqual([]);
  const finish = event(6, { kind: "finish", everyone: true });
  const joined = event(5, { kind: "join" });
  expect(project([...events, drag, joined, finish]).rows).toEqual(
    project([...events, joined, finish]).rows,
  );
  expect(
    project([...events, event(4, { kind: "move", item: "milk", index: 2 })]).rows[2]?.unit,
  ).toBe("l");
});
