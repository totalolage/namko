import { SharedPhotoHost } from "../src/features/plan/shared-photo-host";
import { SectionView } from "../src/features/session/section-pane";
import { hasRail, isSectionRoot } from "../src/ui/navigation";
import "../global.css";
import { Stack } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { KeyboardAvoidingView, Platform, StatusBar, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { localeStore } from "../src/features/language/locale-store";
import { restoreLocale } from "../src/features/language/preference";
import { InAppCameraHost } from "../src/features/plan/in-app-camera-view";
import { HouseholdPhotos, HouseholdShell } from "../src/features/session/household-shell";
import { SessionGate } from "../src/features/session/session-gate";
import { useLocale } from "../src/locale";
import { installWorker } from "../src/pwa/install";
import { fork } from "../src/runtime/request-intent";
import { FloatingHost } from "../src/ui/floating";
import { UpdateGate } from "../src/updates";

// The saved or device language applies before the first frame.
restoreLocale(localeStore);

/** Android checks OTA and APK updates. The web build updates through its service worker. */
function Updates({ children }: { readonly children: ReactNode }) {
  if (Platform.OS !== "android") return children;
  return <UpdateGate fork={fork}>{children}</UpdateGate>;
}

// A resized browser viewport can leave the focused field clipped inside its scroll view.
function revealFocusedField() {
  if (Platform.OS !== "web") return;
  const field = Reflect.get(globalThis, "document")?.activeElement;
  if (field?.matches("input, textarea") === true)
    field.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function Insets({ children }: { readonly children: ReactNode }) {
  const { top, bottom, left, right } = useSafeAreaInsets();
  return (
    <View
      className="flex-1 bg-cream"
      onLayout={revealFocusedField}
      style={{ paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right }}
    >
      {/* Measure inside the safe area so only the remaining keyboard overlap is padded. */}
      {Platform.OS === "android" ? (
        <KeyboardAvoidingView behavior="padding" className="flex-1">
          <FloatingHost>{children}</FloatingHost>
        </KeyboardAvoidingView>
      ) : (
        <FloatingHost>{children}</FloatingHost>
      )}
    </View>
  );
}

const isSheet = (name: string) =>
  name === "add" || name === "item" || name === "buy" || name === "custom";

export default function RootLayout() {
  // The shell, access screens and update prompts re-render here; routes subscribe themselves.
  useLocale();
  const rail = hasRail(useWindowDimensions().width);
  useEffect(installWorker, []);
  return (
    <GestureHandlerRootView>
      <SafeAreaProvider>
        <StatusBar barStyle="dark-content" />
        <HouseholdPhotos>
          <Insets>
            <Updates>
              <SessionGate>
                <HouseholdShell>
                  <Stack
                    screenLayout={({ children, navigation }) => (
                      <SectionView navigation={navigation}>{children}</SectionView>
                    )}
                    screenOptions={({ route }) => ({
                      headerShown: false,
                      presentation: isSheet(route.name) ? "transparentModal" : "card",
                      contentStyle: {
                        backgroundColor: isSheet(route.name) ? "transparent" : "#fffefa",
                      },
                      animation:
                        rail ||
                        isSheet(route.name) ||
                        route.name === "recipe" ||
                        isSectionRoot(route.name)
                          ? "none"
                          : "default",
                    })}
                  />
                </HouseholdShell>
              </SessionGate>
            </Updates>
          </Insets>
          <InAppCameraHost />
          <SharedPhotoHost />
        </HouseholdPhotos>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
