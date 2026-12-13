import { router, Slot, usePathname } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Header, Nav } from "../../src/ui/layout";

const items = [
  { key: "/", label: "Nákup", symbol: "🛒" },
  { key: "/plan", label: "Plán", symbol: "📋" },
  { key: "/restock", label: "Zásoby", symbol: "📦" },
  { key: "/cooking", label: "Vaříme", symbol: "🍲" },
] as const;

/** Brand header, the current section and bottom navigation (compact phone layout). */
export default function MainLayout() {
  const current = usePathname();
  return (
    <View className="flex-1 bg-paper">
      <SafeAreaView className="bg-cream" edges={["top"]}>
        <Header onHousehold={() => router.push("/household")} />
      </SafeAreaView>
      <View className="flex-1">
        <Slot />
      </View>
      <Nav current={current} items={items} onNavigate={(key) => router.navigate(key)} />
    </View>
  );
}
