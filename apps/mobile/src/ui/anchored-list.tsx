import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type LayoutChangeEvent,
  type ScrollView as NativeScrollView,
  PixelRatio,
  Platform,
  type ScrollViewProps,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import {
  type AnimatedRef,
  measure,
  scrollTo,
  useAnimatedRef,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
} from "react-native-reanimated";
import { runOnUISync } from "react-native-worklets";
import {
  type Anchored,
  type AnchorLayout,
  anchor,
  type BoughtRow,
  todoMinHeight,
  unanchored,
} from "./anchor";
import { followFrame, type Slot, stackedSlots } from "./reorder";
import { ReorderContext, type ReorderList, restingDrag } from "./reorder-list";

export interface AnchoredListProps {
  /** Unchecked rows, top to bottom, as direct children. The last one is the next to pick. */
  readonly todo: ReactNode;
  /** Bought rows, below the unchecked ones. */
  readonly basket: ReactNode;
  /** What the basket holds, in any order. Wrap each of its rows in a `BasketRowFrame`. */
  readonly purchases: readonly BoughtRow[];
  /** Stable keys of the unchecked rows, top to bottom. */
  readonly rows: readonly string[];
  readonly label: string;
}

/**
 * Lays unchecked rows out from the top, with no space above them, and the
 * basket below the fold. When the unchecked rows outgrow the viewport, it scrolls
 * so the last one, the next to pick, sits at the bottom edge. Only the unchecked
 * rows set that anchor, never the basket. A row that leaves closes its gap from the
 * nearer end of the screen. Rows can be dragged among the unchecked ones, and the
 * list scrolls near its edges while they are.
 */
export function AnchoredList({ todo, basket, label, purchases, rows }: AnchoredListProps) {
  const list = useAnimatedRef<NativeScrollView>();
  const [viewport, setViewport] = useState(0);
  const [todoHeight, setTodoHeight] = useState(0);
  const minHeight = todoMinHeight({ viewport, windowHeight: useWindowDimensions().height });
  const reorder = useFollow(list, todoHeight);
  const [heights] = useState(() => new Map<string, number>());
  const { contentOffset, shift } = useAnchor(list, reader(reorder, heights), {
    todo: todoHeight,
    viewport,
    rows,
    purchases,
  });
  useSettleAfterDrop(reorder);
  return (
    <ReorderContext value={reorder}>
      <ScrollView
        accessibilityLabel={label}
        contentContainerStyle={styles.content}
        contentOffset={contentOffset}
        maintainVisibleContentPosition={followMark}
        onLayout={height(setViewport)}
        ref={list}
        scrollEventThrottle={16}
        style={styles.fill}
      >
        <View style={{ minHeight }}>
          <View className="pb-3" onLayout={height(setTodoHeight)}>
            {todo}
          </View>
        </View>
        <View testID="shopping-basket" className="overflow-hidden bg-card px-5 pb-6 pt-4.5">
          {/* The list's edge casts a soft shadow onto the basket. */}
          <View pointerEvents="none" style={styles.edge} />
          {/* Rows touch, so a bought row adds the height its unchecked row gives up. */}
          <BasketHeights value={heights}>{basket}</BasketHeights>
        </View>
        <View collapsable={false} pointerEvents="none" style={[styles.mark, { top: shift }]} />
      </ScrollView>
    </ReorderContext>
  );
}

const BasketHeights = createContext(new Map<string, number>());

/** Measures a basket row, so buying the same thing again can make room for its like. */
export function BasketRowFrame({
  row,
  children,
}: {
  readonly row: string;
  readonly children: ReactNode;
}) {
  const heights = useContext(BasketHeights);
  return <View onLayout={height((value) => heights.set(row, value))}>{children}</View>;
}

export function ReorderScrollView(props: ScrollViewProps) {
  const list = useAnimatedRef<NativeScrollView>();
  const [contentHeight, setHeight] = useState(0);
  const reorder = useFollow(list, contentHeight);
  useSettleAfterDrop(reorder);
  return (
    <ReorderContext value={reorder}>
      <ScrollView
        {...props}
        ref={list}
        scrollEventThrottle={16}
        onContentSizeChange={(_, size) => setHeight(size)}
      />
    </ReorderContext>
  );
}

/** Scrolls toward the edge a dragged row nears and tracks where it would land. */
function useFollow(list: AnimatedRef<NativeScrollView>, todoHeight: number) {
  const drag = useSharedValue(restingDrag);
  const scroll = useScrollOffset(list);
  const { slots, place } = useSlots();
  const frame = useFrameCallback(() => {
    const viewport = measure(list);
    if (viewport === null) return;
    const state = drag.value;
    const next = followFrame({
      ...state,
      top: viewport.pageY,
      height: viewport.height,
      scroll: scroll.value,
      content: todoHeight,
      slots: slots.value,
    });
    if (next.scrollTo !== undefined) scrollTo(list, 0, next.scrollTo, false);
    drag.value = { ...state, offset: next.offset, to: next.to };
  }, false);
  const reorder: ReorderList = {
    drag,
    slots,
    scroll,
    place,
    follow: (dragging) => frame.setActive(dragging),
    settle: () => {
      drag.value = restingDrag;
    },
  };
  return reorder;
}

/**
 * Native scrolls by as much as the mark, the list's third child, moves. It does so in
 * the commit that moves it but after layout, so rows added in that commit count. A
 * contentOffset is applied before layout and would stop at the end of the old list.
 */
const followMark = { minIndexForVisible: 2 };

/**
 * Chooses the scroll in the render that removes a row, so one commit carries both and
 * no frame can show one without the other. Slots still describe the previous rows
 * then, because rows report layout after the commit.
 */
function useAnchor(
  list: AnimatedRef<NativeScrollView>,
  read: ReturnType<typeof reader>,
  next: AnchorLayout,
) {
  const [anchored, setAnchored] = useState<Anchored>(unanchored);
  const moved = anchor({ anchored, next, read });
  if (moved !== anchored) setAnchored(moved);
  useWebOffset(list, anchored.target);
  return { contentOffset: nativeOffset(anchored.offset), shift: markTop(anchored.shift) };
}

/** The web scrolls by itself, and there a mark far down would lengthen the list. */
const markTop = (shift: number) => (Platform.OS === "web" ? 0 : shift);

/** Android cuts an offset down to whole pixels, so half a pixel more makes it round. */
const nativeOffset = (offset: Anchored["offset"]) =>
  offset && { x: offset.x, y: offset.y + 0.5 / PixelRatio.get() };

function reader({ scroll, slots }: ReorderList, basket: ReadonlyMap<string, number>) {
  const now = () => {
    "worklet";
    return { scroll: scroll.value, slots: slots.value };
  };
  // The web has no UI thread to ask.
  const ask = Platform.OS === "web" ? now : () => runOnUISync(now);
  return () => ({ ...ask(), basket });
}

/** React Native Web ignores both ways to scroll with a commit, and there an effect runs before paint. */
function useWebOffset(list: AnimatedRef<NativeScrollView>, target: Anchored["target"]) {
  useLayoutEffect(() => {
    if (Platform.OS === "web" && target !== undefined) {
      list.current?.scrollTo({ y: target.y, animated: false });
    }
  }, [list, target]);
}

/** A dropped row keeps its place until the new order renders, then everything settles. */
function useSettleAfterDrop(reorder: ReorderList) {
  useLayoutEffect(() => {
    const { active, from } = reorder.drag.value;
    if (!active && from !== -1) reorder.settle();
  });
}

function useSlots() {
  const known = useRef<(Slot | undefined)[]>([]);
  const slots = useSharedValue<readonly (Slot | undefined)[]>([]);
  const place = (index: number, slot: Slot | undefined) => {
    known.current[index] = slot;
    slots.value = stackedSlots(known.current);
  };
  return { slots, place };
}

function height(set: (value: number) => unknown) {
  return (event: LayoutChangeEvent) => set(event.nativeEvent.layout.height);
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    // Browser scroll anchoring would fight the offset chosen when a row leaves.
    ...(Platform.OS === "web" && { overflowAnchor: "none" }),
  },
  content: { flexGrow: 1 },
  mark: { position: "absolute", width: 1, height: 1, opacity: 0 },
  edge: {
    position: "absolute",
    top: -12,
    left: 0,
    right: 0,
    height: 12,
    boxShadow: "0 2px 3px rgba(34,40,32,0.08), 0 4px 10px rgba(34,40,32,0.10)",
  },
});
