import * as Fn from "effect/Function";

/** Width of the delete action revealed behind a swiped row. */
export const actionWidth = 64;

/** Resting horizontal offsets: closed at 0 and open with the whole action shown. */
export const snapOffsets: readonly number[] = [0, actionWidth];

export type Swipe = "closed" | "open";

/** What the row must do after a gesture event, besides showing the new state. */
type SwipeCommand = "none" | "delete";

export type SwipeEvent =
  /** The native scroller reports its horizontal offset. */
  | { readonly kind: "scroll"; readonly offset: number }
  /** A tap lands on the row's content. */
  | { readonly kind: "tap" }
  /** Keyboard or screen reader focus reaches the delete action. */
  | { readonly kind: "focus" }
  /** Focus leaves the delete action. */
  | { readonly kind: "blur" }
  /** The delete action is pressed. */
  | { readonly kind: "press" };

export interface SwipeStep {
  readonly swipe: Swipe;
  readonly command: SwipeCommand;
  /** Where the scroller should move, when the event asks it to. */
  readonly scrollTo?: number;
}

/** A row counts as open once more than half of the action shows. */
export const swipeAt = (offset: number): Swipe => (offset > actionWidth / 2 ? "open" : "closed");

const closing: SwipeStep = { swipe: "closed", command: "none", scrollTo: 0 };

function transition(swipe: Swipe, event: SwipeEvent): SwipeStep {
  switch (event.kind) {
    case "scroll":
      return { swipe: swipeAt(event.offset), command: "none" };
    case "focus":
      return { swipe: "open", command: "none", scrollTo: actionWidth };
    case "tap":
    case "blur":
      return swipe === "open" ? closing : { swipe, command: "none" };
    case "press":
      return { swipe: "closed", command: "delete", scrollTo: 0 };
  }
}

/**
 * The row's gesture model. The platform scroller owns dragging, flinging and
 * snapping, so vertical scrolls, taps and holds keep their native handling.
 * An open row swallows the next content tap to close, so a tap meant to
 * dismiss the action never ticks or opens the item.
 */
export const step: {
  (event: SwipeEvent): (swipe: Swipe) => SwipeStep;
  (swipe: Swipe, event: SwipeEvent): SwipeStep;
} = Fn.dual(2, transition);
