import { describe, expect, test } from "bun:test";
import { dismissNewest, type Layer, withLayer } from "./floating-context";

const layer = (dismissed: string[], name: string): Layer => ({
  node: name,
  onDismiss: () => dismissed.push(name),
});

describe("floating host layers", () => {
  test("opening, updating and closing keep one layer per list", () => {
    const dismissed: string[] = [];
    const empty: ReadonlyMap<string, Layer> = new Map();
    expect(withLayer({ layers: empty, id: "a", layer: undefined })).toBe(empty);
    const one = withLayer({ layers: empty, id: "a", layer: layer(dismissed, "a") });
    const two = withLayer({ layers: one, id: "b", layer: layer(dismissed, "b") });
    const updated = withLayer({ layers: two, id: "a", layer: layer(dismissed, "a2") });
    expect([...updated.keys()]).toEqual(["a", "b"]);
    expect(empty.size).toBe(0);
    expect(withLayer({ layers: updated, id: "b", layer: undefined }).size).toBe(1);
  });

  test("Escape and Back dismiss the newest list first, then fall through", () => {
    const dismissed: string[] = [];
    const one = withLayer({ layers: new Map(), id: "a", layer: layer(dismissed, "a") });
    const two = withLayer({ layers: one, id: "b", layer: layer(dismissed, "b") });
    expect(dismissNewest(two)).toBe(true);
    expect(dismissed).toEqual(["b"]);
    expect(dismissNewest(new Map())).toBe(false);
  });
});
