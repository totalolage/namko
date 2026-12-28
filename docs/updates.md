# Mobile updates

This document covers the Android and Expo side of the [update policy](../TECHNICAL.md#app-updates) for milestones 1E and 5. The server routes and release workflow are in [deploy/release.md](../deploy/release.md).

## Install from the website

Open `/` and choose **Stáhnout pro Android** or **Завантажити для Android**. When the server offers a signed APK, `/?install=android` shows the direct download, checksum and **Přidat do Obtainium**. The [Obtainium import link](https://wiki.obtainium.imranr.dev/deep_links/) configures the household server’s public `/api/mobile/releases/latest` feed. Obtainium reads the version from the APK URL. The page also lists the settings for manual entry. No third-party redirect or configured `obtainiumUrl` is required.

## Wiring

Wrap the routes in the root layout with `UpdateGate` and pass the app's effect runner:

```tsx
import "../global.css";
import { Slot } from "expo-router";
import { fork } from "../src/runtime/request-intent";
import { UpdateGate } from "../src/updates";

export default function RootLayout() {
  return (
    <UpdateGate fork={fork}>
      <Slot />
    </UpdateGate>
  );
}
```

`fork` must provide `HttpClient` and return an interrupt function. The `fork` in `src/runtime/request-intent.ts` already matches `ForkEffect`. Importing the gate calls `SplashScreen.preventAutoHideAsync()`, and the gate hides the splash once the cold-start check settles. Without an HTTPS `expo.extra.apiOrigin` the gate renders its children unchanged.

The shared HTTP layer in `src/runtime/versioned-http.ts` adds `X-Namko-App-Version` on Android. A 426 response with an `UpgradeRequired` body raises the session minimums. The gate pauses sync without clearing the journal, pending photos or cursor. GET requests under `/api/mobile/releases/` and `/api/mobile/updates/` remain available so the gate can find and install a compatible release. When the installer cannot use a direct APK link, it opens `/?install=android` in the browser.

Raise `JS_API_VERSION` in `src/updates/upgrade-floors.ts` with a breaking API change.

## Dependencies

No new packages are needed. The modules use `expo-updates`, `expo-constants`, `expo-router` (`SplashScreen`), `react-native` and `effect`, which are already in `apps/mobile/package.json`.

## Behavior

| Situation | Result |
| --- | --- |
| Cold start, production build, OTA enabled | Splash stays up for at most 5 s while the manifest is checked. A found update shows download progress when Expo reports it and has 15 s to finish before the app opens. A ready update reloads once. Timeouts and errors open the cached app. A late download becomes the restart banner. `restartCount > 0`, web and development builds skip the check. |
| Foreground after 15 minutes | Checks OTA and native release independently. One banner at a time, a newer APK first. A dismissal holds per offer for the session. |
| Optional APK | On an unmetered connection a compact progress bar tracks the background download. The Update action appears once the APK is verified. On a metered connection an uncached APK offers Download first. Tapping it downloads and verifies the file before Android asks for installation confirmation. The banner hides both actions while busy. Apps installed by Obtainium, F-Droid clients or stores get no in-app banner. |
| Release metadata, mobile config or HTTP 426 floors | Recorded in `upgradeStore`. Floors never drop within a session and a native requirement stays native. |
| Native requirement | Blocking screen. Installs a compatible APK, or opens the managing updater with an APK or Obtainium link. After a failure it offers retry and a browser download. |
| JS requirement | Reloads into a compatible OTA update once the launch settles. If no update reaches this runtime but a newer APK does, the requirement becomes native. A rollback cannot satisfy it. |
| Web app too old for the server | **Aktualizovat** waits for the new service worker to install and activate, for up to two minutes, then reloads. An earlier reload would open the old cached shell again. Queued edits stay in IndexedDB. |
| Install permission missing | Opens the "install unknown apps" settings and resumes the install when the app returns to the foreground. A resume still without permission reports an error with retry. |

## Native module

`plugins/with-android-apk-updater.cjs` is registered in `app.json`. On prebuild it adds `REQUEST_INSTALL_PACKAGES` and `ACCESS_NETWORK_STATE`, a non-exported install status receiver and these Kotlin sources under `net.kalny.namko`:

- `NamkoAppInfo` exposes the installed `versionCode` and installer package.
- `NamkoApkUpdater` (`plugins/NamkoApkUpdaterModule.kt`, ported from KvitBit at `af8c487`) downloads over HTTPS from the household origin without redirects. For background downloads it pins the socket to the current unmetered network and stops when that network is lost or becomes metered. It verifies length and SHA-256 while streaming, keeps verified APKs in `cacheDir/updates` for a week, and before installing checks the package name, the offered `versionCode`, that the APK is newer than the installed one and that it carries the installed signer (lineage-aware for key rotation). It stages a `PackageInstaller` session with `USER_ACTION_REQUIRED`, re-hashes while writing and times out after 5 minutes.

A Google Play build must drop the plugin, because Play restricts `REQUEST_INSTALL_PACKAGES`.

## Release configuration

`app.json` keeps `updates.enabled: false` until the signing certificate exists. `checkAutomatically: "ON_ERROR_RECOVERY"` and `fallbackToCacheTimeout: 0` are already set, so the JS check owns the splash once updates are enabled. The release workflow enables updates and adds `codeSigningCertificate` and `codeSigningMetadata` as described in [deploy/release.md](../deploy/release.md#signing). With `enabled: false` the native release check, floors and APK installation still run.

`android.versionCode` is `1` in source. The release build must set it to the release sequence, because the server's `versionCode` and the floors compare against it.

## Tests

`bun test apps/mobile/src/updates` runs the decision tests and the session tests. Session tests run against a fixture release server (`update-fixture.ts`) over real HTTP with test doubles for `expo-updates` and the native updater. They cover offline launch, late and quick downloads, web and development skips, release floors, a failed required install with browser fallback, a 426-driven JS reload that runs once, a cached APK banner with session dismissal, updater-managed installs and permission recovery. The plugin test checks registration, the receiver, and that the Kotlin source matches the JavaScript bridge names and contains each verification.

## Not yet verified

- Nothing here has run on a device or emulator. The Kotlin compiles only during an Android build. Run the release matrix in milestone 5: signed upgrade, interrupted installation and retry, mismatched runtime, invalid signature, corrupt download, JS-only delivery, mandatory floors and signed rollback with queued edits.
- An interrupted APK download restarts from the beginning. HTTP range resume is not implemented.
- The React components in `update-gate.tsx` and `native-environment.ts` have no automated tests. Bun cannot load React Native, so the logic sits in `update-session.ts`, which is tested.
- PWA service worker activation, cache replacement with an open tab and recovery from an incomplete PWA release are outside these modules.
