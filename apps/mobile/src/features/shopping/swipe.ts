import * as Fn from "effect/Function";

/** Width of the edit and remove actions revealed over the amount and the check. */
export const actionsWidth = 116;

/** A release faster than this, in points per second, settles in its direction. */
export const flingSpeed = 500;

export type Swipe = "closed" | "open";

/** What the row must do after a gesture event, besides showing the new state. */
type SwipeCommand = "none" | "tick" | "edit" | "delete";

export type SwipeEvent =
  /** The horizontal pan ends. Velocity is positive while revealing, so leftward. */
  | { readonly kind: "release"; readonly reveal: number; readonly velocity: number }
  /** A tap lands on the row's content. */
  | { readonly kind: "tap" }
  /** The pencil is pressed. */
  | { readonly kind: "edit" }
  /** The trash is pressed. */
  | { readonly kind: "delete" }
  /** The keyboard asks to show the actions. */
  | { readonly kind: "show" }
  /** The keyboard asks to hide the actions. */
  | { readonly kind: "hide" };

export interface SwipeStep {
  readonly swipe: Swipe;
  readonly command: SwipeCommand;
}

/** How far the actions show after a pan that started at `start` moved by `translation`. */
export function revealAt(pan: { readonly start: number; readonly translation: number }): number {
  "worklet";
  return Math.min(actionsWidth, Math.max(0, pan.start - pan.translation));
}

/** A fling settles in its direction. A slow release opens once more than half shows. */
export function settle({
  reveal,
  velocity,
}: {
  readonly reveal: number;
  readonly velocity: number;
}): Swipe {
  "worklet";
  if (velocity > flingSpeed) return "open";
  if (velocity < -flingSpeed) return "closed";
  return reveal > actionsWidth / 2 ? "open" : "closed";
}

/** The reveal a row rests at. */
export function restingReveal(swipe: Swipe): number {
  "worklet";
  return swipe === "open" ? actionsWidth : 0;
}

function transition(swipe: Swipe, event: SwipeEvent): SwipeStep {
  switch (event.kind) {
    case "release":
      return { swipe: settle(event), command: "none" };
    case "show":
      return { swipe: "open", command: "none" };
    case "hide":
      return { swipe: "closed", command: "none" };
    case "tap":
      return { swipe: "closed", command: swipe === "open" ? "none" : "tick" };
    case "edit":
    case "delete":
      return { swipe: "closed", command: event.kind };
  }
}

/**
 * The row's reveal model. A tap ticks a closed row and only closes an open one,
 * so revealed actions never tick. Each action closes the row and fires once.
 */
export const step: {
  (event: SwipeEvent): (swipe: Swipe) => SwipeStep;
  (swipe: Swipe, event: SwipeEvent): SwipeStep;
} = Fn.dual(2, transition);

/** What a key does on a focused row: show or hide its actions, or keep its default. */
export type KeyIntent = "show" | "hide" | "press" | "none";

/**
 * Arrow left shows the actions, as a swipe left would; arrow right or Escape
 * hides them. Enter and Space press the row through the gesture handler, so
 * they only stop the browser from scrolling.
 */
export function keyIntent(key: string): KeyIntent {
  if (key === "ArrowLeft") return "show";
  if (key === "ArrowRight" || key === "Escape") return "hide";
  return key === "Enter" || key === " " ? "press" : "none";
}
