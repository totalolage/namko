import { createContext, useContext } from "react";
import { makeMutable, type SharedValue } from "react-native-reanimated";
import type { Slot } from "./reorder";

/** A row being dragged among the unchecked rows. */
interface DragState {
  readonly active: boolean;
  /** -1 at rest. A dropped row keeps `from` and `to` until the new order renders. */
  readonly from: number;
  readonly to: number;
  /** How far the dragged row has travelled, scrolling included. */
  readonly offset: number;
  /** The finger's travel since the row lifted. */
  readonly translation: number;
  /** The finger's absolute vertical position. */
  readonly pointer: number;
  /** The list's scroll offset when the row lifted. */
  readonly startScroll: number;
}

export const restingDrag: DragState = {
  active: false,
  from: -1,
  to: -1,
  offset: 0,
  translation: 0,
  pointer: 0,
  startScroll: 0,
};

/** What rows need to reorder themselves within a list. */
export interface ReorderList {
  readonly drag: SharedValue<DragState>;
  readonly slots: SharedValue<readonly (Slot | undefined)[]>;
  readonly scroll: SharedValue<number>;
  /** Records or forgets where the row at `index` sits. */
  readonly place: (index: number, slot: Slot | undefined) => void;
  /** Starts or stops following a dragged row with auto-scroll. */
  readonly follow: (dragging: boolean) => void;
  /** Returns every row to rest. */
  readonly settle: () => void;
}

const standalone = (): ReorderList => {
  const drag = makeMutable(restingDrag);
  return {
    drag,
    slots: makeMutable<readonly (Slot | undefined)[]>([]),
    scroll: makeMutable(0),
    place: () => undefined,
    follow: () => undefined,
    settle: () => {
      drag.value = restingDrag;
    },
  };
};

/** Outside a list, rows still lift and settle but have no siblings to pass. */
export const ReorderContext = createContext<ReorderList>(standalone());

export const useReorderList = () => useContext(ReorderContext);
