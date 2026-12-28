/** A stationary press this long arms the row for dragging. */
export const armAfter = 250;

/** A stationary press at least this long opens sizes, on release only. */
export const holdToOpen = 500;

/** Movement beyond this many points lifts an armed row and cancels a hold. */
export const liftSlop = 10;

/**
 * Horizontal breathing room on rows whose leading photo and trailing amount sit at the edges.
 * The outer card expands outward by the same amount so resting rows stay aligned with the page.
 */
export const rowInset = 10;

/** True once a press has moved far enough to count as a drag. */
export function movedBeyondSlop(travel: { readonly x: number; readonly y: number }): boolean {
  "worklet";
  return travel.x * travel.x + travel.y * travel.y > liftSlop * liftSlop;
}

const liftedShadow = "0 6px 18px rgba(24,55,36,0.19)";

// Reanimated drops "none" from native updates, which leaves the lifted shadow on the row.
// An empty list clears it. Sharing one list keeps unchanged styles equal between frames.
const noShadow = [] as const;

/** Only a lifted row casts a shadow. */
export function shadowOf(lifted: boolean) {
  "worklet";
  return lifted ? liftedShadow : noShadow;
}

/** What the row does once an armed press ends. Every outcome but a move settles the rows. */
export type Release = "move" | "open" | "settle";

/**
 * What ending an armed press does. An aborted press does nothing. A lifted row
 * moves when it lands elsewhere and never opens, even dropped back at its
 * origin. Only a stationary hold of at least `holdToOpen` opens sizes. Ticks
 * come from the tap gesture alone.
 */
export function releaseOf(press: {
  readonly canceled: boolean;
  readonly lifted: boolean;
  /** The press outlasted `holdToOpen` without moving. */
  readonly held: boolean;
  readonly from: number;
  readonly to: number;
}): Release {
  "worklet";
  if (press.canceled) return "settle";
  if (press.lifted) return press.to === press.from ? "settle" : "move";
  return press.held ? "open" : "settle";
}
