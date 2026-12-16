"use strict";
// Expo config plugin: Namko's Android touch haptics module, NamkoHaptics.
// The driver lives in NamkoHapticsModule.kt and needs only VIBRATE.
const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, withDangerousMod, withMainApplication } = require("expo/config-plugins");

const ANDROID_PACKAGE = "net.kalny.namko";
const MODULE_NAME = "NamkoHaptics";
const PERMISSIONS = ["android.permission.VIBRATE"];

const PACKAGE_KT = `package ${ANDROID_PACKAGE}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class NamkoHapticsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(NamkoHapticsModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

const packageListBlock = /PackageList\(this\)\.packages\.apply\s*\{/;

/** Adds the haptics package to MainApplication's package list once. */
function registerHapticsPackage(contents) {
  if (contents.includes("NamkoHapticsPackage()")) return contents;
  if (!packageListBlock.test(contents)) {
    throw new Error("MainApplication has no PackageList(this).packages.apply block");
  }
  return contents.replace(
    packageListBlock,
    "PackageList(this).packages.apply {\n              add(NamkoHapticsPackage())",
  );
}

/** The generated Kotlin sources, by file name. */
function hapticsSources() {
  return {
    "NamkoHapticsModule.kt": fs.readFileSync(path.join(__dirname, "NamkoHapticsModule.kt"), "utf8"),
    "NamkoHapticsPackage.kt": PACKAGE_KT,
  };
}

const withAndroidHaptics = (config) => {
  if (config.android?.package !== ANDROID_PACKAGE) {
    throw new Error(`with-android-haptics expects android.package ${ANDROID_PACKAGE}`);
  }
  const withPermissions = AndroidConfig.Permissions.withPermissions(config, PERMISSIONS);
  const withSources = withDangerousMod(withPermissions, [
    "android",
    (mod) => {
      const directory = path.join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/java",
        ...ANDROID_PACKAGE.split("."),
      );
      fs.mkdirSync(directory, { recursive: true });
      for (const [name, source] of Object.entries(hapticsSources())) {
        fs.writeFileSync(path.join(directory, name), source);
      }
      return mod;
    },
  ]);
  return withMainApplication(withSources, (mod) => {
    mod.modResults.contents = registerHapticsPackage(mod.modResults.contents);
    return mod;
  });
};

module.exports = withAndroidHaptics;
module.exports.registerHapticsPackage = registerHapticsPackage;
module.exports.hapticsSources = hapticsSources;
module.exports.MODULE_NAME = MODULE_NAME;
module.exports.PERMISSIONS = PERMISSIONS;
