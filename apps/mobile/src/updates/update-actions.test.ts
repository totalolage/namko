import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import type { NativeReleaseCheck, NativeUpdateOffer } from "./native-release";
import type { OtaUpdateReloadSource, OtaUpdateSource } from "./ota-update";
import { manualDownloadPath, UpdateActions } from "./update-actions";
import type { UpdateActivity } from "./update-activity";
import { makeFakeUpdater, releaseOffer } from "./update-fixture";
import { makeUpgradeStore } from "./upgrade-floors";

const origin = "https://namko.test";

const makeUpdates = (available: boolean) => {
  const log: string[] = [];
  const updates: OtaUpdateSource & OtaUpdateReloadSource = {
    checkForUpdateAsync: () =>
      Promise.resolve({ isAvailable: available, isRollBackToEmbedded: false }),
    fetchUpdateAsync: () =>
      Promise.resolve(
        available
          ? ({ isNew: true, isRollBackToEmbedded: false, manifest: { id: "ota-2" } } as const)
          : ({ isNew: false, isRollBackToEmbedded: false } as const),
      ),
    reloadAsync: () => {
      log.push("reload");
      return Promise.resolve();
    },
  };
  return { updates, log };
};

const setup = (
  options: {
    readonly build?: string;
    readonly managedBy?: string | null;
    readonly release?: NativeUpdateOffer;
    readonly lookup?: NativeReleaseCheck;
    readonly otaAvailable?: boolean;
    readonly withUpdater?: boolean;
    readonly fake?: ReturnType<typeof makeFakeUpdater>;
  } = {},
) => {
  const store = makeUpgradeStore({ build: options.build ?? "4", jsApiVersion: 1 });
  const fake = options.fake ?? makeFakeUpdater({ cached: true });
  const ota = makeUpdates(options.otaAvailable === true);
  const opened: string[] = [];
  const checks: NativeReleaseCheck[] = [];
  const activity: UpdateActivity[] = [];
  const actions = new UpdateActions({
    updater: options.withUpdater === false ? undefined : fake.updater,
    updates: ota.updates,
    store,
    installedBuildVersion: options.build ?? "4",
    managedBy: options.managedBy ?? null,
    origin,
    release: () => options.release,
    lookupRelease: Effect.succeed(options.lookup ?? { kind: "unknown" }),
    onReleaseCheck: (check) => checks.push(check),
    openUrl: (url) =>
      Effect.sync(() => {
        opened.push(url);
      }),
    reportActivity: (next) => activity.push(next),
  });
  return { store, fake, ota, opened, checks, activity, actions };
};

// The fixtures never reach the network; the client only satisfies the requirement.
const offline = HttpClient.make(() => Effect.die("unexpected HTTP request"));

const run = <A, E>(work: Effect.Effect<A, E, HttpClient.HttpClient> | undefined) => {
  if (work === undefined) throw new Error("no action");
  return Effect.runPromiseExit(work.pipe(Effect.provideService(HttpClient.HttpClient, offline)));
};

const nativeFloor = (versionCode: number) => ({
  minSupportedVersionCode: versionCode,
  minSupportedJsApiVersion: 0,
});

describe("optional prompts", () => {
  test("installs an offered APK and reloads into a ready OTA update", async () => {
    const { actions, fake, ota } = setup();
    const offer = releaseOffer(5);
    expect(
      Exit.isSuccess(await run(actions.accept({ kind: "native-release", ...offer }, undefined))),
    ).toBe(true);
    expect(fake.log).toEqual(["install /cache/updates/5.apk"]);

    expect(
      Exit.isSuccess(
        await run(actions.accept({ kind: "ota-update", updateId: "ota-2" }, undefined)),
      ),
    ).toBe(true);
    expect(ota.log).toEqual(["reload"]);
    expect(actions.accept(undefined, undefined)).toBeUndefined();
    expect(actions.applyRequiredJs(undefined)).toBeUndefined();
  });

  test("hands the APK to the browser when the build has no native updater", async () => {
    const { actions, opened } = setup({ withUpdater: false });
    await run(actions.accept({ kind: "native-release", ...releaseOffer(5) }, undefined));
    expect(opened).toEqual([`${origin}/api/mobile/releases/0.5.0/apk`]);
  });

  test("never installs an APK that is not newer than the installed build", async () => {
    const { actions, fake } = setup({ build: "5" });
    const exit = await run(
      actions.accept({ kind: "native-release", ...releaseOffer(5) }, undefined),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(fake.log).toEqual([]);
  });
});

describe("required JS updates", () => {
  test("reload into a compatible OTA update", async () => {
    const { actions, store, ota } = setup({ otaAvailable: true });
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 2 });
    expect(Exit.isSuccess(await run(actions.applyRequiredJs(undefined)))).toBe(true);
    expect(ota.log).toEqual(["reload"]);
  });

  test("become a native requirement when only a newer APK reaches the floor", async () => {
    const lookup = { kind: "newer", offer: releaseOffer(6) } as const;
    const { actions, store, checks, ota } = setup({ lookup });
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 2 });
    expect(Exit.isSuccess(await run(actions.accept(undefined, undefined)))).toBe(true);
    expect(ota.log).toEqual([]);
    expect(checks).toEqual([lookup]);
    expect(store.get()).toMatchObject({ reason: "native", minSupportedVersionCode: 6 });
  });

  test("fail for a retry when neither an OTA update nor an APK exists", async () => {
    const { actions, store } = setup({ lookup: { kind: "current" } });
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 2 });
    expect(Exit.isFailure(await run(actions.applyRequiredJs(undefined)))).toBe(true);
    expect(store.get()?.reason).toBe("js");
  });
});

describe("required native updates", () => {
  test("install a known compatible release without another lookup", async () => {
    const { actions, store, fake, checks } = setup({ release: releaseOffer(6) });
    store.report(nativeFloor(6));
    expect(Exit.isSuccess(await run(actions.accept(undefined, undefined)))).toBe(true);
    expect(fake.log).toEqual(["install /cache/updates/6.apk"]);
    expect(checks).toEqual([]);
  });

  test("look up a release when the known one is below the floor, failing when none reaches it", async () => {
    const found = setup({
      release: releaseOffer(5),
      lookup: { kind: "newer", offer: releaseOffer(7) },
    });
    found.store.report(nativeFloor(6));
    expect(Exit.isSuccess(await run(found.actions.accept(undefined, undefined)))).toBe(true);
    expect(found.fake.log).toEqual(["install /cache/updates/7.apk"]);

    const missing = setup({ release: releaseOffer(5), lookup: { kind: "current" } });
    missing.store.report(nativeFloor(6));
    expect(Exit.isFailure(await run(missing.actions.accept(undefined, undefined)))).toBe(true);
    expect(missing.fake.log).toEqual([]);
  });

  test("open the updater that manages the install", async () => {
    const obtainium = setup({
      managedBy: "dev.imranr.obtainium",
      release: { ...releaseOffer(6), obtainiumUrl: "https://obtainium.test/add" },
    });
    obtainium.store.report(nativeFloor(6));
    await run(obtainium.actions.accept(undefined, undefined));
    expect(obtainium.fake.log).toEqual([
      "installer dev.imranr.obtainium https://obtainium.test/add",
    ]);

    const fdroid = setup({ managedBy: "org.fdroid.fdroid", release: releaseOffer(6) });
    fdroid.store.report(nativeFloor(6));
    await run(fdroid.actions.accept(undefined, undefined));
    expect(fdroid.fake.log).toEqual([
      `installer org.fdroid.fdroid ${origin}/api/mobile/releases/0.6.0/apk`,
    ]);

    const unknown = setup({ managedBy: "com.android.vending", withUpdater: false });
    unknown.store.report(nativeFloor(6));
    await run(unknown.actions.accept(undefined, undefined));
    expect(unknown.opened).toEqual([new URL(manualDownloadPath, origin).href]);
  });
});

describe("install permission recovery", () => {
  test("waits for permission and resumes when the user returns with it granted", async () => {
    const fake = makeFakeUpdater({ cached: true, canInstall: false });
    const { actions, activity } = setup({ fake });
    await run(actions.accept({ kind: "native-release", ...releaseOffer(5) }, undefined));
    expect(fake.log).toEqual(["settings"]);
    expect(activity.at(-1)).toEqual({ kind: "permission" });
    expect(actions.hasPendingPermission()).toBe(true);

    fake.state.canInstall = true;
    expect(Exit.isSuccess(await run(actions.resumeAfterPermission()))).toBe(true);
    expect(fake.log).toEqual(["settings", "install /cache/updates/5.apk"]);
    expect(actions.hasPendingPermission()).toBe(false);
    expect(actions.resumeAfterPermission()).toBeUndefined();
  });

  test("reports a declined permission and drops an offer a JS requirement replaced", async () => {
    const declined = makeFakeUpdater({ cached: true, canInstall: false });
    const first = setup({ fake: declined });
    await run(first.actions.accept({ kind: "native-release", ...releaseOffer(5) }, undefined));
    expect(Exit.isFailure(await run(first.actions.resumeAfterPermission()))).toBe(true);

    const replaced = setup({ fake: makeFakeUpdater({ cached: true, canInstall: false }) });
    await run(replaced.actions.accept({ kind: "native-release", ...releaseOffer(5) }, undefined));
    replaced.store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 2 });
    expect(replaced.actions.resumeAfterPermission()).toBeUndefined();
  });
});

describe("fallbackUrl", () => {
  test("offers the APK download for an eligible offer and the website after a failed requirement", () => {
    const optional = setup();
    const prompt = { kind: "native-release" as const, ...releaseOffer(5) };
    expect(optional.actions.fallbackUrl(prompt, { kind: "idle" })).toBe(
      `${origin}/api/mobile/releases/0.5.0/apk`,
    );
    expect(optional.actions.fallbackUrl({ kind: "roll-back" }, { kind: "error" })).toBeUndefined();

    const native = setup({ release: releaseOffer(4) });
    native.store.report(nativeFloor(6));
    expect(native.actions.fallbackUrl(undefined, { kind: "idle" })).toBeUndefined();
    expect(native.actions.fallbackUrl(undefined, { kind: "error" })).toBe(
      `${origin}/?install=android`,
    );

    const compatible = setup({ release: releaseOffer(6) });
    compatible.store.report(nativeFloor(6));
    expect(compatible.actions.fallbackUrl(undefined, { kind: "idle" })).toBe(
      `${origin}/api/mobile/releases/0.6.0/apk`,
    );
  });
});
