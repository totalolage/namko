import { type Curve, curves, type Timing, timing } from "./motion";
import { hasRail } from "./navigation";

/** Phones get a draggable bottom drawer; unfolded screens, which show the rail, a dialog. */
export type SheetLayout = "drawer" | "dialog";

export const sheetLayout = (width: number): SheetLayout => (hasRail(width) ? "dialog" : "drawer");

/** Gorhom 5.2 ignores a zero snap position on resize. Keep the drawer below the safe top. */
export const drawerHeightLimit = ({ height, top }: { height: number; top: number }) =>
  Math.max(0, Math.min(height * 0.85, height - top - 1));

export type SheetPhase = "enter" | "exit";

const phaseCurves: Readonly<Record<SheetPhase, Curve>> = {
  enter: curves.out,
  exit: curves.exit,
};

const panel: Readonly<Record<SheetLayout, Readonly<Record<SheetPhase, number>>>> = {
  drawer: { enter: 180, exit: 120 },
  dialog: { enter: 110, exit: 90 },
};

const scrim: Readonly<Record<SheetPhase, number>> = { enter: 110, exit: 90 };

/**
 * The panel and its stationary scrim animate concurrently with their own durations. Only the
 * drawer slides; the dialog subtly scales and fades while every scrim fades. Reduced motion makes
 * both instant.
 */
export const sheetMotion = (input: {
  readonly layout: SheetLayout;
  readonly phase: SheetPhase;
  readonly reduced: boolean;
}): { readonly panel: Timing; readonly scrim: Timing } => {
  const curve = phaseCurves[input.phase];
  return {
    panel: timing({ duration: panel[input.layout][input.phase], curve, reduced: input.reduced }),
    scrim: timing({ duration: scrim[input.phase], curve, reduced: input.reduced }),
  };
};

/**
 * When a dismissed sheet closes even if its exit animation never reports back, such as when it
 * is interrupted or the drawer has not measured its content yet.
 */
export const closeDeadline = (exit: Timing) => exit.duration + 250;

/** Android can initially measure an unfolded modal at the folded window width. */
export function dialogEntrance(input: {
  readonly android: boolean;
  readonly shown: boolean;
  readonly width: number;
  readonly windowWidth: number;
}) {
  if (input.shown) return "wait";
  if (!input.android) return "show";
  if (input.width <= 0) return "wait";
  return input.width >= input.windowWidth - 1 ? "show" : "defer";
}
