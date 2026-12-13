import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  apkProgressEvent,
  decodeApkUpdater,
  type NativeModuleShape,
  type ProgressEmitter,
} from "./apk-updater";
import { readAndroidAppInfo, resolveApiOrigin } from "./app-info";

const sha = Str.repeat(64)("b");

const release = {
  version: "0.2.0",
  versionCode: 2,
  apkUrl: "/api/mobile/releases/0.2.0/apk",
  apkSha256: sha,
  sizeBytes: 321,
};

const makeEmitter = () => {
  const listeners = new Map<string, (payload: Schema.Json) => void>();
  const emitter: ProgressEmitter = {
    addListener: (event, listener) => {
      listeners.set(event, listener);
      return { remove: () => listeners.delete(event) };
    },
  };
  return {
    emitter,
    emit: (payload: Schema.Json) => listeners.get(apkProgressEvent)?.(payload),
    listeners,
  };
};

const makeNative = (answers: Partial<Record<string, Schema.Json>> = {}) => {
  const calls: Array<readonly [string, ReadonlyArray<Schema.Json>]> = [];
  const method =
    (name: string) =>
    (...args: ReadonlyArray<Schema.Json>) => {
      calls.push([name, args]);
      return Promise.resolve(answers[name] ?? null);
    };
  const module: NativeModuleShape = {
    isOnUnmeteredNetwork: method("isOnUnmeteredNetwork"),
    getCachedApkPath: method("getCachedApkPath"),
    downloadAndVerifyApk: method("downloadAndVerifyApk"),
    canRequestPackageInstalls: method("canRequestPackageInstalls"),
    openInstallPermissionSettings: method("openInstallPermissionSettings"),
    installApk: method("installApk"),
    openInstallerApp: method("openInstallerApp"),
  };
  return { module, calls };
};

describe("decodeApkUpdater", () => {
  test("is unavailable off Android or without every native method", () => {
    const { emitter } = makeEmitter();
    const { module } = makeNative();
    expect(decodeApkUpdater({ platform: "web", nativeModule: module, emitter })).toBeUndefined();
    expect(
      decodeApkUpdater({ platform: "android", nativeModule: undefined, emitter }),
    ).toBeUndefined();
    expect(
      decodeApkUpdater({
        platform: "android",
        nativeModule: { ...module, installApk: null },
        emitter,
      }),
    ).toBeUndefined();
  });

  test("passes the verified identity and origin to native calls and decodes answers", async () => {
    const { emitter } = makeEmitter();
    const { module, calls } = makeNative({
      isOnUnmeteredNetwork: true,
      getCachedApkPath: "/cache/updates/2.apk",
      downloadAndVerifyApk: "/cache/updates/2.apk",
      canRequestPackageInstalls: false,
    });
    const updater = decodeApkUpdater({ platform: "android", nativeModule: module, emitter });
    if (updater === undefined) throw new Error("updater missing");
    const results = await Effect.runPromise(
      Effect.all(
        [
          updater.isOnUnmeteredNetwork(),
          updater.cachedPath(release),
          updater.download({
            offer: release,
            url: "https://namko.test/api/mobile/releases/0.2.0/apk",
            origin: "https://namko.test",
            unmeteredOnly: true,
          }),
          updater.canInstall(),
          updater.openPermissionSettings(),
          updater.install("/cache/updates/2.apk"),
          updater.openInstaller("dev.imranr.obtainium", null),
        ],
        { concurrency: 1 },
      ),
    );
    expect(results.slice(0, 4)).toEqual([
      true,
      "/cache/updates/2.apk",
      "/cache/updates/2.apk",
      false,
    ]);
    expect(calls).toEqual([
      ["isOnUnmeteredNetwork", []],
      ["getCachedApkPath", [2, sha, 321]],
      [
        "downloadAndVerifyApk",
        [
          "https://namko.test/api/mobile/releases/0.2.0/apk",
          "https://namko.test",
          2,
          sha,
          321,
          true,
        ],
      ],
      ["canRequestPackageInstalls", []],
      ["openInstallPermissionSettings", []],
      ["installApk", ["/cache/updates/2.apk"]],
      ["openInstallerApp", ["dev.imranr.obtainium", null]],
    ]);
  });

  test("fails on a malformed native answer or a rejected native promise", async () => {
    const { emitter } = makeEmitter();
    const { module } = makeNative({ getCachedApkPath: "" });
    const updater = decodeApkUpdater({
      platform: "android",
      nativeModule: { ...module, installApk: () => Promise.reject(new Error("APK_INSTALL")) },
      emitter,
    });
    if (updater === undefined) throw new Error("updater missing");
    expect(Exit.isFailure(await Effect.runPromiseExit(updater.cachedPath(release)))).toBe(true);
    expect(Exit.isFailure(await Effect.runPromiseExit(updater.install("/x.apk")))).toBe(true);
  });

  test("reports clamped progress for the matching version only", () => {
    const { emitter, emit, listeners } = makeEmitter();
    const { module } = makeNative();
    const updater = decodeApkUpdater({ platform: "android", nativeModule: module, emitter });
    if (updater === undefined) throw new Error("updater missing");
    const seen: number[] = [];
    const subscription = updater.listen(2, (fraction) => seen.push(fraction));
    emit({ versionCode: 3, fraction: 0.5 });
    emit({ versionCode: 2, fraction: 0.25 });
    emit({ versionCode: 2, fraction: 1.5 });
    emit({ versionCode: 2, fraction: -1 });
    emit({ versionCode: 2 });
    expect(seen).toEqual([0.25, 1, 0]);
    subscription.remove();
    expect(listeners.size).toBe(0);
  });
});

describe("readAndroidAppInfo", () => {
  test("reads the native constants on Android and nothing elsewhere", () => {
    const nativeModule = { versionCode: "7", installingPackageName: "org.fdroid.fdroid" };
    expect(readAndroidAppInfo({ platform: "android", nativeModule })).toEqual(nativeModule);
    expect(readAndroidAppInfo({ platform: "android", nativeModule: {} })).toEqual({
      versionCode: null,
      installingPackageName: null,
    });
    expect(readAndroidAppInfo({ platform: "android", nativeModule: { versionCode: 7 } })).toEqual({
      versionCode: null,
      installingPackageName: null,
    });
    expect(readAndroidAppInfo({ platform: "web", nativeModule })).toEqual({
      versionCode: null,
      installingPackageName: null,
    });
  });
});

describe("resolveApiOrigin", () => {
  test("accepts only an HTTPS origin from expo.extra", () => {
    expect(resolveApiOrigin({ apiOrigin: "https://namko.f8y.dev/app" })).toBe(
      "https://namko.f8y.dev",
    );
    expect(resolveApiOrigin({ apiOrigin: "http://namko.f8y.dev" })).toBeUndefined();
    expect(resolveApiOrigin({ apiOrigin: "not a url" })).toBeUndefined();
    expect(resolveApiOrigin({})).toBeUndefined();
    expect(resolveApiOrigin(undefined)).toBeUndefined();
  });
});
