import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import {
  floatingGap,
  floatingMargin,
  type PlaceInput,
  placeFloating,
  samePlacement,
} from "./floating-place";

const host = { width: 390, height: 800 };
const field = (y: number) => ({ x: 20, y, width: 350, height: 48 });

describe("floating list placement", () => {
  test("opens below the field at its natural height when there is room", async () => {
    expect(
      await placeFloating({ anchor: field(100), host, visibleBottom: 800, height: 288 }),
    ).toEqual({ kind: "below", left: 20, width: 350, edge: 152, maxHeight: 288 });
  });

  test("flips above when the keyboard leaves too little room below", async () => {
    expect(
      await placeFloating({ anchor: field(400), host, visibleBottom: 480, height: 288 }),
    ).toEqual({
      kind: "above",
      left: 20,
      width: 350,
      edge: 800 - 400 + floatingGap,
      maxHeight: 288,
    });
  });

  test("stays below and shrinks when neither side fits but below has more room", async () => {
    const placed = await placeFloating({
      anchor: field(100),
      host,
      visibleBottom: 400,
      height: 600,
    });
    expect(placed).toMatchObject({ kind: "below", maxHeight: 400 - 152 - floatingMargin });
  });

  test("hides when the field scrolls out of the visible area", async () => {
    const placed = await Promise.all(
      Arr.map([-48, -100, 480, 600], (y) =>
        placeFloating({ anchor: field(y), host, visibleBottom: 480, height: 288 }),
      ),
    );
    expect(placed).toEqual(Arr.replicate({ kind: "hidden" }, 4));
  });

  // Grid property test over field positions, widths, keyboard heights and list heights.
  test("the list always stays inside the visible area and never covers its field", async () => {
    const cases: PlaceInput[] = [];
    for (let y = -60; y <= 820; y += 20)
      for (const x of [-10, 0, 20, 200, 380])
        for (const width of [40, 160, 350, 500])
          for (const visibleBottom of [800, 600, 420, 260, 120])
            for (const height of [46, 288, 600])
              cases.push({ anchor: { x, y, width, height: 48 }, host, visibleBottom, height });
    const placed = await Promise.all(Arr.map(cases, (input) => placeFloating(input)));
    const shown = Arr.flatMap(cases, (input, index) => {
      const at = placed[index];
      return at === undefined || at.kind === "hidden" ? [] : [{ input, at }];
    });
    expect(shown.length).toBeGreaterThan(cases.length / 3);
    for (const { input, at } of shown) {
      const top = at.kind === "below" ? at.edge : host.height - at.edge - at.maxHeight;
      const bottom = top + at.maxHeight;
      expect(at.maxHeight).toBeGreaterThan(0);
      expect(at.maxHeight).toBeLessThanOrEqual(input.height);
      expect(at.left).toBeGreaterThanOrEqual(floatingMargin);
      expect(at.left + at.width).toBeLessThanOrEqual(host.width - floatingMargin);
      expect(top).toBeGreaterThanOrEqual(floatingMargin - 1e-9);
      expect(bottom).toBeLessThanOrEqual(input.visibleBottom - floatingMargin + 1e-9);
      const { anchor } = input;
      expect(bottom <= anchor.y || top >= anchor.y + anchor.height).toBe(true);
    }
  });

  test("placements compare by value", async () => {
    const at = (y: number) =>
      placeFloating({ anchor: field(y), host, visibleBottom: 800, height: 288 });
    const [a, b, c] = await Promise.all([at(100), at(100), at(101)]);
    expect(samePlacement({ before: a, after: b })).toBe(true);
    expect(samePlacement({ before: a, after: c })).toBe(false);
    expect(samePlacement({ before: { kind: "hidden" }, after: { kind: "hidden" } })).toBe(true);
    expect(samePlacement({ before: a, after: { kind: "hidden" } })).toBe(false);
  });
});
