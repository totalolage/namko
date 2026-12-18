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
const maxWidth = host.width - 2 * floatingMargin;
const field = (y: number) => ({ x: 20, y, width: 350, height: 48 });

describe("floating list placement", () => {
  test("opens below the field at its natural height when there is room", async () => {
    expect(
      await placeFloating({ anchor: field(100), host, visibleBottom: 800, height: 288 }),
    ).toEqual({
      kind: "below",
      left: 20,
      width: 350,
      minWidth: 350,
      maxWidth,
      edge: 152,
      maxHeight: 288,
    });
  });

  test("flips above when the keyboard leaves too little room below", async () => {
    expect(
      await placeFloating({ anchor: field(400), host, visibleBottom: 480, height: 288 }),
    ).toEqual({
      kind: "above",
      left: 20,
      width: 350,
      minWidth: 350,
      maxWidth,
      edge: 800 - 400 + floatingGap,
      maxHeight: 288,
    });
  });

  test("grows wider than a narrow anchor to fit its options and shifts inside the host", async () => {
    const narrow = { x: 240, y: 200, width: 110, height: 48 };
    expect(
      await placeFloating({ anchor: narrow, host, visibleBottom: 800, width: 240, height: 288 }),
    ).toEqual({
      kind: "below",
      left: host.width - floatingMargin - 240,
      width: 240,
      minWidth: 110,
      maxWidth,
      edge: 252,
      maxHeight: 288,
    });
    expect(
      await placeFloating({ anchor: narrow, host, visibleBottom: 800, width: 500, height: 288 }),
    ).toEqual({
      kind: "below",
      left: floatingMargin,
      width: maxWidth,
      minWidth: 110,
      maxWidth,
      edge: 252,
      maxHeight: 288,
    });
  });

  test("keeps at least the anchor's width when options are narrower", async () => {
    expect(
      await placeFloating({
        anchor: field(100),
        host,
        visibleBottom: 800,
        width: 120,
        height: 288,
      }),
    ).toEqual({
      kind: "below",
      left: 20,
      width: 350,
      minWidth: 350,
      maxWidth,
      edge: 152,
      maxHeight: 288,
    });
  });

  test("hides when the host leaves no horizontal room", async () => {
    expect(
      await placeFloating({
        anchor: field(100),
        host: { width: 2 * floatingMargin, height: 800 },
        visibleBottom: 800,
        width: 200,
        height: 288,
      }),
    ).toEqual({ kind: "hidden" });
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

  // Grid property test over field positions, widths, content widths, keyboard heights and list heights.
  test("the list always stays inside the visible area and never covers its field", async () => {
    const cases: PlaceInput[] = [];
    for (let y = -60; y <= 820; y += 40)
      for (const x of [-10, 0, 20, 200, 380])
        for (const anchorWidth of [40, 120, 350, 500])
          for (const contentWidth of [undefined, 80, 240, 500])
            for (const visibleBottom of [800, 600, 420, 260, 120])
              for (const height of [46, 288, 600])
                cases.push(
                  contentWidth === undefined
                    ? {
                        anchor: { x, y, width: anchorWidth, height: 48 },
                        host,
                        visibleBottom,
                        height,
                      }
                    : {
                        anchor: { x, y, width: anchorWidth, height: 48 },
                        host,
                        visibleBottom,
                        height,
                        width: contentWidth,
                      },
                );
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
      expect(at.maxWidth).toBe(maxWidth);
      expect(at.minWidth).toBe(Math.min(input.anchor.width, maxWidth));
      expect(at.width).toBeGreaterThanOrEqual(at.minWidth);
      expect(at.width).toBeLessThanOrEqual(at.maxWidth);
      expect(at.left).toBeGreaterThanOrEqual(floatingMargin);
      expect(at.left + at.width).toBeLessThanOrEqual(host.width - floatingMargin);
      expect(top).toBeGreaterThanOrEqual(floatingMargin - 1e-9);
      expect(bottom).toBeLessThanOrEqual(input.visibleBottom - floatingMargin + 1e-9);
      const { anchor } = input;
      expect(bottom <= anchor.y || top >= anchor.y + anchor.height).toBe(true);
    }
  });

  test("placements compare by value", async () => {
    const at = (y: number, width: number) =>
      placeFloating({
        anchor: { x: 20, y, width: 120, height: 48 },
        host,
        visibleBottom: 800,
        height: 288,
        width,
      });
    const [a, b, c, wider, widerHost] = await Promise.all([
      at(100, 180),
      at(100, 180),
      at(101, 180),
      at(100, 240),
      placeFloating({
        anchor: { x: 20, y: 100, width: 120, height: 48 },
        host: { width: 420, height: 800 },
        visibleBottom: 800,
        width: 180,
        height: 288,
      }),
    ]);
    expect(samePlacement({ before: a, after: b })).toBe(true);
    expect(samePlacement({ before: a, after: c })).toBe(false);
    expect(samePlacement({ before: a, after: wider })).toBe(false);
    expect(samePlacement({ before: a, after: widerHost })).toBe(false);
    expect(samePlacement({ before: { kind: "hidden" }, after: { kind: "hidden" } })).toBe(true);
    expect(samePlacement({ before: a, after: { kind: "hidden" } })).toBe(false);
  });
});
