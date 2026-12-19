import {
  computePosition,
  flip,
  hide,
  type Platform,
  type Rect,
  shift,
  size,
  offset as spacing,
} from "@floating-ui/core";
import * as Str from "effect/String";

/** A box in the floating host's coordinates. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type Placement =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "below" | "above";
      readonly left: number;
      readonly width: number;
      readonly minWidth: number;
      readonly maxWidth: number;
      /** Distance from the host's top edge (below) or bottom edge (above). */
      readonly edge: number;
      readonly maxHeight: number;
    };

/** Space between the anchor and the list. */
export const floatingGap = 4;
/** Space kept clear at the visible area's edges. */
export const floatingMargin = 8;

export interface PlaceInput {
  readonly anchor: Box;
  /** The host's size. */
  readonly host: { readonly width: number; readonly height: number };
  /** The lowest visible row in host coordinates, above an on-screen keyboard. */
  readonly visibleBottom: number;
  /** The list's natural height, capped at the tallest it may grow. */
  readonly height: number;
  /** The list's natural width, so it may outgrow a narrow anchor up to the host's edges. */
  readonly width?: number;
}

/**
 * A Floating UI platform over rectangles measured beforehand. React Native has no DOM to query,
 * so the host, anchor and list are measured once per update and handed in as plain boxes.
 */
const measured = (input: PlaceInput, width: number): Platform => {
  const visible = Math.max(0, Math.min(input.host.height, input.visibleBottom));
  return {
    getElementRects: () => ({
      reference: { ...input.anchor },
      floating: { x: 0, y: 0, width, height: input.height },
    }),
    getClippingRect: (): Rect => ({ x: 0, y: 0, width: input.host.width, height: visible }),
    getDimensions: () => ({ width, height: input.height }),
  };
};

/**
 * Places a list under its anchor with Floating UI: it flips above when the keyboard or the
 * window edge leaves too little room below, shifts inside the edges, caps its height to the room
 * left, and hides once the anchor scrolls out of the visible area.
 */
export function placeFloating(input: PlaceInput): Promise<Placement> {
  const maxWidth = Math.max(0, input.host.width - 2 * floatingMargin);
  const minWidth = Math.min(input.anchor.width, maxWidth);
  const width = Math.min(maxWidth, Math.max(input.anchor.width, input.width ?? 0));
  let maxHeight = 0;
  return computePosition(
    {},
    {},
    {
      platform: measured(input, width),
      placement: "bottom-start",
      middleware: [
        spacing(floatingGap),
        flip({ padding: floatingMargin, crossAxis: false, fallbackStrategy: "bestFit" }),
        shift({ padding: floatingMargin }),
        size({
          padding: floatingMargin,
          apply: ({ availableHeight }) => {
            maxHeight = Math.min(input.height, availableHeight);
          },
        }),
        hide({ padding: 0 }),
      ],
    },
  ).then((placed): Placement => {
    if (placed.middlewareData.hide?.referenceHidden === true || maxHeight <= 0 || width <= 0)
      return { kind: "hidden" };
    const above = Str.startsWith("top")(placed.placement);
    return {
      kind: above ? "above" : "below",
      left: placed.x,
      width,
      minWidth,
      maxWidth,
      edge: above
        ? input.host.height - input.anchor.y + floatingGap
        : input.anchor.y + input.anchor.height + floatingGap,
      maxHeight,
    };
  });
}

/** Two placements look the same, so an update that measured them twice need not render. */
export const samePlacement = ({
  before: a,
  after: b,
}: {
  readonly before: Placement;
  readonly after: Placement;
}) =>
  a.kind === "hidden" || b.kind === "hidden"
    ? a.kind === b.kind
    : a.kind === b.kind &&
      a.left === b.left &&
      a.width === b.width &&
      a.minWidth === b.minWidth &&
      a.maxWidth === b.maxWidth &&
      a.edge === b.edge &&
      a.maxHeight === b.maxHeight;

/** Keeps the current placement when a new measurement matches it, so React skips the render. */
export const keepPlacement = (after: Placement) => (before: Placement) =>
  samePlacement({ before, after }) ? before : after;
