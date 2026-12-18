import { router } from "expo-router";
import { createContext, useContext, useRef } from "react";
import { Animated, Easing, Platform } from "react-native";
import { curves, durations } from "../../ui/motion";
import { entryDirection, sectionDistance, type tabs } from "../../ui/navigation";
import { useReducedMotion } from "../../ui/use-reduced-motion";

type Tab = (typeof tabs)[number]["key"];
const navigate = (to: Tab) => router.navigate(to);
export const TabNavigation = createContext(navigate);
export const useTabNavigation = () => useContext(TabNavigation);

// Finish fading the focused screen before the native stack replaces it.
export function useTabMotion({ path, rail }: { readonly path: string; readonly rail: boolean }) {
  const reduced = useReducedMotion();
  const active = useRef<Animated.Value | null>(null);
  if (reduced || rail) return { active, select: navigate, reduced };
  const select = (to: Tab) => {
    const screen = active.current;
    const direction = entryDirection({ from: path, to, rail: false });
    if (screen === null || direction === 0) {
      screen?.setValue(0);
      navigate(to);
      return;
    }
    exitScreen(screen, direction).start(({ finished }) => {
      if (finished && active.current === screen) navigate(to);
    });
  };
  return { active, select, reduced };
}

function exitScreen(screen: Animated.Value, direction: number) {
  return Animated.timing(screen, {
    toValue: -direction * sectionDistance,
    duration: durations.tabExit,
    easing: Easing.bezier(...curves.exit),
    useNativeDriver: Platform.OS !== "web",
    isInteraction: false,
  });
}
