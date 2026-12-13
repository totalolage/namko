import { Text, View } from "react-native";

export default function Home() {
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-cream px-6">
      <Text accessibilityRole="header" className="text-5xl font-black italic text-tomato">
        Ňamko
      </Text>
      <Text className="text-center text-lg text-leaf">Společný nákupní seznam</Text>
    </View>
  );
}
