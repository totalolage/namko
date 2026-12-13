"use strict";
// Expo config plugin: Namko's Android self-update modules.
// - NamkoAppInfo exposes the installed versionCode and the installer package.
// - NamkoApkUpdater downloads APKs from the household origin, verifies length,
//   SHA-256, package, version and signer, and installs through PackageInstaller
//   with user confirmation.
const fs = require("node:fs");
const path = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("expo/config-plugins");

const ANDROID_PACKAGE = "net.kalny.namko";
const RECEIVER = `${ANDROID_PACKAGE}.NamkoApkInstallReceiver`;
const PERMISSIONS = [
  "android.permission.ACCESS_NETWORK_STATE",
  // Google Play restricts this permission. A Play build must omit it and disable APK self-update.
  "android.permission.REQUEST_INSTALL_PACKAGES",
];

const APP_INFO_MODULE_KT = `package ${ANDROID_PACKAGE}

import android.content.pm.PackageManager
import android.os.Build
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule

class NamkoAppInfoModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "NamkoAppInfo"

  override fun getConstants(): Map<String, Any?> {
    val packageManager = reactContext.packageManager
    val packageName = reactContext.packageName
    val versionCode = try {
      @Suppress("DEPRECATION")
      packageManager.getPackageInfo(packageName, 0).longVersionCode.toString()
    } catch (_: PackageManager.NameNotFoundException) {
      null
    }
    val installingPackageName = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        packageManager.getInstallSourceInfo(packageName).installingPackageName
      } else {
        @Suppress("DEPRECATION")
        packageManager.getInstallerPackageName(packageName)
      }
    } catch (_: PackageManager.NameNotFoundException) {
      null
    }
    return mapOf(
      "versionCode" to versionCode,
      "installingPackageName" to installingPackageName
    )
  }
}
`;

const PACKAGE_KT = `package ${ANDROID_PACKAGE}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class NamkoUpdatePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(NamkoAppInfoModule(reactContext), NamkoApkUpdaterModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

const packageListBlock = /PackageList\(this\)\.packages\.apply\s*\{/;

/** Adds the package to MainApplication's package list once. */
function registerUpdatePackage(contents) {
  if (contents.includes("NamkoUpdatePackage()")) return contents;
  if (!packageListBlock.test(contents)) {
    throw new Error("MainApplication has no PackageList(this).packages.apply block");
  }
  return contents.replace(
    packageListBlock,
    "PackageList(this).packages.apply {\n              add(NamkoUpdatePackage())",
  );
}

/** Declares the non-exported install status receiver once. */
function addInstallReceiver(application) {
  const receivers = application.receiver ?? [];
  if (receivers.some((receiver) => receiver.$["android:name"] === RECEIVER)) return application;
  return {
    ...application,
    receiver: [...receivers, { $: { "android:name": RECEIVER, "android:exported": "false" } }],
  };
}

/** The generated Kotlin sources, by file name. */
function nativeSources() {
  return {
    "NamkoAppInfoModule.kt": APP_INFO_MODULE_KT,
    "NamkoApkUpdaterModule.kt": fs.readFileSync(
      path.join(__dirname, "NamkoApkUpdaterModule.kt"),
      "utf8",
    ),
    "NamkoUpdatePackage.kt": PACKAGE_KT,
  };
}

const withAndroidApkUpdater = (config) => {
  if (config.android?.package !== ANDROID_PACKAGE) {
    throw new Error(`with-android-apk-updater expects android.package ${ANDROID_PACKAGE}`);
  }
  const withPermissions = AndroidConfig.Permissions.withPermissions(config, PERMISSIONS);
  const withReceiver = withAndroidManifest(withPermissions, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    application.receiver = addInstallReceiver(application).receiver;
    return mod;
  });
  const withSources = withDangerousMod(withReceiver, [
    "android",
    (mod) => {
      const directory = path.join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/java",
        ...ANDROID_PACKAGE.split("."),
      );
      fs.mkdirSync(directory, { recursive: true });
      for (const [name, source] of Object.entries(nativeSources())) {
        fs.writeFileSync(path.join(directory, name), source);
      }
      return mod;
    },
  ]);
  return withMainApplication(withSources, (mod) => {
    mod.modResults.contents = registerUpdatePackage(mod.modResults.contents);
    return mod;
  });
};

module.exports = withAndroidApkUpdater;
module.exports.registerUpdatePackage = registerUpdatePackage;
module.exports.addInstallReceiver = addInstallReceiver;
module.exports.nativeSources = nativeSources;
module.exports.PERMISSIONS = PERMISSIONS;
