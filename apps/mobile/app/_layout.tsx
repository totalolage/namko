import { SectionView } from "../src/features/session/section-pane";
import { hasRail } from "../src/ui/navigation";
import "../global.css";
import { Stack } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { Platform, StatusBar, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { localeStore } from "../src/features/language/locale-store";
import { restoreLocale } from "../src/features/language/preference";
import { HouseholdShell } from "../src/features/session/household-shell";
import { SessionGate } from "../src/features/session/session-gate";
import { useLocale } from "../src/locale";
import { installWorker } from "../src/pwa/install";
import { fork } from "../src/runtime/request-intent";
import { UpdateGate } from "../src/updates";

// The saved or device language applies before the first frame.
restoreLocale(localeStore);

/** Android checks OTA and APK updates. The web build updates through its service worker. */
function Updates({ children }: { readonly children: ReactNode }) {
  if (Platform.OS !== "android") return children;
  return <UpdateGate fork={fork}>{children}</UpdateGate>;
}

function Insets({ children }: { readonly children: ReactNode }) {
  const { top, bottom, left, right } = useSafeAreaInsets();
  return (
    <View
      className="flex-1 bg-cream"
      style={{ paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right }}
    >
      {children}
    </View>
  );
}

export default function RootLayout() {
  // The shell, access screens and update prompts re-render here; routes subscribe themselves.
  useLocale();
  const rail = hasRail(useWindowDimensions().width);
  useEffect(installWorker, []);
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <Insets>
        <Updates>
          <SessionGate>
            <HouseholdShell>
              <Stack
                screenLayout={({ children, navigation }) => (
                  <SectionView navigation={navigation}>{children}</SectionView>
                )}
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: "#fffefa" },
                  animation: rail ? "none" : "default",
                }}
              />
            </HouseholdShell>
          </SessionGate>
        </Updates>
      </Insets>
    </SafeAreaProvider>
  );
}
