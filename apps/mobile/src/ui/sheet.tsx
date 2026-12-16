import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../locale";
import { Text } from "./text";

/**
 * A drawer over the bottom of the screen, shown while it is mounted. Tapping outside it or
 * pressing back closes it, only its own actions are reachable, and long content scrolls.
 */
export function Sheet(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal
      animationType="slide"
      navigationBarTranslucent
      onRequestClose={props.onClose}
      statusBarTranslucent
      transparent
      visible
    >
      <View className="flex-1 justify-end bg-black/40">
        <Pressable
          accessibilityLabel={t("Zavřít", "Закрити")}
          accessibilityRole="button"
          className="flex-1"
          onPress={props.onClose}
        />
        <View
          accessibilityViewIsModal
          className="w-full max-w-xl self-center rounded-t-3xl bg-paper pt-3"
          style={{ maxHeight: height * 0.85 }}
        >
          <View className="mb-4 h-1 w-10 self-center rounded-full bg-outline" />
          <ScrollView
            contentContainerStyle={{ gap: 12, paddingHorizontal: 20, paddingBottom: bottom + 20 }}
            keyboardShouldPersistTaps="handled"
          >
            <Text variant="title">{props.title}</Text>
            {props.children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
