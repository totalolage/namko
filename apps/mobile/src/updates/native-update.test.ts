import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import {
  type InstallOutcome,
  installVerifiedApk,
  prepareOptionalApk,
  resolveApkUrl,
} from "./native-update";
import type { UpdateActivity } from "./update-activity";
import { makeFakeUpdater, releaseOffer } from "./update-fixture";

const origin = "https://namko.test";
const offer = releaseOffer(5);

describe("resolveApkUrl", () => {
  test("keeps the APK on the household HTTPS origin", () => {
    expect(resolveApkUrl({ offer, origin })).toBe(`${origin}/api/mobile/releases/0.5.0/apk`);
    expect(
      resolveApkUrl({ offer: { ...releaseOffer(5), apkUrl: `${origin}/a.apk` }, origin }),
    ).toBe(`${origin}/a.apk`);
    for (const apkUrl of [
      "https://evil.test/a.apk",
      "//evil.test/a.apk",
      "http://namko.test/a.apk",
    ]) {
      expect(resolveApkUrl({ offer: { ...releaseOffer(5), apkUrl }, origin })).toBeUndefined();
    }
    expect(resolveApkUrl({ offer, origin: "http://namko.test" })).toBeUndefined();
    expect(resolveApkUrl({ offer, origin: "not a url" })).toBeUndefined();
  });
});

describe("prepareOptionalApk", () => {
  const ignore = () => undefined;
  test("background-downloads only on an unmetered network without a cached APK", async () => {
    const metered = makeFakeUpdater();
    expect(
      await Effect.runPromise(prepareOptionalApk(metered.updater, offer, origin, ignore)),
    ).toBe("download");
    expect(metered.log).toEqual([]);

    const cached = makeFakeUpdater({ cached: true, unmetered: true });
    expect(await Effect.runPromise(prepareOptionalApk(cached.updater, offer, origin, ignore))).toBe(
      "ready",
    );
    expect(cached.log).toEqual([]);

    const wifi = makeFakeUpdater({ unmetered: true });
    const fractions: number[] = [];
    expect(
      await Effect.runPromise(
        prepareOptionalApk(wifi.updater, offer, origin, (fraction) => fractions.push(fraction)),
      ),
    ).toBe("ready");
    expect(fractions).toEqual([0, 0.5]);
    expect(wifi.log).toEqual([
      "listen",
      `download ${origin}/api/mobile/releases/0.5.0/apk unmetered=true`,
      "unlisten",
    ]);

    expect(await Effect.runPromise(prepareOptionalApk(undefined, offer, origin, ignore))).toBe(
      "download",
    );
  });

  test("a download stopped by leaving Wi-Fi still offers the APK, other failures fail", async () => {
    const left = makeFakeUpdater({ unmetered: true, downloadFails: true });
    const leaving = {
      ...left.updater,
      download: (input: Parameters<typeof left.updater.download>[0]) =>
        left.updater.download(input).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              left.state.unmetered = false;
            }),
          ),
        ),
    };
    expect(await Effect.runPromise(prepareOptionalApk(leaving, offer, origin, ignore))).toBe(
      "download",
    );

    const broken = makeFakeUpdater({ unmetered: true, downloadFails: true });
    const exit = await Effect.runPromiseExit(
      prepareOptionalApk(broken.updater, offer, origin, ignore),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });

  test("refuses an APK address on another origin", async () => {
    const wifi = makeFakeUpdater({ unmetered: true });
    const exit = await Effect.runPromiseExit(
      prepareOptionalApk(
        wifi.updater,
        { ...releaseOffer(5), apkUrl: "https://evil.test/a.apk" },
        origin,
        ignore,
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(wifi.log).toEqual([]);
  });
});

describe("installVerifiedApk", () => {
  const install = (
    fake: ReturnType<typeof makeFakeUpdater>,
    options: { readonly resume?: boolean; readonly eligible?: boolean } = {},
  ) => {
    const activity: UpdateActivity[] = [];
    return Effect.runPromise(
      installVerifiedApk({
        updater: fake.updater,
        offer,
        origin,
        reportActivity: (next) => activity.push(next),
        resume: options.resume === true,
        stillEligible: () => options.eligible !== false,
      }),
    ).then((outcome: InstallOutcome) => ({ outcome, activity }));
  };

  test("downloads with progress, removes the listener and installs", async () => {
    const fake = makeFakeUpdater();
    const { outcome, activity } = await install(fake);
    expect(outcome).toBe("installed");
    expect(activity).toEqual([
      { kind: "downloading", fraction: 0 },
      { kind: "downloading", fraction: 0.5 },
      { kind: "working" },
    ]);
    expect(fake.log).toEqual([
      "listen",
      `download ${origin}/api/mobile/releases/0.5.0/apk unmetered=false`,
      "unlisten",
      "install /cache/updates/5.apk",
    ]);
  });

  test("installs a cached APK without downloading again", async () => {
    const fake = makeFakeUpdater({ cached: true });
    expect((await install(fake)).outcome).toBe("installed");
    expect(fake.log).toEqual(["install /cache/updates/5.apk"]);
  });

  test("opens the permission settings, then reports a declined resume", async () => {
    const fake = makeFakeUpdater({ cached: true, canInstall: false });
    expect((await install(fake)).outcome).toBe("permission");
    expect(fake.log).toEqual(["settings"]);
    expect((await install(fake, { resume: true })).outcome).toBe("denied");
  });

  test("stops when a newer requirement made the offer ineligible", async () => {
    const fake = makeFakeUpdater({ cached: true });
    expect((await install(fake, { eligible: false })).outcome).toBe("outdated");
    expect(fake.log).toEqual([]);
  });

  test("fails when the native download or verification fails and still unsubscribes", async () => {
    const fake = makeFakeUpdater({ downloadFails: true });
    const exit = await Effect.runPromiseExit(
      installVerifiedApk({
        updater: fake.updater,
        offer,
        origin,
        reportActivity: () => undefined,
        resume: false,
        stillEligible: () => true,
      }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(fake.log.at(-1)).toBe("unlisten");
  });
});
