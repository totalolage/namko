import { type ReactNode, useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, ScrollView, type ScrollViewInstance, View } from "react-native";
import { anchorOffset } from "./anchor";

export interface AnchoredListProps {
  /** Unchecked rows, top to bottom. The last one is the next to pick. */
  readonly todo: ReactNode;
  /** Bought rows, just below the fold. */
  readonly basket: ReactNode;
  readonly label: string;
}

const height = (set: (value: number) => void) => (event: LayoutChangeEvent) =>
  set(event.nativeEvent.layout.height);

/**
 * Keeps the bottommost unchecked row at the bottom of the scroll area. Checked rows
 * fall below the fold and stay reachable by scrolling down to undo.
 */
export function AnchoredList({ todo, basket, label }: AnchoredListProps) {
  const scroll = useRef<ScrollViewInstance>(null);
  const [viewport, setViewport] = useState(0);
  const [todoHeight, setTodoHeight] = useState(0);
  const offset = anchorOffset({ todo: todoHeight, viewport });
  // A tick or undo changes the unchecked rows' height, which re-anchors the next row.
  useEffect(() => {
    scroll.current?.scrollTo({ y: offset, animated: false });
  }, [offset]);
  return (
    <ScrollView
      accessibilityLabel={label}
      className="flex-1"
      onLayout={height(setViewport)}
      ref={scroll}
    >
      <View
        className="justify-end px-5 pb-3"
        onLayout={height(setTodoHeight)}
        style={{ minHeight: viewport }}
      >
        {todo}
      </View>
      <View className="gap-1 bg-card px-5 pb-6 pt-4">{basket}</View>
    </ScrollView>
  );
}
