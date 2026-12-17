import * as Arr from "effect/Array";

/** A measured row, relative to its siblings' container. */
export interface Slot {
  readonly y: number;
  readonly height: number;
}

/** Web layout events can omit position-only changes. Both lists stack rows without gaps. */
export function stackedSlots(measured: readonly (Slot | undefined)[]) {
  let y = 0;
  return Arr.map(measured, (slot) => {
    if (slot === undefined) return;
    const position = { y, height: slot.height };
    y += slot.height;
    return position;
  });
}

/**
 * Where a row dragged from `from` by `offset` points lands. It passes a
 * sibling once its center crosses the sibling's center.
 */
export function dropIndex({
  slots,
  from,
  offset,
}: {
  readonly slots: readonly (Slot | undefined)[];
  readonly from: number;
  readonly offset: number;
}) {
  "worklet";
  const dragged = slots[from];
  if (dragged === undefined) return from;
  const center = dragged.y + dragged.height / 2 + offset;
  let to = from;
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    const middle = slot === undefined ? center : slot.y + slot.height / 2;
    if (index < from && center < middle) to -= 1;
    if (index > from && center > middle) to += 1;
  }
  return to;
}

/** How far a sibling at `index` moves to make room while a row travels from `from` to `to`. */
export function shiftOf({
  index,
  from,
  to,
  height,
}: {
  readonly index: number;
  readonly from: number;
  readonly to: number;
  readonly height: number;
}): number {
  "worklet";
  if (from < index && index <= to) return -height;
  if (to <= index && index < from) return height;
  return 0;
}

/** Points from a viewport edge where a dragged row starts scrolling the list. */
export const edgeZone = 72;

/** The fastest auto-scroll, in points per frame, reached at the edge itself. */
export const maxScrollStep = 14;

/**
 * Per-frame scroll for a pointer at `pointer` in a viewport spanning `top`
 * to `top + height`. It grows linearly toward each edge and stays still in the middle.
 */
export function scrollStep({
  pointer,
  top,
  height,
}: {
  readonly pointer: number;
  readonly top: number;
  readonly height: number;
}): number {
  "worklet";
  const zone = Math.min(edgeZone, height / 3);
  const above = Math.max(0, pointer - top);
  const below = Math.max(0, top + height - pointer);
  if (above < zone) return -maxScrollStep * (1 - above / zone);
  if (below < zone) return maxScrollStep * (1 - below / zone);
  return 0;
}

/** Keeps a scroll offset within the content. */
export function clampScroll({
  y,
  content,
  viewport,
}: {
  readonly y: number;
  readonly content: number;
  readonly viewport: number;
}): number {
  "worklet";
  return Math.min(Math.max(0, content - viewport), Math.max(0, y));
}

/**
 * One frame of following a dragged row: where to scroll, if anywhere, how far
 * the row has travelled including scrolling so far, and where it would land.
 */
export function followFrame(frame: {
  readonly pointer: number;
  readonly top: number;
  readonly height: number;
  readonly scroll: number;
  readonly content: number;
  readonly translation: number;
  readonly startScroll: number;
  readonly slots: readonly (Slot | undefined)[];
  readonly from: number;
}) {
  "worklet";
  const step = scrollStep(frame);
  // A drag may start with the basket already partly visible.
  const content = Math.max(frame.content, frame.scroll + frame.height);
  const y = clampScroll({ y: frame.scroll + step, content, viewport: frame.height });
  const offset = frame.translation + frame.scroll - frame.startScroll;
  return {
    scrollTo: step === 0 || y === frame.scroll ? undefined : y,
    offset,
    to: dropIndex({ slots: frame.slots, from: frame.from, offset }),
  };
}
