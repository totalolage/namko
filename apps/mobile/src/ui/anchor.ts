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
  readonly purchases: readonly BoughtRow[];
}

export interface BoughtRow {
  readonly purchase: string;
  /** The key its unchecked row has or had. */
  readonly row: string;
}

type Slots = readonly (Slot | undefined)[];
/** Asks the UI thread, so it runs only when the answer matters. */
type Read = () => {
  readonly scroll: number;
  readonly slots: Slots;
  /** Heights of basket rows by the key of the unchecked row they came from. */
  readonly basket: ReadonlyMap<string, number>;
};

/** A row's height when none of its kind was measured. */
const usualRow = 62;
/** How much taller the highlighted last row is than the same row elsewhere. */
export const highlight = 16;

/**
 * The height a row has without the highlight, which the basket also gives it. The
 * highlight passes on when its row leaves, so it never counts.
 */
const plainHeight = (rows: readonly string[], slots: Slots) => (index: number) => {
  const height = slots[index]?.height ?? usualRow;
  return index === rows.length - 1 ? height - highlight : height;
};

/** Height the new purchases add to the basket. */
function basketGrowth(input: {
  readonly last: AnchorLayout;
  readonly next: AnchorLayout;
  readonly slots: Slots;
  readonly basket: ReadonlyMap<string, number>;
}) {
  const { last, next, slots, basket } = input;
  const known = new Set(Arr.map(last.purchases, ({ purchase }) => purchase));
  const added = Arr.filter(next.purchases, ({ purchase }) => !known.has(purchase));
  return Arr.reduce(added, 0, (sum, { row }) => {
    const index = last.rows.indexOf(row);
    const height = index < 0 ? basket.get(row) : plainHeight(last.rows, slots)(index);
    return sum + (height ?? usualRow);
  });
}

/**
 * Positions of the rows that left. None when rows were also added or renamed, since
 * the list did not simply shrink.
 */
function departed(before: readonly string[], after: readonly string[]) {
  const kept = new Set(after);
  const gone = Arr.flatMap(before, (key, index) => (kept.has(key) ? [] : [index]));
  return before.length - gone.length === after.length ? gone : [];
}

/** Heights of the rows that left with their center above the middle of the screen. */
const heightAbove = (gone: readonly Slot[], middle: number) =>
  Arr.reduce(gone, 0, (sum, { y, height }) => (y + height / 2 < middle ? sum + height : sum));

interface Change {
  readonly last: AnchorLayout;
  readonly gone: readonly Slot[];
  readonly scroll: number;
  /** Height the unchecked rows lose. */
  readonly shrinks: number;
  /** Height the basket gains above its earlier rows. */
  readonly grows: number;
}

const basketTop = (todo: number, viewport: number) => Math.max(todo, viewport);

/** The basket fills the screen, or its middle, and nothing the person sees has left. */
const readsBasket = ({ last, gone, scroll }: Change) =>
  (scroll >= last.todo || scroll + last.viewport / 2 >= basketTop(last.todo, last.viewport)) &&
  Arr.every(gone, ({ y, height }) => y + height <= scroll);

/**
 * Keeps basket rows in place. New purchases enter above them, while the unchecked
 * section above shrinks only down to the height of the screen.
 */
function besideBasket({ last, scroll, shrinks, grows }: Change) {
  const before = basketTop(last.todo, last.viewport);
  const after = basketTop(last.todo - shrinks, last.viewport);
  return scroll + after - before + grows;
}

const sameLayout = (left: AnchorLayout, right: AnchorLayout) =>
  left.todo === right.todo &&
  left.viewport === right.viewport &&
  left.purchases.length === right.purchases.length &&
  left.rows.length === right.rows.length &&
  Arr.every(left.rows, (key, index) => key === right.rows[index]);

/** Growth, an undo or a new trip shows the next row to pick again. */
const reanchors = (last: AnchorLayout, next: AnchorLayout) =>
  next.todo > last.todo || next.purchases.length < last.purchases.length;

/**
 * Native rounds offsets to whole pixels. While the list opens, its height settles in
 * steps and the offset can still read zero before the first scroll lands.
 */
const wasAtEdge = (scroll: number, last: AnchorLayout) =>
  scroll === 0 || scroll >= anchorOffset(last) - 1;

/** Where to scroll, and by how much when the move only makes up for a changed layout. */
interface Move {
  readonly y: number;
  readonly by?: number;
}

/**
 * The scroll that follows a render, if any. A row that leaves the upper half pulls
 * the rows above it down. One that leaves the lower half lets the rows below it move
 * up, which needs no scrolling. Someone reading the basket keeps it in place.
 */
function anchorMove({
  last,
  next,
  read,
}: {
  readonly last: AnchorLayout | null;
  readonly next: AnchorLayout;
  readonly read: Read;
}): Move | undefined {
  if (last === null || reanchors(last, next)) return { y: anchorOffset(next) };
  if (next.viewport < last.viewport || (last.viewport === 0 && next.viewport > 0)) {
    // A shorter screen keeps the next row at the edge only if it was there.
    return wasAtEdge(read().scroll, last) ? { y: anchorOffset(next) } : undefined;
  }
  // The finished view always starts at the top, with the basket below the fold.
  if (next.rows.length === 0 && last.rows.length > 0) return { y: 0 };
  const gone = departed(last.rows, next.rows);
  if (gone.length === 0 && next.purchases.length === last.purchases.length) return undefined;
  const { scroll, slots, basket } = read();
  return closeGap({
    last,
    gone: Arr.filter(
      Arr.map(gone, (index) => slots[index]),
      (slot) => slot !== undefined,
    ),
    scroll,
    shrinks: Arr.reduce(Arr.map(gone, plainHeight(last.rows, slots)), 0, (sum, row) => sum + row),
    grows: basketGrowth({ last, next, slots, basket }),
  });
}

function closeGap(change: Change): Move | undefined {
  const { last, gone, scroll } = change;
  const y = Math.max(
    0,
    readsBasket(change)
      ? besideBasket(change)
      : scroll - heightAbove(gone, scroll + last.viewport / 2),
  );
  return y === scroll ? undefined : { y, by: y - scroll };
}

export interface Anchored {
  readonly layout: AnchorLayout | null;
  /** The last place scrolled to, for any reason. */
  readonly target: { readonly y: number } | undefined;
  /** The last place scrolled to regardless of where the list was. */
  readonly offset: { readonly x: number; readonly y: number } | undefined;
  /** The sum of all moves that made up for a changed layout. */
  readonly shift: number;
}

export const unanchored: Anchored = {
  layout: null,
  target: undefined,
  offset: undefined,
  shift: 0,
};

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
  const { layout: last, offset, shift } = anchored;
  if (last !== null && sameLayout(last, next)) return anchored;
  const move = anchorMove({ last, next, read });
  if (move === undefined) return { ...anchored, layout: next };
  const target = { y: move.y };
  if (move.by !== undefined) return { layout: next, target, offset, shift: shift + move.by };
  // An unchanged prop does not scroll, so a repeated offset differs by less than a pixel.
  const y = offset?.y === move.y ? move.y + 0.01 : move.y;
  return { layout: next, target, offset: { x: 0, y }, shift };
}
