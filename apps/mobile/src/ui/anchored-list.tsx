import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  type ScrollView as NativeScrollView,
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
import { anchorOffset, todoMinHeight } from "./anchor";
import { followFrame, type Slot, stackedSlots } from "./reorder";
import { ReorderContext, type ReorderList, restingDrag } from "./reorder-list";

export interface AnchoredListProps {
  /** Unchecked rows, top to bottom, as direct children. The last one is the next to pick. */
  readonly todo: ReactNode;
  /** Bought rows, below the unchecked ones. */
  readonly basket: ReactNode;
  readonly purchaseCount: number;
  readonly label: string;
}

/**
 * Lays unchecked rows out from the top, with no space above them, and the
 * basket below the fold. When the unchecked rows outgrow the viewport, it scrolls
 * so the last one, the next to pick, sits at the bottom edge. Only the unchecked
 * rows set that anchor, never the basket. Rows can be dragged among the
 * unchecked ones, and the list scrolls near its edges while they are.
 */
export function AnchoredList({ todo, basket, label, purchaseCount }: AnchoredListProps) {
  const list = useAnimatedRef<NativeScrollView>();
  const basketLayout = useBasketLayout(purchaseCount);
  const [viewport, setViewport] = useState(0);
  const [todoHeight, setTodoHeight] = useState(0);
  const minHeight = todoMinHeight({ viewport, windowHeight: useWindowDimensions().height });
  const reorder = useFollow(list, todoHeight);
  useAnchor(list, reorder.scroll, anchorOffset({ todo: todoHeight, viewport }), purchaseCount);
  useSettleAfterDrop(reorder);
  return (
    <ReorderContext value={reorder}>
      <ScrollView
        accessibilityLabel={label}
        contentContainerStyle={styles.content}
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
        <View {...basketLayout}>
          <View testID="shopping-basket" className="overflow-hidden bg-card px-5 pb-6 pt-4.5">
            {/* The list's edge casts a soft shadow onto the basket. */}
            <View pointerEvents="none" style={styles.edge} />
            <View className="gap-1">{basket}</View>
          </View>
        </View>
      </ScrollView>
    </ReorderContext>
  );
}

/** Exclude the basket for one layout so the scroll view clamps as the row disappears. */
function useBasketLayout(purchaseCount: number) {
  const [layout, setLayout] = useState({ count: purchaseCount, collapsed: false });
  if (layout.count !== purchaseCount) {
    setLayout({ count: purchaseCount, collapsed: purchaseCount > layout.count });
  }
  const onLayout = (event: LayoutChangeEvent) => {
    if (event.nativeEvent.layout.height === 0) {
      setLayout((current) => ({ ...current, collapsed: false }));
    }
  };
  return { onLayout, style: layout.collapsed ? styles.collapsed : undefined };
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

/** A tick updates the basket before layout reports the shorter list. */
function useAnchor(
  list: AnimatedRef<NativeScrollView>,
  scroll: ReorderList["scroll"],
  y: number,
  purchaseCount: number,
) {
  const previous = useRef<{ y: number; purchaseCount: number } | null>(null);
  useLayoutEffect(() => {
    const last = previous.current;
    if (last?.y === y && last.purchaseCount === purchaseCount) return;
    previous.current = { y, purchaseCount };
    // Only move back far enough to keep the basket below the fold.
    if (last !== null && purchaseCount >= last.purchaseCount && y <= last.y && scroll.value <= y)
      return;
    list.current?.scrollTo({ y, animated: false });
  });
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

function height(set: (value: number) => void) {
  return (event: LayoutChangeEvent) => set(event.nativeEvent.layout.height);
}

const styles = StyleSheet.create({
  collapsed: { height: 0, overflow: "hidden" },
  fill: {
    flex: 1,
    // Browser scroll anchoring would undo the clamp when the basket expands.
    ...(Platform.OS === "web" && { overflowAnchor: "none" }),
  },
  content: { flexGrow: 1 },
  edge: {
    position: "absolute",
    top: -12,
    left: 0,
    right: 0,
    height: 12,
    boxShadow: "0 2px 3px rgba(34,40,32,0.08), 0 4px 10px rgba(34,40,32,0.10)",
  },
});
