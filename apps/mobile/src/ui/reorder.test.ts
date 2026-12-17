import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import {
  clampScroll,
  dropIndex,
  edgeZone,
  followFrame,
  maxScrollStep,
  type Slot,
  scrollStep,
  shiftOf,
  stackedSlots,
} from "./reorder";

/** Stacks rows of the given heights from the top. */
const stack = (heights: readonly number[]): readonly Slot[] => {
  let y = 0;
  return Arr.map(heights, (height) => {
    const slot = { y, height };
    y += height;
    return slot;
  });
};

/**
 * Independent oracle: the dragged row lands after every sibling it is below. A
 * sibling counts as passed only once the center strictly crosses its middle.
 */
const oracle = (slots: readonly Slot[], from: number, offset: number) => {
  const dragged = slots[from];
  if (dragged === undefined) return from;
  const center = dragged.y + dragged.height / 2 + offset;
  return Arr.filter(slots, (slot, index) => {
    const middle = slot.y + slot.height / 2;
    return index < from ? middle <= center : index > from && middle < center;
  }).length;
};

const heightSets: readonly (readonly number[])[] = [
  [62],
  [62, 74],
  [62, 62, 62],
  [58, 80, 62, 74],
  [62, 62, 90, 62, 62, 74],
];

describe("reorder geometry", () => {
  test("a second drag uses current positions even when only the order changed", () => {
    const [a, b, c] = stack([62, 74, 80]);
    const slots = stackedSlots([b, a, c, undefined]);
    expect(slots).toEqual([...stack([74, 62, 80]), undefined]);
    expect(dropIndex({ slots, from: 0, offset: 90 })).toBe(1);
  });
  test("drop index matches the oracle for every row, list and offset step", () => {
    for (const heights of heightSets) {
      const slots = stack(heights);
      const total = Arr.reduce(heights, 0, (sum, h) => sum + h);
      for (let from = 0; from < slots.length; from += 1)
        for (let offset = -total - 40; offset <= total + 40; offset += 3) {
          const to = dropIndex({ slots, from, offset });
          expect(to).toBe(oracle(slots, from, offset));
          expect(to).toBeGreaterThanOrEqual(0);
          expect(to).toBeLessThan(slots.length);
        }
    }
  });

  test("a row that has not moved stays put", () => {
    for (const heights of heightSets) {
      const slots = stack(heights);
      for (let from = 0; from < slots.length; from += 1)
        expect(dropIndex({ slots, from, offset: 0 })).toBe(from);
    }
  });

  test("unmeasured rows neither move the drop nor count as passed", () => {
    const slots = [undefined, ...stack([62, 62])];
    expect(dropIndex({ slots, from: 0, offset: 500 })).toBe(0);
    expect(dropIndex({ slots, from: 1, offset: 0 })).toBe(1);
  });

  test("siblings make exactly the room the dragged row leaves, for every move", () => {
    const height = 62;
    for (let count = 1; count <= 6; count += 1)
      for (let from = 0; from < count; from += 1)
        for (let to = 0; to < count; to += 1) {
          const order = Arr.filter(Arr.range(0, count - 1), (i) => i !== from);
          order.splice(to, 0, from);
          for (let index = 0; index < count; index += 1) {
            if (index === from) continue;
            const landed = index * height + shiftOf({ index, from, to, height });
            expect(landed).toBe(order.indexOf(index) * height);
          }
        }
  });

  test("auto-scroll is still in the middle and speeds up toward each edge", () => {
    const top = 100;
    const height = 600;
    expect(scrollStep({ pointer: top + height / 2, top, height })).toBe(0);
    let previous = 0;
    for (let distance = edgeZone; distance >= 0; distance -= 1) {
      const up = scrollStep({ pointer: top + distance, top, height });
      const down = scrollStep({ pointer: top + height - distance, top, height });
      expect(up).toBeCloseTo(-down);
      expect(up).toBeLessThanOrEqual(previous);
      expect(up).toBeGreaterThanOrEqual(-maxScrollStep);
      previous = up;
    }
    expect(scrollStep({ pointer: top - 50, top, height })).toBe(-maxScrollStep);
    expect(scrollStep({ pointer: top + height + 50, top, height })).toBe(maxScrollStep);
  });

  test("a short viewport keeps a still middle", () => {
    expect(scrollStep({ pointer: 90, top: 0, height: 180 })).toBe(0);
  });

  test("scrolling stays within the content", () => {
    expect(clampScroll({ y: -5, content: 900, viewport: 600 })).toBe(0);
    expect(clampScroll({ y: 150, content: 900, viewport: 600 })).toBe(150);
    expect(clampScroll({ y: 400, content: 900, viewport: 600 })).toBe(300);
    expect(clampScroll({ y: 40, content: 300, viewport: 600 })).toBe(0);
  });

  test("dragging with the basket in view can scroll back gradually but never further down", () => {
    const frame = {
      top: 0,
      height: 600,
      content: 300,
      translation: 0,
      startScroll: 150,
      scroll: 150,
      slots: stack([100, 100, 100]),
      from: 2,
    };
    expect(followFrame({ ...frame, pointer: 300 }).scrollTo).toBeUndefined();
    expect(followFrame({ ...frame, pointer: 600 }).scrollTo).toBeUndefined();
    expect(followFrame({ ...frame, pointer: 0 }).scrollTo).toBe(150 - maxScrollStep);
  });

  test("following scrolls only near an edge and counts scrolling as travel", () => {
    const slots = stack([62, 62, 62, 62]);
    const base = {
      top: 0,
      height: 600,
      content: 1200,
      translation: 40,
      startScroll: 100,
      slots,
      from: 1,
    };
    const middle = followFrame({ ...base, pointer: 300, scroll: 100 });
    expect(middle.scrollTo).toBeUndefined();
    expect(middle.offset).toBe(40);
    expect(middle.to).toBe(dropIndex({ slots, from: 1, offset: 40 }));
    const scrolled = followFrame({ ...base, pointer: 300, scroll: 160 });
    expect(scrolled.offset).toBe(100);
    expect(scrolled.to).toBe(dropIndex({ slots, from: 1, offset: 100 }));
    expect(followFrame({ ...base, pointer: 599, scroll: 100 }).scrollTo).toBeGreaterThan(100);
    expect(followFrame({ ...base, pointer: 1, scroll: 100 }).scrollTo).toBeLessThan(100);
    // At either end of the content there is nowhere further to scroll.
    expect(followFrame({ ...base, pointer: 1, scroll: 0 }).scrollTo).toBeUndefined();
    expect(followFrame({ ...base, pointer: 599, scroll: 600 }).scrollTo).toBeUndefined();
  });
});
