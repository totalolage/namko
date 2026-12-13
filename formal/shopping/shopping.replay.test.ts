import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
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
