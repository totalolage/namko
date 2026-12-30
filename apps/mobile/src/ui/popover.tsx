import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../locale";
import { useReducedMotion } from "./use-reduced-motion";

const margin = 20;

/**
 * A compact card under a control at the top right of a wide window. A tap outside, Escape or
 * system Back dismiss it, and only its own actions are reachable while it is open.
 */
export function Popover({
  label,
  top,
  onClose,
  children,
}: {
  readonly label: string;
  /** Where the card starts, just below the control that opened it. */
  readonly top: number;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const maxHeight = Math.max(0, height - top - insets.bottom - margin);
  return (
    <Modal
      animationType={reduced ? "none" : "fade"}
      navigationBarTranslucent
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible
    >
      <Pressable
        accessibilityLabel={t("Zavřít", "Закрити")}
        accessibilityRole="button"
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <View
        accessibilityLabel={label}
        accessibilityViewIsModal
        className="absolute w-82 overflow-hidden rounded-hero border border-line bg-white shadow-lg"
        style={{ top, right: insets.right + margin, maxHeight }}
      >
        <ScrollView contentContainerClassName="gap-4 p-4">{children}</ScrollView>
      </View>
    </Modal>
  );
}
