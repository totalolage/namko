import * as Schema from "effect/Schema";

// Scope one projection to one trip. Undo names the original purchase even if it arrives first.
export const ShoppingAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("buy"), id: Schema.String, item: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("undo"), id: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("close") }),
]);

export function projectPurchases(actions: ReadonlyArray<typeof ShoppingAction.Type>) {
  const purchases = new Map<string, string>();
  const undone = new Set<string>();
  let closed = false;
  for (const action of actions) {
    switch (action.kind) {
      case "buy":
        purchases.set(action.id, action.item);
        break;
      case "undo":
        undone.add(action.id);
        break;
      case "close":
        closed = true;
        break;
    }
  }
  for (const id of undone) purchases.delete(id);
  return { closed, purchases };
}
