import { type ComponentRef, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  type ScrollView as NativeScrollView,
  PixelRatio,
  Platform,
  type ScrollViewProps,
  StyleSheet,
  View,
} from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import Animated, {
  type AnimatedRef,
  measure,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
} from "react-native-reanimated";
import { runOnUISync } from "react-native-worklets";
import {
  type Anchored,
  type AnchorLayout,
  anchor,
  anchorOffset,
  basketStop,
  moveTarget,
  unanchored,
} from "./anchor";
import { followFrame, type Slot, stackedSlots } from "./reorder";
import { ReorderContext, type ReorderList, restingDrag } from "./reorder-list";
import { height, useFold } from "./use-fold";

/** Reanimated handles native scroll events. The web attaches its own listeners. */
const FoldScrollView =
  Platform.OS === "web" ? ScrollView : Animated.createAnimatedComponent(ScrollView);

/** Both sections scroll together. Keep the optional shopping marker as the third child. */
export function FoldedList({
  fold,
  label,
  above,
  below,
  belowId,
  children,
  ref,
  ...scroll
}: {
  readonly fold: ReturnType<typeof useFold>;
  readonly label: string;
  readonly above: ReactNode;
  readonly below: ReactNode;
  readonly belowId: string;
  readonly children?: ReactNode;
  readonly ref?: AnimatedRef<NativeScrollView>;
  readonly onScroll?: ReturnType<typeof useBasketStop>;
} & Pick<
  ScrollViewProps,
  "contentOffset" | "maintainVisibleContentPosition" | "onContentSizeChange"
>) {
  return (
    <FoldScrollView
      {...scroll}
      ref={ref}
      accessibilityLabel={label}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      onLayout={fold.onLayout}
      scrollEventThrottle={16}
      style={styles.fill}
    >
      <View style={{ minHeight: fold.minHeight }}>{above}</View>
      <View testID={belowId} className="overflow-hidden bg-card px-5 pb-6 pt-4.5">
        {/* The first section's edge casts a soft shadow onto the second. */}
        <View pointerEvents="none" style={styles.edge} />
        {below}
      </View>
      {children}
    </FoldScrollView>
  );
}

interface AnchoredListProps {
  /** Unchecked rows, top to bottom, as direct children. The last one is the next to pick. */
  readonly todo: ReactNode;
  /** Bought rows, below the unchecked ones. */
  readonly basket: ReactNode;
  readonly purchaseCount: number;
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
export function AnchoredList({ todo, basket, label, purchaseCount, rows }: AnchoredListProps) {
  const list = useAnimatedRef<NativeScrollView>();
  const fold = useFold();
  const [todoHeight, setTodoHeight] = useState(0);
  const [content, setContent] = useState(0);
  const reorder = useFollow(list, todoHeight);
  const { contentOffset, mark, markRef } = useAnchor(list, reorder, {
    todo: todoHeight,
    viewport: fold.viewport,
    rows,
    purchaseCount,
    content,
  });
  const onScroll = useBasketStop(list, anchorOffset({ todo: todoHeight, viewport: fold.viewport }));
  useSettleAfterDrop(reorder);
  return (
    <ReorderContext value={reorder}>
      <FoldedList
        fold={fold}
        label={label}
        ref={list}
        onScroll={onScroll}
        contentOffset={contentOffset}
        maintainVisibleContentPosition={followMark}
        onContentSizeChange={(_, size) => setContent(size)}
        above={
          <View className="pb-3" onLayout={height(setTodoHeight)}>
            {todo}
          </View>
        }
        below={<View className="gap-1">{basket}</View>}
        belowId="shopping-basket"
      >
        <View collapsable={false} pointerEvents="none" ref={markRef} style={[styles.mark, mark]} />
      </FoldedList>
    </ReorderContext>
  );
}

function useBasketStop(list: AnimatedRef<NativeScrollView>, edge: number) {
  const handler = useAnimatedScrollHandler<{ stop: number | undefined }>({
    onBeginDrag: (event, context) => {
      "worklet";
      context.stop = basketStop({ start: event.contentOffset.y, edge });
    },
    onScroll: (event, context) => {
      "worklet";
      if (context.stop === edge && event.contentOffset.y > edge) scrollTo(list, 0, edge, false);
    },
    onMomentumEnd: (_, context) => {
      "worklet";
      context.stop = undefined;
    },
  });
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const node = list.current;
    if (isWebScroller(node)) return stopWebScroll(node, edge);
  }, [list, edge]);
  return Platform.OS === "web" ? undefined : handler;
}

interface WebScroller extends EventTarget {
  scrollTop: number;
}

type ScrollInstance = ComponentRef<typeof NativeScrollView>;

function isWebScroller(node: ScrollInstance | null): node is ScrollInstance & WebScroller {
  return node instanceof EventTarget && "scrollTop" in node;
}

// A scrollTop correction fires scrollend even while a fling continues.
// Reset on input instead, leaving keyboard and wheel scrolling independent.
function stopWebScroll(node: WebScroller, edge: number) {
  let stop: number | undefined;
  const begin = () => {
    stop = basketStop({ start: node.scrollTop, edge });
  };
  const scroll = () => {
    if (stop !== undefined && node.scrollTop > stop) node.scrollTop = stop;
  };
  const reset = () => {
    stop = undefined;
  };
  node.addEventListener("touchstart", begin, { passive: true });
  node.addEventListener("scroll", scroll);
  node.addEventListener("keydown", reset);
  node.addEventListener("wheel", reset, { passive: true });
  node.addEventListener("pointerdown", reset);
  // A browser pan sends pointercancel and keeps its stop through momentum.
  // Taps and horizontal row swipes end with pointerup and need no stop.
  node.addEventListener("pointerup", reset, true);
  return () => {
    node.removeEventListener("touchstart", begin);
    node.removeEventListener("scroll", scroll);
    node.removeEventListener("keydown", reset);
    node.removeEventListener("wheel", reset);
    node.removeEventListener("pointerdown", reset);
    node.removeEventListener("pointerup", reset, true);
  };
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
const markHeight = 1;
const followMark = { minIndexForVisible: 2 };

/**
 * Chooses the scroll in the render that removes a row, so one commit carries both and
 * no frame can show one without the other. Slots still describe the previous rows
 * then, because rows report layout after the commit.
 */
function useAnchor(list: AnimatedRef<NativeScrollView>, reorder: ReorderList, next: AnchorLayout) {
  const [anchored, setAnchored] = useState<Anchored>(unanchored);
  const moved = anchor({ anchored, next, read: reader(reorder) });
  if (moved !== anchored) setAnchored(moved);
  const markRef = useWebOffset(list, anchored);
  return { contentOffset: nativeOffset(anchored.offset), mark: markStyle(anchored.mark), markRef };
}

function markStyle({ top, content }: Anchored["mark"]) {
  // The web scrolls by itself and only measures the mark, which spans the whole list.
  if (Platform.OS === "web") return { top: 0, bottom: 0 };
  return content === undefined
    ? { top, height: markHeight }
    : { bottom: content - top - markHeight, height: markHeight };
}

/** Android cuts an offset down to whole pixels, so half a pixel more makes it round. */
const nativeOffset = (offset: Anchored["offset"]) =>
  offset && { x: offset.x, y: offset.y + 0.5 / PixelRatio.get() };

function reader({ scroll, slots }: ReorderList) {
  const now = () => {
    "worklet";
    return { scroll: scroll.value, slots: slots.value };
  };
  // The web has no UI thread to ask.
  return Platform.OS === "web" ? now : () => runOnUISync(now);
}

/**
 * React Native Web ignores both ways to scroll with a commit, and there an effect runs
 * before paint. Returns the ref for the mark, whose height is that of the whole list.
 */
function useWebOffset(list: AnimatedRef<NativeScrollView>, { move, mark }: Anchored) {
  const markRef = useRef<ComponentRef<typeof View>>(null);
  const scrolled = useRef<Anchored["move"]>(undefined);
  useLayoutEffect(() => {
    if (Platform.OS !== "web" || move === undefined || scrolled.current === move) return;
    scrolled.current = move;
    const content = markRef.current?.getBoundingClientRect();
    const y = moveTarget({ move, mark, height: content?.height });
    list.current?.scrollTo({ y, animated: false });
  }, [list, move, mark]);
  return markRef;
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

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    // Browser scroll anchoring would fight the offset chosen when a row leaves.
    ...(Platform.OS === "web" && { overflowAnchor: "none" }),
  },
  content: { flexGrow: 1 },
  mark: { position: "absolute", width: 1, opacity: 0 },
  edge: {
    position: "absolute",
    top: -12,
    left: 0,
    right: 0,
    height: 12,
    boxShadow: "0 2px 3px rgba(34,40,32,0.08), 0 4px 10px rgba(34,40,32,0.10)",
  },
});
