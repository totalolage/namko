import { useState } from "react";
import { type LayoutChangeEvent, useWindowDimensions } from "react-native";
import { foldMinHeight } from "./anchor";

export function useFold() {
  const [viewport, setViewport] = useState(0);
  const minHeight = foldMinHeight({ viewport, windowHeight: useWindowDimensions().height });
  return { viewport, minHeight, onLayout: height(setViewport) };
}

export function height(set: (value: number) => void) {
  return (event: LayoutChangeEvent) => set(event.nativeEvent.layout.height);
}
