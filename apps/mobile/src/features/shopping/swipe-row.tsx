import { type ReactNode, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { t, useLocale } from "../../locale";
import { TrashMark } from "../../ui/art";
import { actionWidth, type Swipe, type SwipeEvent, snapOffsets, step } from "./swipe";

export interface SwipeRowProps {
  readonly children: ReactNode;
  /** The item's name, used in the delete action's spoken label. */
  readonly name: string;
  readonly onDelete: () => void;
}

function useSwipe(onDelete: () => void) {
  const [swipe, setSwipe] = useState<Swipe>("closed");
  const scroller = useRef<ScrollViewInstance>(null);

  const send = (event: SwipeEvent) => {
    const next = step(swipe, event);
    setSwipe(next.swipe);
    if (next.scrollTo !== undefined)
      scroller.current?.scrollTo({ x: next.scrollTo, animated: true });
    if (next.command === "delete") onDelete();
  };

  return { swipe, scroller, send };
}

/**
 * Swipe left to reveal a delete action; swipe back or tap the row to close it.
 * A horizontal native scroller does the dragging and snapping (scroll snap on
 * the web), so vertical scrolls, taps and holds on the row stay native.
 * Keyboard and screen reader users reach the delete action as an ordinary
 * button, and focusing it opens the row.
 */
export function SwipeRow({ children, name, onDelete }: SwipeRowProps) {
  useLocale();
  const screen = useWindowDimensions();
  const [width, setWidth] = useState(screen.width);
  const { swipe, scroller, send } = useSwipe(onDelete);
  return (
    // Extend the scroll viewport through the left gutter. The inset travels with the row.
    <View className="-ml-5 -mr-2">
      <ScrollView
        ref={scroller}
        horizontal
        bounces={false}
        overScrollMode="never"
        decelerationRate="fast"
        disableIntervalMomentum
        snapToOffsets={[...snapOffsets]}
        // React Native Web ignores snapToOffsets; paging maps to CSS scroll snap.
        pagingEnabled={Platform.OS === "web"}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onScroll={(event) => send({ kind: "scroll", offset: event.nativeEvent.contentOffset.x })}
      >
        {/* Until the first layout, the window width keeps the row from collapsing. */}
        <View className="pl-5 pr-2" style={{ width }}>
          {children}
          {swipe === "open" && (
            // Catches the closing tap so it never ticks or opens the item.
            <Pressable
              accessible={false}
              importantForAccessibility="no"
              onPress={() => send({ kind: "tap" })}
              className="absolute inset-0"
            />
          )}
        </View>
        <View className="grow items-center justify-center" style={{ width: actionWidth }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(`Odebrat ${name}`, `Видалити ${name}`)}
            onPress={() => send({ kind: "press" })}
            onFocus={() => send({ kind: "focus" })}
            onBlur={() => send({ kind: "blur" })}
            className="size-12 items-center justify-center rounded-full bg-mild active:bg-selected"
          >
            <TrashMark />
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
