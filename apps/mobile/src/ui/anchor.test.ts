import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import {
  type Anchored,
  type AnchorLayout,
  anchor,
  anchorOffset,
  basketStop,
  moveTarget,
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

  test("only a gesture starting above the last row stops before the basket", () => {
    const edge = anchorOffset({ todo: 1200.4, viewport: 700 });
    expect(basketStop({ start: 0, edge })).toBe(edge);
    expect(basketStop({ start: 499, edge })).toBe(edge);
    expect(basketStop({ start: 500, edge })).toBeUndefined();
    expect(basketStop({ start: edge, edge })).toBeUndefined();
    expect(basketStop({ start: 550, edge })).toBeUndefined();
    expect(basketStop({ start: 0, edge: 0 })).toBeUndefined();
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
  const base: AnchorLayout = {
    todo: 1200,
    viewport: 600,
    rows: keys,
    purchaseCount: 0,
    content: 2000,
  };
  const without = (...gone: readonly number[]): AnchorLayout => ({
    ...base,
    rows: Arr.filter(keys, (_, index) => !gone.includes(index)),
    purchaseCount: gone.length,
  });
  const change = (next: AnchorLayout, scroll: number, last: AnchorLayout | null = base) =>
    anchor({ anchored: { ...unanchored, layout: last }, next, read: () => ({ scroll, slots }) });
  /** Where the list ends up, or "beside" when it follows the basket. */
  const move = (next: AnchorLayout, scroll: number, last: AnchorLayout | null = base) => {
    const { move: made } = change(next, scroll, last);
    if (made === undefined || made.kind === "beside") return made?.kind;
    return made.kind === "to" ? made.y : made.scroll + made.by;
  };

  test("moves only the rows between a ticked row and the nearer edge, wherever it is", () => {
    for (const scroll of [60, 300, 330, 600]) {
      for (const index of keys.keys()) {
        const offset = Number(move(without(index), scroll) ?? scroll);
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

  test("follows the basket when a row above the screen is bought or deleted", () => {
    const again = { ...base, purchaseCount: 1 };
    expect(move(without(2), 1400)).toBe("beside");
    expect(move({ ...without(2), purchaseCount: 0 }, 1400)).toBe("beside");
    expect(move(again, 1400)).toBe("beside");
    // The basket covers the middle, although some unchecked rows still show.
    expect(move(without(2), 910)).toBe("beside");
    expect(move(without(2), 890)).toBe(830);
    expect(move(again, 300)).toBeUndefined();
    // A ticked row on screen follows the half it was in.
    const short = { ...base, todo: 360, rows: keys.slice(0, 6) };
    expect(move({ ...short, rows: keys.slice(1, 6) }, 400, short)).toBe("beside");
    expect(move({ ...short, rows: keys.slice(1, 6) }, 30, short)).toBe(0);
  });

  test("ends a move by the real change in height when the basket is in view", () => {
    const beside = { kind: "beside", scroll: 1400 } as const;
    const mark = { top: 0, content: 2000 };
    expect(moveTarget({ move: beside, mark, height: 2047 })).toBe(1447);
    expect(moveTarget({ move: beside, mark, height: undefined })).toBe(1400);
    expect(moveTarget({ move: { kind: "to", y: 7 }, mark, height: 2047 })).toBe(7);
    expect(moveTarget({ move: { kind: "by", scroll: 90, by: -60 }, mark, height: 2047 })).toBe(30);
  });

  test("holds the mark at its distance from the end until the new height is known", () => {
    const read = () => ({ scroll: 1400, slots });
    const step = (anchored: Anchored, next: AnchorLayout) => anchor({ anchored, next, read });
    const start: Anchored = { ...unanchored, layout: base, mark: { top: 5 } };
    const bought = step(start, without(2));
    expect(bought.mark).toEqual({ top: 5, content: 2000 });
    // The next purchase comes before the first is measured.
    const twice = step(bought, without(2, 3));
    expect(twice.mark).toEqual({ top: 5, content: 2000 });
    // The unchecked rows report first, which says nothing about the whole list.
    const partly = step(twice, { ...without(2, 3), todo: 1080 });
    expect(partly.mark).toEqual({ top: 5, content: 2000 });
    const measured = step(partly, { ...without(2, 3), todo: 1080, content: 2047 });
    expect(measured.mark).toEqual({ top: 52 });
    // When the height came out the same, the next change counts from the start again.
    const other = anchor({
      anchored: bought,
      next: without(2, 6),
      read: () => ({ scroll: 300, slots }),
    });
    expect(other.mark).toEqual({ top: -55 });
  });

  test("starts the finished view at the top", () => {
    expect(move({ ...base, rows: [], purchaseCount: 20 }, 16)).toBe(0);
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
    const read = () => ({ scroll: 0, slots });
    const anchored = anchor({ anchored: unanchored, next: base, read });
    const step = (next: AnchorLayout) => anchor({ anchored, next, read });
    expect(step({ ...base, rows: [...keys] })).toBe(anchored);
    for (const next of [
      { ...base, rows: ["other", ...keys.slice(1)] },
      { ...base, purchaseCount: 1 },
      { ...base, todo: 1 },
      { ...base, viewport: 700 },
    ]) {
      expect(step(next)).toEqual({ ...anchored, layout: next });
    }
  });

  test("changes a repeated offset by less than a pixel so native scrolls again", () => {
    const read = () => ({ scroll: 0, slots });
    const anchored = anchor({
      anchored: { ...unanchored, layout: without(3), offset: { x: 0, y: 600 } },
      next: base,
      read,
    });
    expect(anchored.offset?.y).toBeCloseTo(600, 1);
    expect(anchored.offset?.y).not.toBe(600);
  });

  test("adds up moves that make up for a changed layout, apart from the fixed offset", () => {
    const opened = anchor({ anchored: unanchored, next: base, read: () => ({ scroll: 0, slots }) });
    const read = () => ({ scroll: 300, slots });
    const once = anchor({ anchored: opened, next: without(6), read });
    const twice = anchor({ anchored: { ...once, layout: base }, next: without(7), read });
    expect([opened.mark, once.mark, twice.mark]).toEqual([{ top: 0 }, { top: -60 }, { top: -120 }]);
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
