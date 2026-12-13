import { Linking, Platform } from "react-native";
import { assignLocation } from "./page-location";

/**
 * Opens the sign-in provider. The PWA navigates in place so the callback returns to
 * its own scope. Android hands the URL to the system browser.
 */
export function openUrl(url: string) {
  if (Platform.OS !== "web") {
    Linking.openURL(url).catch(() => undefined);
    return;
  }
  assignLocation(globalThis)(url);
}
