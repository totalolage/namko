import type * as Schema from "effect/Schema";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { AppState, DeviceEventEmitter, Linking, NativeModules, Platform } from "react-native";
import { apkUpdaterModuleName, decodeApkUpdater, type NativeModuleShape } from "./apk-updater";
import { appInfoModuleName, readAndroidAppInfo, resolveApiOrigin } from "./app-info";
import { fromMobilePromise } from "./ota-update";
import type { ForkEffect, UpdateSessionEnvironment } from "./update-session";
import { appVersionHeaders, makeUpgradeStore, observeUpgradeResponse } from "./upgrade-floors";

// The React Native and Expo edge of the update modules. Keep decisions out of this file.

// React Native exposes each bridged module as an untyped object; the decoders check it.
const nativeModule = (name: string): NativeModuleShape | undefined =>
  Reflect.get(NativeModules, name);

const appInfo = readAndroidAppInfo({
  platform: Platform.OS,
  nativeModule: nativeModule(appInfoModuleName),
});

/** The session's version floors. Check `upgradeStore.get()` is undefined before resuming sync. */
export const upgradeStore = makeUpgradeStore({ build: appInfo.versionCode });

export const apiOrigin = resolveApiOrigin(Constants.expoConfig?.extra);

/** Headers for every request to Namko's versioned API. */
export const currentAppVersionHeaders = () =>
  appVersionHeaders({ platform: Platform.OS, versionCode: appInfo.versionCode });

/** Feed every versioned API response through this so a 426 raises the floors. */
export const observeApiResponse = (response: {
  readonly status: number;
  readonly body: Schema.Json;
}) => observeUpgradeResponse({ store: upgradeStore, ...response });

export const updateEnvironment = ({
  origin,
  fork,
  restartCount,
}: {
  readonly origin: string;
  readonly fork: ForkEffect;
  readonly restartCount: number;
}): UpdateSessionEnvironment => ({
  platform: Platform.OS,
  dev: Reflect.get(globalThis, "__DEV__") === true,
  origin,
  updates: {
    isEnabled: Updates.isEnabled,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
    restartCount,
    checkForUpdateAsync: Updates.checkForUpdateAsync,
    fetchUpdateAsync: Updates.fetchUpdateAsync,
    reloadAsync: () => Updates.reloadAsync(),
  },
  appInfo,
  updater: decodeApkUpdater({
    platform: Platform.OS,
    nativeModule: nativeModule(apkUpdaterModuleName),
    emitter: DeviceEventEmitter,
  }),
  store: upgradeStore,
  appState: AppState,
  now: Date.now,
  openUrl: (url) => fromMobilePromise(() => Linking.openURL(url)),
  fork,
});
