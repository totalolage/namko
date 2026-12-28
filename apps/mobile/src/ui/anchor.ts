import * as Arr from "effect/Array";
import type { Slot } from "./reorder";

/**
 * Minimum height for the first section so the basket or history starts below the fold
 * even before the scroll viewport is measured, then hugs the fold once it is.
 */
export const foldMinHeight = (layout: {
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

/** Decide once per gesture. A rounded offset at the edge can be a pixel short. */
export function basketStop({ start, edge }: { readonly start: number; readonly edge: number }) {
  "worklet";
  return start < edge - 1 ? edge : undefined;
}

export interface AnchorLayout {
  readonly todo: number;
  readonly viewport: number;
  /** Unchecked row keys, top to bottom. */
  readonly rows: readonly string[];
  readonly purchaseCount: number;
  /** Height of the whole list, basket included, as last measured. */
  readonly content: number;
}

type Slots = readonly (Slot | undefined)[];
/** Asks the UI thread, so it runs only when the answer matters. */
type Read = () => { readonly scroll: number; readonly slots: Slots };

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
}

/** The basket fills the screen, or its middle, and nothing the person sees has left. */
const readsBasket = ({ last, gone, scroll }: Change) =>
  (scroll >= last.todo || scroll + last.viewport / 2 >= Math.max(last.todo, last.viewport)) &&
  Arr.every(gone, ({ y, height }) => y + height <= scroll);

const sameRows = (left: AnchorLayout, right: AnchorLayout) =>
  left.purchaseCount === right.purchaseCount &&
  left.rows.length === right.rows.length &&
  Arr.every(left.rows, (key, index) => key === right.rows[index]);

const sameLayout = (left: AnchorLayout, right: AnchorLayout) =>
  left.todo === right.todo &&
  left.viewport === right.viewport &&
  left.content === right.content &&
  sameRows(left, right);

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
 * `to` scrolls there from anywhere. `by` makes up for rows that left above. `beside`
 * keeps the basket's rows in place, at their distance from the end of the list.
 */
type Move =
  | { readonly kind: "to"; readonly y: number }
  | { readonly kind: "by"; readonly scroll: number; readonly by: number }
  | { readonly kind: "beside"; readonly scroll: number };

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
  if (last === null || reanchors(last, next)) return { kind: "to", y: anchorOffset(next) };
  if (next.viewport < last.viewport || (last.viewport === 0 && next.viewport > 0)) {
    // A shorter screen keeps the next row at the edge only if it was there.
    return wasAtEdge(read().scroll, last) ? { kind: "to", y: anchorOffset(next) } : undefined;
  }
  // The finished view always starts at the top, with the basket below the fold.
  if (next.rows.length === 0 && last.rows.length > 0) return { kind: "to", y: 0 };
  const gone = departed(last.rows, next.rows);
  if (gone.length === 0 && next.purchaseCount === last.purchaseCount) return undefined;
  const { scroll, slots } = read();
  return closeGap({
    last,
    gone: Arr.filter(
      Arr.map(gone, (index) => slots[index]),
      (slot) => slot !== undefined,
    ),
    scroll,
  });
}

function closeGap(change: Change): Move | undefined {
  const { last, gone, scroll } = change;
  if (readsBasket(change)) return { kind: "beside", scroll };
  // The list cannot scroll above its top.
  const by = -Math.min(scroll, heightAbove(gone, scroll + last.viewport / 2));
  return by === 0 ? undefined : { kind: "by", scroll, by };
}

/**
 * A point in the list that native scrolls along with. It stays `top` from the start
 * or, with `content`, from where it was when the list had that height, at a fixed
 * distance from the end.
 */
interface Mark {
  readonly top: number;
  readonly content?: number;
}

/** Counts from the start again once the list's new height is known. The mark stays put. */
function settle(mark: Mark, last: AnchorLayout | null, next: AnchorLayout): Mark {
  if (mark.content === undefined) return mark;
  if (next.content !== mark.content) return { top: mark.top + next.content - mark.content };
  return last !== null && sameRows(last, next) ? mark : { top: mark.top };
}

export interface Anchored {
  readonly layout: AnchorLayout | null;
  readonly move: Move | undefined;
  /** The last place scrolled to regardless of where the list was. */
  readonly offset: { readonly x: number; readonly y: number } | undefined;
  readonly mark: Mark;
}

export const unanchored: Anchored = {
  layout: null,
  move: undefined,
  offset: undefined,
  mark: { top: 0 },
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
  const { layout: last, offset } = anchored;
  if (last !== null && sameLayout(last, next)) return anchored;
  const move = anchorMove({ last, next, read });
  const mark = settle(anchored.mark, last, next);
  switch (move?.kind) {
    case undefined:
      return { ...anchored, layout: next, mark };
    case "by":
      return { layout: next, move, offset, mark: { top: mark.top + move.by } };
    case "beside":
      return { layout: next, move, offset, mark: { top: mark.top, content: next.content } };
    case "to": {
      // An unchanged prop does not scroll, so a repeated offset differs by less than a pixel.
      const y = offset?.y === move.y ? move.y + 0.01 : move.y;
      return { layout: next, move, offset: { x: 0, y }, mark };
    }
  }
}

/** Where a move ends once the list has its new height, for a platform that scrolls itself. */
export function moveTarget({
  move,
  mark,
  height,
}: {
  readonly move: Move;
  readonly mark: Mark;
  readonly height: number | undefined;
}) {
  if (move.kind === "to") return move.y;
  if (move.kind === "by") return move.scroll + move.by;
  const { content } = mark;
  return height === undefined || content === undefined
    ? move.scroll
    : move.scroll + height - content;
}
