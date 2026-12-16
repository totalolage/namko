import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  type ScrollView as NativeScrollView,
  StyleSheet,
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
import { anchorOffset } from "./anchor";
import { followFrame, type Slot } from "./reorder";
import { ReorderContext, type ReorderList, restingDrag } from "./reorder-list";

export interface AnchoredListProps {
  /** Unchecked rows, top to bottom, as direct children. The last one is the next to pick. */
  readonly todo: ReactNode;
  /** Bought rows, below the unchecked ones. */
  readonly basket: ReactNode;
  readonly label: string;
}

/**
 * Lays unchecked rows out from the top, with no space above them, and the
 * basket below the fold. When the unchecked rows outgrow the viewport, it scrolls
 * so the last one, the next to pick, sits at the bottom edge. Only the unchecked
 * rows set that anchor, never the basket. Rows can be dragged among the
 * unchecked ones, and the list scrolls near its edges while they are.
 */
export function AnchoredList({ todo, basket, label }: AnchoredListProps) {
  const list = useAnimatedRef<NativeScrollView>();
  const [viewport, setViewport] = useState(0);
  const [todoHeight, setTodoHeight] = useState(0);
  const { reorder, content } = useFollow(list);
  useAnchor(list, anchorOffset({ todo: todoHeight, viewport }));
  useSettleAfterDrop(reorder);
  return (
    <ReorderContext value={reorder}>
      <ScrollView
        accessibilityLabel={label}
        contentContainerStyle={styles.content}
        onContentSizeChange={(_, size) => {
          content.value = size;
        }}
        onLayout={height(setViewport)}
        ref={list}
        scrollEventThrottle={16}
        style={styles.fill}
      >
        <View
          className="px-5 pb-3"
          onLayout={height(setTodoHeight)}
          style={{ minHeight: viewport }}
        >
          {todo}
        </View>
        <View testID="shopping-basket" className="overflow-hidden bg-card px-5 pb-6 pt-4.5">
          {/* The list's edge casts a soft shadow onto the basket. */}
          <View pointerEvents="none" style={styles.edge} />
          <View className="gap-1">{basket}</View>
        </View>
      </ScrollView>
    </ReorderContext>
  );
}

/** Scrolls toward the edge a dragged row nears and tracks where it would land. */
function useFollow(list: AnimatedRef<NativeScrollView>) {
  const drag = useSharedValue(restingDrag);
  const content = useSharedValue(0);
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
      content: content.value,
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
  return { reorder, content };
}

/** A tick or undo changes the unchecked rows' height, which re-anchors the next row. */
function useAnchor(list: AnimatedRef<NativeScrollView>, offset: number) {
  useEffect(() => {
    list.current?.scrollTo({ y: offset, animated: false });
  }, [list, offset]);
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
    slots.value = [...known.current];
  };
  return { slots, place };
}

function height(set: (value: number) => void) {
  return (event: LayoutChangeEvent) => set(event.nativeEvent.layout.height);
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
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
