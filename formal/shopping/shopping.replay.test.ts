import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { project } from "../../packages/core/src/list";
import type { Operation } from "../../packages/core/src/operations";
import { projectPurchases, type ShoppingAction } from "../../packages/core/src/purchases";

const actions = [
  { kind: "buy", id: "a", item: "milk" },
  { kind: "buy", id: "b", item: "milk" },
  { kind: "undo", id: "a" },
  { kind: "undo", id: "b" },
  { kind: "close" },
] as const;

type Trace = ReadonlyArray<typeof ShoppingAction.Type>;

function* traces(trace: Trace): Generator<Trace> {
  yield trace;
  if (trace.length < 5) {
    for (const action of actions) yield* traces([...trace, action]);
  }
}

test("all shopping traces through length five, including retries and late delivery", () => {
  for (const trace of traces([])) {
    const state = projectPurchases(trace);
    expect(state.closed).toBe(Arr.some(trace, (a) => a.kind === "close"));
    for (const id of ["a", "b"]) {
      const bought = Arr.some(trace, (a) => a.kind === "buy" && a.id === id);
      const undone = Arr.some(trace, (a) => a.kind === "undo" && a.id === id);
      expect(state.purchases.has(id)).toBe(bought && !undone);
    }
  }
});

function replay(
  trace: Trace,
  itemPhoto?: string,
  replace = false,
  linked = false,
  declared = false,
) {
  const meta = { v: 1, membership: "m", trip: 0, at: 0 } as const;
  const ops: Operation[] = [
    {
      ...meta,
      id: "milk",
      kind: "add",
      name: "Milk",
      itemPhoto,
      item: "milk",
      unit: "l",
      amount: 3,
    },
    { ...meta, id: "bread", kind: "add", name: "Bread", item: "bread", unit: "ks", amount: 1 },
    { ...meta, id: "join", kind: "join" },
  ];
  if (declared) {
    const milk = {
      item: "milk",
      name: "Milk",
      unit: "l",
      amount: 1,
      commonPacks: [{ amount: 500, unit: "ml" }],
    };
    ops.push({ ...meta, id: "dish", kind: "recipe", recipe: "r", base: "", ingredients: [milk] });
  }
  if (linked)
    ops.push({
      ...meta,
      id: "link",
      kind: "link",
      from: "carton",
      fromAmount: 1,
      to: "ml",
      toAmount: 1000,
      forItem: "milk",
    });
  for (const [index, a] of trace.entries()) {
    const event = { ...meta, at: index + 1, id: String(index) };
    if (a.kind === "close") ops.push({ ...event, kind: "finish", everyone: true });
    else if (a.kind === "buy")
      ops.push({
        ...event,
        kind: "buy",
        item: a.item,
        purchase: a.id,
        unit: linked ? "carton" : "l",
        amount: 1,
      });
    else ops.push({ ...event, kind: "undo", purchase: a.id });
  }
  if (replace) {
    const replacement: Operation = {
      ...meta,
      kind: "set",
      item: "milk",
      id: "replacement",
      at: 6,
      amount: 1,
      unit: "l",
      itemPhoto: "bottle",
      photoOnly: true,
    };
    ops.push(
      declared ? { ...replacement, commonPacks: [{ amount: 2000, unit: "ml" }] } : replacement,
    );
  }
  return project(ops);
}
test("a repeated one litre tick cannot consume more milk or affect bread", () => {
  for (const trace of traces([])) {
    const state = replay(trace);
    expect(replay(trace, "carton").itemPhotos.get("milk")).toBe("carton");
    const pictured = replay(trace, "carton", true);
    expect(pictured.itemPhotos.get("milk")).toBe("bottle");
    expect(pictured.rows).toEqual(state.rows);
    const linked = replay(trace, undefined, false, true);
    expect(Arr.map(linked.rows, (r) => r.due)).toEqual(Arr.map(state.rows, (r) => r.due));
    expect(pictured.purchases).toEqual(state.purchases);
    let remaining = 3;
    for (const id of ["a", "b"]) {
      if (
        Arr.some(trace, (a) => a.kind === "buy" && a.id === id) &&
        !Arr.some(trace, (a) => a.kind === "undo" && a.id === id)
      )
        remaining--;
    }
    expect(state.trip).toBe(Arr.some(trace, (a) => a.kind === "close") ? 1 : 0);
    expect(Arr.map(state.rows, (row) => row.due)).toEqual([1, remaining]);
  }
});

test("replacing declared packs changes shortcuts without changing purchases or amounts due", () => {
  for (const trace of traces([])) {
    const state = replay(trace);
    const packed = replay(trace, undefined, false, false, true);
    expect(packed.purchases).toEqual(state.purchases);
    expect(Arr.map(packed.rows, (r) => r.due)).toEqual(Arr.map(state.rows, (r) => r.due));
    expect(packed.rows[1]?.usual).toContainEqual({ amount: 0.5, unit: "l" });
    const replacedPacks = replay(trace, undefined, true, false, true);
    expect(replacedPacks.purchases).toEqual(state.purchases);
    expect(Arr.map(replacedPacks.rows, (r) => r.due)).toEqual(Arr.map(state.rows, (r) => r.due));
    expect(replacedPacks.itemPacks.get("milk")).toEqual([{ amount: 2000, unit: "ml" }]);
    expect(replacedPacks.rows[1]?.usual).not.toContainEqual({ amount: 0.5, unit: "l" });
    expect(replacedPacks.rows[1]?.usual).toContainEqual({ amount: 2, unit: "l" });
  }
});
