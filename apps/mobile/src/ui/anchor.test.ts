import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import {
  type AnchorLayout,
  anchor,
  anchorOffset,
  highlight,
  todoMinHeight,
  unanchored,
} from "./anchor";

describe("anchored list layout", () => {
  test("keeps short lists at the top and anchors long lists to the bottom", () => {
    expect(anchorOffset({ todo: 1200, viewport: 700 })).toBe(500);
    expect(anchorOffset({ todo: 700, viewport: 700 })).toBe(0);
    expect(anchorOffset({ todo: 300, viewport: 700 })).toBe(0);
    expect(anchorOffset({ todo: 0, viewport: 700 })).toBe(0);
  });

  test("stays at the top before the viewport is measured", () => {
    expect(anchorOffset({ todo: 0, viewport: 0 })).toBe(0);
    expect(anchorOffset({ todo: 300, viewport: 0 })).toBe(0);
    expect(anchorOffset({ todo: 1200, viewport: 0 })).toBe(0);
    expect(anchorOffset({ todo: 500, viewport: -10 })).toBe(0);
  });

  test("falls back to window height before viewport measurement and tightens after", () => {
    expect(todoMinHeight({ viewport: 0, windowHeight: 844 })).toBe(844);
    expect(todoMinHeight({ viewport: 560, windowHeight: 844 })).toBe(560);
    expect(todoMinHeight({ viewport: -1, windowHeight: 844 })).toBe(844);
    expect(todoMinHeight({ viewport: 0, windowHeight: 0 })).toBe(0);
    expect(todoMinHeight({ viewport: 0, windowHeight: -10 })).toBe(0);
  });

  test("keeps the basket below the fold across every measurement phase and list length", () => {
    const windowHeight = 844;
    const actualViewport = 560;
    for (const todo of [0, 180, 560, 700, 1200]) {
      const phases = [
        { viewport: 0, measuredTodo: 0, expectedOffset: 0 },
        { viewport: 0, measuredTodo: todo, expectedOffset: 0 },
        { viewport: actualViewport, measuredTodo: 0, expectedOffset: 0 },
        {
          viewport: actualViewport,
          measuredTodo: todo,
          expectedOffset: Math.max(0, todo - actualViewport),
        },
      ] as const;
      for (const phase of phases) {
        const minHeight = todoMinHeight({ viewport: phase.viewport, windowHeight });
        const offset = anchorOffset({ todo: phase.measuredTodo, viewport: phase.viewport });
        const basketTop = Math.max(todo, minHeight);
        expect(offset).toBe(phase.expectedOffset);
        expect(basketTop).toBeGreaterThanOrEqual(offset + actualViewport);
      }
      const settledMin = todoMinHeight({ viewport: actualViewport, windowHeight });
      const settledOffset = anchorOffset({ todo, viewport: actualViewport });
      expect(Math.max(todo, settledMin)).toBe(settledOffset + actualViewport);
      expect(settledOffset).toBe(Math.max(0, todo - actualViewport));
    }
  });
});

describe("scroll after the list changes", () => {
  const height = 60;
  const keys = Arr.makeBy(20, (index) => `row-${index}`);
  const slots = Arr.map(keys, (_, index) => ({ y: index * height, height }));
  const basket = new Map<string, number>();
  const bought = (count: number, row = "row-0") =>
    Arr.map(keys.slice(0, count), (_, index) => ({ purchase: `purchase-${index}`, row }));
  const base: AnchorLayout = { todo: 1200, viewport: 600, rows: keys, purchases: [] };
  const without = (...gone: readonly number[]): AnchorLayout => ({
    ...base,
    rows: Arr.filter(keys, (_, index) => !gone.includes(index)),
    purchases: bought(gone.length),
  });
  const move = (next: AnchorLayout, scroll: number, last: AnchorLayout | null = base) =>
    anchor({
      anchored: { ...unanchored, layout: last },
      next,
      read: () => ({ scroll, slots, basket }),
    }).target?.y;

  test("moves only the rows between a ticked row and the nearer edge, wherever it is", () => {
    for (const scroll of [60, 300, 330, 600]) {
      for (const index of keys.keys()) {
        const offset = move(without(index), scroll) ?? scroll;
        const upper = index * height + height / 2 < scroll + base.viewport / 2;
        const shift = (row: number) =>
          (row > index ? row - 1 : row) * height - offset - (row * height - scroll);
        for (const row of keys.keys()) {
          if (row === index) continue;
          const expected = upper ? (row < index ? height : 0) : row > index ? -height : 0;
          expect(shift(row)).toBe(expected);
        }
      }
    }
  });

  test("adds up several ticks and stops at the top", () => {
    expect(move(without(0, 5, 6, 19), 300)).toBe(120);
    expect(move(without(1), 20)).toBe(0);
  });

  test("keeps the basket in place when a row above the screen is bought", () => {
    // Long list: the unchecked rows give up what the basket gains.
    expect(move(without(2), 1400)).toBeUndefined();
    // The basket covers the middle, although some unchecked rows still show.
    expect(move(without(2), 910)).toBeUndefined();
    expect(move(without(2), 890)).toBe(830);
    // Deleted instead of bought.
    expect(move({ ...without(2), purchases: [] }, 1400)).toBe(1340);
    // Bought again by someone else, so only the basket grows.
    expect(move({ ...base, purchases: bought(1) }, 1400)).toBe(1460);
    expect(move({ ...base, purchases: bought(1) }, 300)).toBeUndefined();
  });

  test("keeps the basket in place below a list shorter than the screen", () => {
    const short = (count: number, purchaseCount: number, todo = count * height) => ({
      ...base,
      rows: keys.slice(20 - count),
      todo,
      purchases: bought(purchaseCount, `row-${19 - count}`),
    });
    // The section keeps the height of the screen, so the basket only grows.
    expect(move(short(5, 1, 360), 400, short(6, 0))).toBe(460);
    // The section shrinks by part of a row, down to the height of the screen.
    expect(move(short(10, 1, 630), 700, short(11, 0, 630))).toBe(730);
    // The one row left is the taller, highlighted one. A basket row is not.
    expect(move(short(1, 2, 90), 400, short(1, 1, 90))).toBe(462);
    // A ticked row on screen follows the half it was in.
    expect(move(short(5, 1, 360), 30, short(6, 0))).toBe(0);
  });

  test("keeps the basket in place whatever the heights of the rows around it", () => {
    const tall = 109;
    const heights = [tall, height, tall, height + highlight];
    const uneven = Arr.map(heights, (each, index) => ({
      y: Arr.reduce(heights.slice(0, index), 0, (sum, above) => sum + above),
      height: each,
    }));
    const rows = ["a", "b", "c", "d"];
    const measured = new Map([["old", tall]]);
    const buy = (row: string, viewport: number) => {
      const last = { todo: 370, viewport, rows, purchases: [{ purchase: "1", row: "old" }] };
      return anchor({
        anchored: { ...unanchored, layout: last },
        next: {
          ...last,
          rows: Arr.filter(rows, (key) => key !== row),
          purchases: [{ purchase: "2", row }, ...last.purchases],
        },
        read: () => ({ scroll: 700, slots: uneven, basket: measured }),
      }).shift;
    };
    // Below a full screen the basket only grows, by the height of the row it gains.
    expect(Arr.map([...rows, "old"], (row) => buy(row, 600))).toEqual([109, 60, 109, 60, 109]);
    // On a longer list the row gives up what the basket gains, unless it was bought before.
    expect(Arr.map([...rows, "old"], (row) => buy(row, 100))).toEqual([0, 0, 0, 0, 109]);
  });

  test("starts the finished view at the top", () => {
    expect(move({ ...base, rows: [], purchases: bought(20) }, 16)).toBe(0);
  });

  test("stays put when nothing left or a row was renamed", () => {
    expect(move(base, 300)).toBeUndefined();
    expect(move({ ...base, todo: 1140 }, 600)).toBeUndefined();
    expect(move({ ...base, rows: ["other", ...keys.slice(2)] }, 300)).toBeUndefined();
  });

  test("shows the next row on opening, growth and undo", () => {
    expect(move(base, 0, null)).toBe(600);
    expect(move(base, 0, { ...base, viewport: 0 })).toBe(600);
    expect(move({ ...base, todo: 1260 }, 100)).toBe(660);
    expect(move(base, 100, without(3))).toBe(600);
  });

  test("keeps its state until something that can move the list changes", () => {
    const read = () => ({ scroll: 0, slots, basket });
    const anchored = anchor({ anchored: unanchored, next: base, read });
    const change = (next: AnchorLayout) => anchor({ anchored, next, read });
    expect(change({ ...base, rows: [...keys] })).toBe(anchored);
    for (const next of [
      { ...base, rows: ["other", ...keys.slice(1)] },
      { ...base, purchases: bought(1) },
      { ...base, todo: 1 },
      { ...base, viewport: 700 },
    ]) {
      expect(change(next)).toEqual({ ...anchored, layout: next });
    }
  });

  test("changes a repeated offset by less than a pixel so native scrolls again", () => {
    const read = () => ({ scroll: 0, slots, basket });
    const anchored = anchor({
      anchored: { ...unanchored, layout: without(3), offset: { x: 0, y: 600 } },
      next: base,
      read,
    });
    expect(anchored.offset?.y).toBeCloseTo(600, 1);
    expect(anchored.offset?.y).not.toBe(600);
  });

  test("adds up moves that make up for a changed layout, apart from the fixed offset", () => {
    const opened = anchor({
      anchored: unanchored,
      next: base,
      read: () => ({ scroll: 0, slots, basket }),
    });
    const read = () => ({ scroll: 300, slots, basket });
    const once = anchor({ anchored: opened, next: without(6), read });
    const twice = anchor({ anchored: { ...once, layout: base }, next: without(7), read });
    expect([opened.shift, once.shift, twice.shift]).toEqual([0, -60, -120]);
    expect(twice.offset).toBe(opened.offset);
  });

  test("follows a shorter screen only from the bottom", () => {
    expect(move({ ...base, viewport: 540 }, 600)).toBe(660);
    expect(move({ ...base, viewport: 540 }, 300)).toBeUndefined();
  });

  test("stays at the bottom while the opening layout settles", () => {
    // Rounded down by native, then not applied yet.
    expect(move({ ...base, viewport: 540 }, 599.4)).toBe(660);
    expect(move({ ...base, viewport: 540 }, 0)).toBe(660);
  });
});
