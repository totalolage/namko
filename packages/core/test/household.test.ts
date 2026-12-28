import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { seenBy } from "../src/client-mirror";
import { kitchenNeeds, project, projectAt, sessionsAt } from "../src/list";
import type { Intent, Operation } from "../src/operations";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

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

test("late purchase reduces only carryover in either delivery order", () => {
  const late = tick(4, 1, "milk", 0, "b");
  const next = event(2 * HOUR, { kind: "add", ...milk, amount: 2 }, 1);
  for (const events of [
    [add, late, next],
    [next, add, late],
  ]) {
    const state = projectAt(2 * HOUR + 10)(events);
    expect(state.trip).toBe(1);
    expect(state.rows[0]?.due).toBe(4);
    expect(
      projectAt(2 * HOUR + 20)([
        ...events,
        { ...event(2 * HOUR + 10, { kind: "set", ...milk, amount: 8 }, 1), seen: [] },
      ]).conflicts,
    ).toHaveLength(1);
  }
});

test("sessions seal automatically after active or completed idle windows and honor settings", () => {
  const partial = [add, tick(10 * MINUTE, 1)];
  // Partial shop stays open at 59 min, seals at 60 min carrying remaining 2 L.
  expect(projectAt(69 * MINUTE)(partial).trip).toBe(0);
  expect(projectAt(69 * MINUTE)(partial).rows[0]).toMatchObject({ amount: 3, due: 2, done: false });
  expect(projectAt(70 * MINUTE)(partial).trip).toBe(1);
  expect(projectAt(70 * MINUTE)(partial).rows[0]).toMatchObject({ amount: 2, due: 2, done: false });

  // Completed list (0 remaining) seals after doneIdleMinutes (20 min).
  const completed = [add, tick(10 * MINUTE, 3)];
  expect(projectAt(29 * MINUTE)(completed).trip).toBe(0);
  expect(projectAt(29 * MINUTE)(completed).rows[0]).toMatchObject({ due: 0, done: true });
  expect(projectAt(30 * MINUTE)(completed).trip).toBe(1);
  expect(projectAt(30 * MINUTE)(completed).rows).toEqual([]);

  // Undone buy does not start or seal a session.
  const undone = [
    add,
    tick(10 * MINUTE, 3),
    event(11 * MINUTE, { kind: "undo", purchase: String(10 * MINUTE) }),
  ];
  expect(projectAt(5 * HOUR)(undone).trip).toBe(0);
  expect(projectAt(5 * HOUR)(undone).rows[0]).toMatchObject({ due: 3, done: false });

  // Synced settings override default thresholds.
  const custom = event(0, {
    kind: "settings",
    activeIdleMinutes: 15,
    doneIdleMinutes: 5,
    routeGapMinutes: 10,
  });
  expect(projectAt(25 * MINUTE)([custom, ...partial]).trip).toBe(1);
  expect(projectAt(15 * MINUTE)([custom, ...completed]).trip).toBe(1);
});

test("resolved duplicate purchases do not trigger premature completed-list rollover", () => {
  const needTwo = event(1, { kind: "add", ...milk, amount: 2 });
  const buyA = tick(10 * MINUTE, 1, "milk", 0, "m");
  const buyB = tick(10 * MINUTE + 1000, 1, "milk", 0, "b");
  const conflict = projectAt(11 * MINUTE)([needTwo, buyA, buyB]).conflicts[0]?.id ?? "";
  const resolved = [
    needTwo,
    buyA,
    buyB,
    event(11 * MINUTE, { kind: "resolve", conflict, choice: "Jeden nákup" }),
  ];
  // Only 1 of 2 litres counts after "Jeden nákup", so at 21 min the session must stay open.
  const at21 = projectAt(31 * MINUTE)(resolved);
  expect(at21.trip).toBe(0);
  expect(at21.rows[0]).toMatchObject({ amount: 2, due: 1, done: false });
  expect(at21.activeShoppers).toEqual(["m"]);
  // After activeIdleMinutes (60 min), it seals and carries the 1 L remainder.
  const at70 = projectAt(70 * MINUTE)(resolved);
  expect(at70.trip).toBe(1);
  expect(at70.rows[0]).toMatchObject({ amount: 1, due: 1, done: false });
});

test("historical finish operations still seal legacy trips during replay", () => {
  const legacyJoin: Operation = { v: 1, id: "j", membership: "m", trip: 0, at: 2, kind: "join" };
  const legacyFinish: Operation = {
    v: 1,
    id: "f",
    membership: "m",
    trip: 0,
    at: 5,
    kind: "finish",
    everyone: true,
  };
  const state = projectAt(10)([add, legacyJoin, tick(3, 1), legacyFinish]);
  expect(state.trip).toBe(1);
  expect(state.rows[0]).toMatchObject({ amount: 2, due: 2, done: false });
});

test("resolved overlap and carryover edits govern completed-list rollover consistently", () => {
  // Overlap resolved as "Pouze jednou": 2 L total, bought 2 L -> due 0 -> seals at 20 min.
  const seed = tick(1, 1);
  const addA = { ...event(2 * HOUR, { kind: "add", ...milk, amount: 2 }, 1), seen: [] };
  const addB = {
    ...event(2 * HOUR + 1, { kind: "add", ...milk, amount: 2 }, 1, "b"),
    seen: [],
  };
  const overlapConflict = projectAt(2 * HOUR + 10)([seed, addA, addB]).conflicts[0]?.id ?? "";
  const overlapOps = [
    seed,
    addA,
    addB,
    event(2 * HOUR + 2, { kind: "resolve", conflict: overlapConflict, choice: "Pouze jednou" }, 1),
    tick(2 * HOUR + 5 * MINUTE, 2, "milk", 1),
  ];
  expect(projectAt(2 * HOUR + 24 * MINUTE)(overlapOps).trip).toBe(1);
  expect(projectAt(2 * HOUR + 25 * MINUTE)(overlapOps).trip).toBe(2);
  expect(projectAt(2 * HOUR + 25 * MINUTE)(overlapOps).rows).toEqual([]);

  // Carryover set resolved as "Odečíst nákup": set 3 L - late 1 L = 2 L, bought 2 L -> due 0 -> seals at 20 min.
  const lateBuy = tick(2, 1, "milk", 0, "b");
  const editCarry = {
    ...event(2 * HOUR, { kind: "set", ...milk, amount: 3 }, 1),
    seen: [],
  };
  const carryConflict = projectAt(2 * HOUR + 10)([add, lateBuy, editCarry]).conflicts[0]?.id ?? "";
  const carryOps = [
    add,
    lateBuy,
    editCarry,
    event(2 * HOUR + 2, { kind: "resolve", conflict: carryConflict, choice: "Odečíst nákup" }, 1),
    tick(2 * HOUR + 5 * MINUTE, 2, "milk", 1),
  ];
  expect(projectAt(2 * HOUR + 24 * MINUTE)(carryOps).trip).toBe(1);
  expect(projectAt(2 * HOUR + 25 * MINUTE)(carryOps).trip).toBe(2);
  expect(projectAt(2 * HOUR + 25 * MINUTE)(carryOps).rows).toEqual([]);
});

test("retries deduplicate and independent purchases remain until first resolution", () => {
  const ops = [add, tick(2, 1), tick(2, 1), tick(3, 1, "milk", 0, "b")];
  const state = projectAt(10)(ops);
  expect(state.purchases).toHaveLength(2);
  const conflict = state.conflicts[0]?.id ?? "";
  const one = event(5, { kind: "resolve", conflict, choice: "Jeden nákup" });
  const both = event(4, { kind: "resolve", conflict, choice: "Oba nákupy" });
  expect(projectAt(10)([...ops, one, both]).purchases).toHaveLength(1);
  expect(projectAt(10)([...ops, both, one]).purchases).toHaveLength(2);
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
    const row = projectAt(100)([add, ...ops]).rows[0];
    expect(Arr.map(row?.usual ?? [], (b) => b.amount)).toEqual([...expected]);
    expect(row?.sizes).toHaveLength(2);
  }
  expect(
    projectAt(100)([add, tick(2, 12), event(3, { kind: "undo", purchase: "2" })]).rows[0]?.usual,
  ).toEqual([]);
});

test("kitchenNeeds groups exact units only and lists unmeasured ingredients once", () => {
  const i = { item: "p", name: "Brambory" };
  const salt = { item: "s", name: "Sůl", unit: "", amount: null };
  const state = projectAt(10)([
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
  ]);
  const needs = kitchenNeeds([{ recipe: "r", multiplier: 1 }], state);
  expect(Arr.map(needs, (n) => [n.unit, n.amount])).toEqual([
    ["kg", 1.5],
    ["ks", 3],
    ["", null],
  ]);
});

test("routes use each shopper's final ticks, and ignore a one-off detour", () => {
  const events: Operation[] = [];
  for (let session = 0; session < 4; session++) {
    const start = session * 2 * HOUR;
    const first = session === 3 ? "b" : "a";
    events.push(
      tick(start + 1, 1, first, session),
      tick(start + 2, 1, first === "a" ? "b" : "a", session),
    );
  }
  const adds = Arr.map(["a", "b", "c"], (item, i) =>
    event(8 * HOUR + i, { kind: "add", ...milk, item }, 4),
  );
  expect(Arr.map(projectAt(8 * HOUR + 10)([...events, ...adds]).rows, (r) => r.item)).toEqual([
    "b",
    "a",
    "c",
  ]);
  events.push(tick(8 * HOUR + 5, 1, "b", 4), tick(8 * HOUR + 6, 1, "a", 4));
  // After session 4 seals (2 hours later), b->a outweighs earlier a->b.
  const laterAdds = Arr.map(["a", "b", "c"], (item, i) =>
    event(10 * HOUR + i, { kind: "add", ...milk, item }, 5),
  );
  expect(Arr.map(projectAt(10 * HOUR + 10)([...events, ...laterAdds]).rows, (r) => r.item)).toEqual(
    ["a", "b", "c"],
  );
});

test("restock is optional, skipped only this session or hidden indefinitely", () => {
  const history = [add, tick(2, 1), tick(3, 1)];
  expect(projectAt(10)(history).restock[0]?.name).toBe("Mléko");
  const skipped = event(4, { kind: "skip", item: "milk", forever: false });
  expect(projectAt(10)([...history, skipped]).restock).toEqual([]);
  // After the session seals (>60 min idle), a non-forever skip expires.
  expect(projectAt(2 * HOUR)([...history, skipped]).restock).toHaveLength(1);
  expect(
    projectAt(2 * HOUR)([...history, event(4, { kind: "skip", item: "milk", forever: true })])
      .restock,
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
  const first = tick(2, 1);
  const next = event(2 * HOUR, { kind: "add", ...milk, amount: 2 }, 1);
  const second = { ...next, id: "other", membership: "b", seen: [] };
  const ops = [first, { ...next, seen: [] }, second];
  const state = projectAt(2 * HOUR + 10)(ops);
  expect(state.rows[0]?.due).toBe(4);
  expect(state.conflicts).toHaveLength(1);
  const conflict = state.conflicts[0]?.id ?? "";
  expect(
    projectAt(2 * HOUR + 10)([
      ...ops,
      event(2 * HOUR + 5, { kind: "resolve", conflict, choice: "Pouze jednou" }, 1),
    ]).rows[0]?.due,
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
      const list = projectAt(10)([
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
  const moved = projectAt(10)([...events, drag]);
  expect(Arr.map(moved.rows, (row) => row.unit)).toEqual(["l", "ks", "karton"]);
  expect(moved.activeShoppers).toEqual([]);
  const boughtBread = tick(5, 1, "bread");
  expect(projectAt(2 * HOUR)([...events, drag, boughtBread]).rows).toEqual(
    projectAt(2 * HOUR)([...events, boughtBread]).rows,
  );
  expect(
    projectAt(10)([...events, event(4, { kind: "move", item: "milk", index: 2 })]).rows[2]?.unit,
  ).toBe("l");
});

test("only a pause longer than the route gap splits a walk, using the gap its session ended with", () => {
  const gap = 40 * MINUTE;
  const order = (pause: number, ...later: Operation[]) => {
    const shop = [
      event(1, { kind: "add", ...milk, item: "open" }),
      tick(MINUTE, 1, "a", 0, "filip"),
      // The partner's tick and the open need keep the household session active.
      tick(MINUTE + 20 * MINUTE, 1, "x", 0, "partner"),
      tick(MINUTE + pause, 1, "b", 0, "filip"),
      event(3 * HOUR, { kind: "add", ...milk, item: "a" }),
      event(3 * HOUR + 1, { kind: "add", ...milk, item: "b" }),
    ];
    const state = projectAt(4 * HOUR)([...shop, ...later]);
    expect(state.trip).toBe(1);
    return Arr.filter(
      Arr.map(state.rows, (r) => r.item),
      (item) => item !== "open",
    );
  };
  // Without a learned a-to-b edge the rows keep the order they were added in.
  const learned = order(gap - 1);
  expect(order(gap)).toEqual(learned);
  const split = order(gap + 1);
  expect(split).not.toEqual(learned);
  const shorter = event(3 * HOUR + 2, {
    kind: "settings",
    activeIdleMinutes: 60,
    doneIdleMinutes: 20,
    routeGapMinutes: 10,
  });
  expect(order(gap, shorter)).toEqual(learned);
});

test("changing idle windows keeps sealed sessions and the needs added after them", () => {
  const settings = (at: number, activeIdleMinutes: number, doneIdleMinutes: number) =>
    event(at, { kind: "settings", activeIdleMinutes, doneIdleMinutes, routeGapMinutes: 40 });
  const ops = [
    event(1, { kind: "add", ...milk, amount: 1 }),
    tick(MINUTE, 2),
    event(22 * MINUTE, { kind: "add", ...milk, amount: 1 }),
  ];
  const before = projectAt(23 * MINUTE)(ops);
  expect(before).toMatchObject({ trip: 1, rows: [{ due: 1, done: false }] });
  for (const change of [settings(23 * MINUTE, 90, 30), settings(23 * MINUTE, 5, 1)]) {
    const after = projectAt(24 * MINUTE)([...ops, change]);
    expect(after.trip).toBe(1);
    expect(after.rows).toEqual(before.rows);
  }
  // A longer window applies to the open session from then on.
  const open = [add, tick(MINUTE, 1), settings(30 * MINUTE, 90, 30)];
  expect(projectAt(90 * MINUTE)(open).trip).toBe(0);
  expect(projectAt(91 * MINUTE)(open).trip).toBe(1);
});

/** Records a tick the way `Client.send` does, against what this device knows. */
function decidedTick(known: readonly Operation[], at: number, membership: string) {
  const { operations, trip } = sessionsAt(at)(known);
  const intent = { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: String(at) } as const;
  return {
    ...event(at, intent, trip, membership),
    ...seenBy({ intent, operations, trip }),
  };
}

test("a late sync that renumbers or merges sessions raises no false duplicate purchase", () => {
  const apple = (minute: number) => tick(minute * MINUTE, 1, "apple", 0, "a");
  // Renumbered: the first milk was stored as session 0, then an earlier apple made it session 1.
  const first = decidedTick([add], 90 * MINUTE, "b");
  const known = [add, first, apple(2)];
  const second = decidedTick(known, 91 * MINUTE, "b");
  const renumbered = projectAt(92 * MINUTE)([...known, second]);
  expect(Arr.map(renumbered.purchases, (buy) => buy.trip)).toEqual([0, 1, 1]);
  expect(renumbered.conflicts).toEqual([]);

  // Merged: three sessions when ticked, one after the late apples fill both gaps.
  const visits: Operation[] = [add];
  for (const minute of [1, 91, 181]) visits.push(decidedTick(visits, minute * MINUTE, "b"));
  expect(projectAt(182 * MINUTE)(visits).trip).toBe(2);
  const merged = projectAt(182 * MINUTE)([...visits, apple(46), apple(136)]);
  expect(merged.trip).toBe(0);
  expect(merged.conflicts).toEqual([]);

  // Merged across days: the longest idle window lets late ticks join visits far apart.
  const idle = { activeIdleMinutes: 720, doneIdleMinutes: 720, routeGapMinutes: 40 };
  const long: Operation[] = [event(0, { kind: "settings", ...idle }), add];
  for (const hour of [1, 14, 27, 40]) long.push(decidedTick(long, hour * HOUR, "b"));
  expect(long.at(-1)?.seen).toHaveLength(1);
  const late = Arr.map([7, 20, 33], (hour) => apple(hour * 60));
  const joined = projectAt(41 * HOUR)([...long, ...late]);
  expect(joined.trip).toBe(0);
  expect(joined.conflicts).toEqual([]);

  // Independent ticks on two devices still ask.
  const blind = decidedTick([add, apple(2)], 92 * MINUTE, "a");
  expect(projectAt(93 * MINUTE)([...known, blind]).conflicts).toHaveLength(1);
});
