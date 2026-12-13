import "../global.css";
import { Stack } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionGate } from "../src/features/session/session-gate";
import { installWorker } from "../src/pwa/install";
import { fork } from "../src/runtime/request-intent";
import { UpdateGate } from "../src/updates";

/** Android checks OTA and APK updates. The web build updates through its service worker. */
function Updates({ children }: { readonly children: ReactNode }) {
  if (Platform.OS !== "android") return children;
  return <UpdateGate fork={fork}>{children}</UpdateGate>;
}

export default function RootLayout() {
  useEffect(installWorker, []);
  return (
    <SafeAreaProvider>
      <Updates>
        <SessionGate>
          <Stack screenOptions={{ headerShown: false }} />
        </SessionGate>
      </Updates>
    </SafeAreaProvider>
  );
}
