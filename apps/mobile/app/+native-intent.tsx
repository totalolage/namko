import Constants from "expo-constants";
import { appPath } from "../src/features/linking/app-path";
import { resolveApiOrigin } from "../src/updates/app-info";

const origin = resolveApiOrigin(Constants.expoConfig?.extra);
const scheme = [Constants.expoConfig?.scheme ?? "namko"].flat()[0] ?? "namko";

/**
 * Expo Router calls this for the launch link (cold start) and for each later link (warm). The
 * Android sign-in return keeps its query: SessionGate reads the raw URL to finish sign-in.
 */
export function redirectSystemPath(event: { readonly path: string; readonly initial: boolean }) {
  return appPath({ url: event.path, origin, scheme });
}
