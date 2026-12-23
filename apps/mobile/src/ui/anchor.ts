import * as Arr from "effect/Array";
import type { Slot } from "./reorder";

/**
 * Minimum height for the unchecked section so the basket starts below the fold
 * even before the scroll viewport is measured, then hugs the fold once it is.
 */
export const todoMinHeight = (layout: {
  readonly viewport: number;
  readonly windowHeight: number;
}) => (layout.viewport > 0 ? layout.viewport : Math.max(0, layout.windowHeight));

/**
 * Scroll offset for unchecked rows laid out from the top. Rows that fit start at
 * the top with no space above them. Taller rows scroll so the last one, the next
 * to pick, sits at the bottom edge. Only the unchecked rows count, never the basket,
 * and an unmeasured viewport stays at the top instead of scrolling past the list.
 */
export const anchorOffset = (layout: { readonly todo: number; readonly viewport: number }) =>
  layout.viewport <= 0 ? 0 : Math.max(0, layout.todo - layout.viewport);

export interface AnchorLayout {
  readonly todo: number;
  readonly viewport: number;
  /** Unchecked row keys, top to bottom. */
  readonly rows: readonly string[];
  readonly purchaseCount: number;
}

type Slots = readonly (Slot | undefined)[];
/** Asks the UI thread, so it runs only when the answer matters. */
type Read = () => { readonly scroll: number; readonly slots: Slots };

/**
 * Height of the rows that left with their center above the middle of the screen.
 * Scrolling back by it keeps every row below them in place. Zero when rows were
 * also added or renamed, since the list did not simply shrink.
 */
function removedAbove(input: {
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly slots: Slots;
  readonly middle: number;
}) {
  const kept = new Set(input.after);
  const removed = Arr.filter(
    Arr.map(input.before, (key, index) => ({ key, slot: input.slots[index] })),
    ({ key }) => !kept.has(key),
  );
  if (input.before.length - removed.length !== input.after.length) return 0;
  return Arr.reduce(removed, 0, (sum, { slot }) =>
    slot !== undefined && slot.y + slot.height / 2 < input.middle ? sum + slot.height : sum,
  );
}

const sameLayout = (left: AnchorLayout, right: AnchorLayout) =>
  left.todo === right.todo &&
  left.viewport === right.viewport &&
  left.purchaseCount === right.purchaseCount &&
  left.rows.length === right.rows.length &&
  Arr.every(left.rows, (key, index) => key === right.rows[index]);

/** Growth, an undo or a new trip shows the next row to pick again. */
const reanchors = (last: AnchorLayout, next: AnchorLayout) =>
  next.todo > last.todo || next.purchaseCount < last.purchaseCount;

/**
 * Native rounds offsets to whole pixels. While the list opens, its height settles in
 * steps and the offset can still read zero before the first scroll lands.
 */
const wasAtEdge = (scroll: number, last: AnchorLayout) =>
  scroll === 0 || scroll >= anchorOffset(last) - 1;

/**
 * The offset to scroll to after a render, if any. A row that leaves the upper half
 * pulls the rows above it down. One that leaves the lower half lets the rows below
 * it move up, which needs no scrolling.
 */
function anchorMove({
  last,
  next,
  read,
}: {
  readonly last: AnchorLayout | null;
  readonly next: AnchorLayout;
  readonly read: Read;
}): number | undefined {
  if (last === null || reanchors(last, next)) return anchorOffset(next);
  if (next.viewport < last.viewport || (last.viewport === 0 && next.viewport > 0)) {
    // A shorter screen keeps the next row at the edge only if it was there.
    return wasAtEdge(read().scroll, last) ? anchorOffset(next) : undefined;
  }
  if (next.rows.length >= last.rows.length) return undefined;
  // The finished view always starts at the top, with the basket below the fold.
  if (next.rows.length === 0) return 0;
  const { scroll, slots } = read();
  const above = removedAbove({
    before: last.rows,
    after: next.rows,
    slots,
    middle: scroll + last.viewport / 2,
  });
  return above === 0 ? undefined : Math.max(0, scroll - above);
}

export interface Anchored {
  readonly layout: AnchorLayout | null;
  /** The last offset scrolled to. */
  readonly offset: { readonly x: number; readonly y: number } | undefined;
}

export const unanchored: Anchored = { layout: null, offset: undefined };

/** The same value back means the list did not change. */
export function anchor({
  anchored,
  next,
  read,
}: {
  readonly anchored: Anchored;
  readonly next: AnchorLayout;
  readonly read: Read;
}): Anchored {
  const { layout: last, offset } = anchored;
  if (last !== null && sameLayout(last, next)) return anchored;
  const y = anchorMove({ last, next, read });
  if (y === undefined) return { layout: next, offset };
  // An unchanged prop does not scroll, so a repeated offset differs by less than a pixel.
  return { layout: next, offset: { x: 0, y: offset?.y === y ? y + 0.01 : y } };
}
