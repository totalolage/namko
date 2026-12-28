import { describe, expect, test } from "bun:test";
import {
  armAfter,
  holdToOpen,
  liftSlop,
  movedBeyondSlop,
  releaseOf,
  rowInset,
  shadowOf,
} from "./drag-row";

describe("row press", () => {
  test("arming comes before opening, as approved", () => {
    expect(armAfter).toBe(250);
    expect(holdToOpen).toBe(500);
  });

  test("a press lifts only once it travels beyond the slop in any direction", () => {
    for (let x = -20; x <= 20; x += 1)
      for (let y = -20; y <= 20; y += 1)
        expect(movedBeyondSlop({ x, y })).toBe(Math.hypot(x, y) > liftSlop);
  });

  test("every release: aborts and drags never open, only a stationary hold opens", () => {
    for (const canceled of [false, true])
      for (const lifted of [false, true])
        for (const held of [false, true])
          for (const to of [0, 1, 2]) {
            const from = 1;
            const moved = to !== from;
            const expected = canceled
              ? "settle"
              : lifted
                ? moved
                  ? "move"
                  : "settle"
                : held
                  ? "open"
                  : "settle";
            expect(releaseOf({ canceled, lifted, held, from, to })).toBe(expected);
          }
  });

  test("dropping a row sends an explicit empty shadow, since Reanimated discards none", () => {
    expect(shadowOf(true)).toContain("rgba(24,55,36,0.19)");
    expect(shadowOf(false)).toEqual([]);
    expect(shadowOf(false)).toBe(shadowOf(false));
  });

  test("lifted ingredient rows keep horizontal breathing room within the narrowest page inset", () => {
    expect(rowInset).toBeGreaterThanOrEqual(8);
    expect(rowInset).toBeLessThan(14);
  });
});
