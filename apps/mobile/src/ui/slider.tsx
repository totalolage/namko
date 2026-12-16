import { useState } from "react";
import { type GestureResponderEvent, View } from "react-native";
import { adjusted, filled, valueAt } from "./adjustable";

export interface SliderProps {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly step: number;
  /** The value as spoken, such as "1 konzerva". */
  readonly valueText: string;
  readonly onChange: (value: number) => void;
}

/**
 * A horizontal slider from 0 to `max`. Touch drags along the track; screen readers
 * adjust it one step at a time. Children ignore touches so positions stay track-relative.
 */
export function Slider({ label, value, max, step, valueText, onChange }: SliderProps) {
  const [width, setWidth] = useState(0);
  const move = (event: GestureResponderEvent) =>
    onChange(valueAt({ x: event.nativeEvent.locationX, width, max, step }));
  const fill = filled({ value, max, width });
  return (
    <View
      accessible
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      accessibilityLabel={label}
      accessibilityRole="adjustable"
      accessibilityValue={{ min: 0, max, now: value, text: valueText }}
      className="h-11 justify-center"
      onAccessibilityAction={(event) =>
        onChange(adjusted(event.nativeEvent.actionName)({ value, max, step }))
      }
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={move}
      onResponderMove={move}
      onResponderTerminationRequest={() => false}
      onStartShouldSetResponder={() => true}
    >
      <View className="h-1.5 overflow-hidden rounded-full bg-track" pointerEvents="none">
        <View className="h-full bg-leaf" style={{ width: fill.percent }} />
      </View>
      <View
        className="absolute size-6 rounded-full border-2 border-white bg-leaf"
        pointerEvents="none"
        style={{ left: fill.thumb }}
      />
    </View>
  );
}
