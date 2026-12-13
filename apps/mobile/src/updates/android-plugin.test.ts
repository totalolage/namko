import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { expo } from "../../app.json" with { type: "json" };
import {
  addInstallReceiver,
  nativeSources,
  PERMISSIONS,
  registerUpdatePackage,
} from "../../plugins/with-android-apk-updater.cjs";
import { apkProgressEvent, apkUpdaterModuleName } from "./apk-updater";
import { appInfoModuleName } from "./app-info";

const mainApplication = `class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(applicationContext, PackageList(this).packages.apply {
      // add(MyReactNativePackage())
    })
  }
}`;

describe("with-android-apk-updater", () => {
  test("is registered for the Namko Android package", () => {
    expect(expo.plugins).toContain("./plugins/with-android-apk-updater.cjs");
    expect(expo.android.package).toBe("net.kalny.namko");
  });

  test("registers the update package once", () => {
    const once = registerUpdatePackage(mainApplication);
    expect(once).toContain("add(NamkoUpdatePackage())");
    expect(registerUpdatePackage(once)).toBe(once);
    expect(() => registerUpdatePackage("class MainApplication")).toThrow();
  });

  test("declares one non-exported install receiver and the install permission", () => {
    const application = addInstallReceiver({
      receiver: [{ $: { "android:name": "other.Receiver" } }],
    });
    expect(application.receiver).toEqual([
      { $: { "android:name": "other.Receiver" } },
      {
        $: {
          "android:name": "net.kalny.namko.NamkoApkInstallReceiver",
          "android:exported": "false",
        },
      },
    ]);
    expect(addInstallReceiver(application)).toEqual(application);
    expect(PERMISSIONS).toContain("android.permission.REQUEST_INSTALL_PACKAGES");
  });

  test("native sources match the JavaScript bridge and verify every install", () => {
    const sources = nativeSources();
    const updater = sources["NamkoApkUpdaterModule.kt"];
    expect(Arr.sort(Record.keys(sources), Order.String)).toEqual([
      "NamkoApkUpdaterModule.kt",
      "NamkoAppInfoModule.kt",
      "NamkoUpdatePackage.kt",
    ]);
    expect(sources["NamkoAppInfoModule.kt"]).toContain(`"${appInfoModuleName}"`);
    expect(updater).toContain(`override fun getName() = "${apkUpdaterModuleName}"`);
    expect(updater).toContain(`.emit("${apkProgressEvent}"`);
    for (const check of [
      "sameOrigin(source, origin)",
      "instanceFollowRedirects = false",
      'check(written == apk.size && digest.hex() == apk.sha) { "APK failed size or SHA-256 verification" }',
      "archive.packageName == context.packageName",
      "archive.longVersionCode > installed.longVersionCode",
      "sameSigner(installed.signers().first, candidate, lineage)",
      "USER_ACTION_REQUIRED",
      'check(digest.hex() == sha) { "Cached APK failed SHA-256 verification" }',
    ]) {
      expect(updater).toContain(check);
    }
    for (const source of Record.values(sources)) {
      expect(Str.startsWith("package net.kalny.namko\n")(source)).toBe(true);
    }
  });
});
