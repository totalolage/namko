import { describe, expect, test } from "bun:test";
import * as Str from "effect/String";
import type { NativeUpdateOffer } from "./native-release";
import {
  appVersionHeaders,
  canInstallOffer,
  compatibleApk,
  JS_API_VERSION,
  makeUpgradeStore,
  observeConfigFloors,
  observeReleaseFloors,
  observeUpgradeResponse,
} from "./upgrade-floors";

const offer = (
  versionCode: number,
  floors: Partial<NativeUpdateOffer> = {},
): NativeUpdateOffer => ({
  version: `0.${versionCode}.0`,
  versionCode,
  apkUrl: `/api/mobile/releases/0.${versionCode}.0/apk`,
  apkSha256: Str.repeat(64)("a"),
  sizeBytes: 100,
  ...floors,
});

describe("makeUpgradeStore", () => {
  test("raises floors monotonically, keeps native precedence and notifies only on change", () => {
    const store = makeUpgradeStore({ build: "10", jsApiVersion: 2 });
    let notified = 0;
    const unsubscribe = store.subscribe(() => notified++);

    store.report({ minSupportedVersionCode: 5, minSupportedJsApiVersion: 1 });
    expect(store.get()).toBeUndefined();
    expect(notified).toBe(0);

    store.report({ minSupportedVersionCode: 5, minSupportedJsApiVersion: 3 });
    expect(store.get()?.reason).toBe("js");
    expect(notified).toBe(1);

    store.report({ minSupportedVersionCode: 5, minSupportedJsApiVersion: 3 });
    expect(notified).toBe(1);

    store.report({ minSupportedVersionCode: 11, minSupportedJsApiVersion: 1 });
    expect(store.get()).toEqual({
      _tag: "UpgradeRequired",
      reason: "native",
      minSupportedVersionCode: 11,
      minSupportedJsApiVersion: 3,
    });

    // A stale response cannot relax the requirement.
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 0 });
    expect(store.get()?.reason).toBe("native");
    expect(notified).toBe(2);

    unsubscribe();
    store.report({ minSupportedVersionCode: 20, minSupportedJsApiVersion: 3 });
    expect(notified).toBe(2);
  });

  test("requireNative escalates a JS requirement to the APK that reaches this runtime", () => {
    const store = makeUpgradeStore({ build: "10", jsApiVersion: 1 });
    store.report({ minSupportedVersionCode: 1, minSupportedJsApiVersion: 2 });
    store.requireNative(12);
    expect(store.get()).toEqual({
      _tag: "UpgradeRequired",
      reason: "native",
      minSupportedVersionCode: 12,
      minSupportedJsApiVersion: 2,
    });
    store.requireNative(11);
    expect(store.get()?.minSupportedVersionCode).toBe(12);
  });

  test("defaults to this bundle's JS API version", () => {
    const store = makeUpgradeStore({ build: "1" });
    store.report({ minSupportedVersionCode: 1, minSupportedJsApiVersion: JS_API_VERSION });
    expect(store.get()).toBeUndefined();
    store.report({ minSupportedVersionCode: 1, minSupportedJsApiVersion: JS_API_VERSION + 1 });
    expect(store.get()?.reason).toBe("js");
  });
});

describe("observers", () => {
  test("only a well-formed 426 body raises the floors", () => {
    const store = makeUpgradeStore({ build: "10", jsApiVersion: 1 });
    const body = {
      _tag: "UpgradeRequired",
      minSupportedVersionCode: 11,
      minSupportedJsApiVersion: 1,
    };
    observeUpgradeResponse({ store, status: 200, body });
    observeUpgradeResponse({ store, status: 426, body: { error: "old" } });
    expect(store.get()).toBeUndefined();
    observeUpgradeResponse({ store, status: 426, body });
    expect(store.get()?.reason).toBe("native");
  });

  test("config and release metadata floors feed the same store", () => {
    const store = makeUpgradeStore({ build: "10", jsApiVersion: 1 });
    observeConfigFloors({ store, floors: { minSupportedVersionCode: "x" } });
    expect(store.get()).toBeUndefined();
    observeConfigFloors({
      store,
      floors: { minSupportedVersionCode: 1, minSupportedJsApiVersion: 2 },
    });
    expect(store.get()?.reason).toBe("js");
    observeReleaseFloors({ store, release: offer(12) });
    expect(store.get()?.reason).toBe("js");
    observeReleaseFloors({ store, release: offer(12, { minSupportedVersionCode: 12 }) });
    expect(store.get()?.reason).toBe("native");
  });
});

describe("appVersionHeaders", () => {
  test("sends versionCode/jsApiVersion only from Android builds with a readable versionCode", () => {
    expect([
      ...appVersionHeaders({ platform: "android", versionCode: "42", jsApiVersion: 3 }),
    ]).toEqual([["X-Namko-App-Version", "42/3"]]);
    for (const versionCode of [null, "0", "4.2", "abc"]) {
      expect(appVersionHeaders({ platform: "android", versionCode }).size).toBe(0);
    }
    expect(appVersionHeaders({ platform: "web", versionCode: "42" }).size).toBe(0);
  });
});

describe("install eligibility", () => {
  test("covers every requirement, floor and installed build combination", () => {
    const requirements = [
      undefined,
      {
        _tag: "UpgradeRequired" as const,
        reason: "native" as const,
        minSupportedVersionCode: 11,
        minSupportedJsApiVersion: 1,
      },
      {
        _tag: "UpgradeRequired" as const,
        reason: "js" as const,
        minSupportedVersionCode: 1,
        minSupportedJsApiVersion: 2,
      },
    ];
    for (const requirement of requirements) {
      for (const versionCode of [9, 10, 11, 12]) {
        for (const installedBuildVersion of [null, "10"]) {
          const floor = requirement?.minSupportedVersionCode ?? 0;
          const newer = installedBuildVersion === null || versionCode > 10;
          const candidate = offer(versionCode);
          expect(compatibleApk({ requirement, offer: candidate }) !== undefined).toBe(
            versionCode >= floor,
          );
          expect(canInstallOffer({ offer: candidate, requirement, installedBuildVersion })).toBe(
            requirement?.reason !== "js" && versionCode >= floor && newer,
          );
        }
      }
    }
    expect(compatibleApk({ requirement: undefined, offer: undefined })).toBeUndefined();
  });
});
