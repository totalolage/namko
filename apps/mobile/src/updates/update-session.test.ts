import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { setLocale } from "../locale";
import { versionedClient } from "../runtime/versioned-http";
import type { OtaFetchResult } from "./ota-update";
import type { AppStateSource } from "./update-check";
import { optionalAction } from "./update-copy";
import { makeFakeUpdater, releaseOffer, startReleaseServer } from "./update-fixture";
import { type ForkEffect, UpdateSession, type UpdateSessionEnvironment } from "./update-session";
import { appVersionHeaders, makeUpgradeStore } from "./upgrade-floors";

const servers: Array<ReturnType<typeof startReleaseServer>> = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

const waitFor = (condition: () => boolean, label: string) =>
  Effect.runPromise(
    Effect.sync(condition).pipe(
      Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("5 millis") }),
      Effect.timeoutOrElse({
        duration: "2 seconds",
        orElse: () => Effect.die(`Timed out waiting for ${label}`),
      }),
    ),
  );

const makeAppState = () => {
  const listeners = new Set<(state: string) => void>();
  const appState: AppStateSource = {
    addEventListener: (_type, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  return {
    appState,
    emit: (state: string) => {
      for (const listener of listeners) listener(state);
    },
    listeners,
  };
};

const makeFork = (http: typeof FetchHttpClient.layer) => {
  const fibers: Array<Fiber.Fiber<void>> = [];
  const fork: ForkEffect = (effect) => {
    const fiber = Effect.runFork(effect.pipe(Effect.provide(http)));
    fibers.push(fiber);
    return () => {
      fiber.pipe(Fiber.interrupt, Effect.runFork);
    };
  };
  return { fork, fibers };
};

const makeUpdates = (
  options: {
    readonly enabled?: boolean;
    readonly check?: () => Promise<{ isAvailable: boolean; isRollBackToEmbedded: boolean }>;
    readonly fetch?: () => Promise<OtaFetchResult>;
  } = {},
) => {
  const log: string[] = [];
  return {
    log,
    updates: {
      isEnabled: options.enabled !== false,
      isEmbeddedLaunch: true,
      restartCount: 0,
      checkForUpdateAsync: () => {
        log.push("check");
        return (
          options.check?.() ?? Promise.resolve({ isAvailable: false, isRollBackToEmbedded: false })
        );
      },
      fetchUpdateAsync: () => {
        log.push("fetch");
        return options.fetch?.() ?? Promise.resolve({ isNew: false, isRollBackToEmbedded: false });
      },
      reloadAsync: () => {
        log.push("reload");
        return Promise.resolve();
      },
    },
  };
};

const newUpdate: OtaFetchResult = {
  isNew: true,
  isRollBackToEmbedded: false,
  manifest: { id: "ota-7" },
};

const setup = (
  options: {
    readonly platform?: string;
    readonly dev?: boolean;
    readonly build?: string;
    readonly installer?: string | null;
    readonly updates?: ReturnType<typeof makeUpdates>;
    readonly httpsRelease?: ReturnType<typeof releaseOffer>;
    readonly fake?: ReturnType<typeof makeFakeUpdater>;
  } = {},
) => {
  const server = startReleaseServer();
  servers.push(server);
  let now = 1_000_000;
  const appState = makeAppState();
  const ota = options.updates ?? makeUpdates();
  const fake = options.fake ?? makeFakeUpdater({ cached: true });
  const store = makeUpgradeStore({ build: options.build ?? "4", jsApiVersion: 1 });
  const http = versionedClient({
    store,
    versions: appVersionHeaders({
      platform: "android",
      jsApiVersion: 1,
      versionCode: options.build ?? "4",
    }),
  }).pipe(Layer.provide(FetchHttpClient.layer));
  const release = options.httpsRelease;
  const forks = makeFork(
    release === undefined
      ? http
      : Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(release))),
          ),
        ),
  );
  const opened: string[] = [];
  const env: UpdateSessionEnvironment = {
    platform: options.platform ?? "android",
    dev: options.dev === true,
    origin: release === undefined ? server.origin : "https://namko.test",
    updates: ota.updates,
    appInfo: {
      versionCode: options.build ?? "4",
      installingPackageName: options.installer ?? null,
    },
    updater: fake.updater,
    store,
    appState: appState.appState,
    now: () => now,
    openUrl: (url) =>
      Effect.sync(() => {
        opened.push(url);
      }),
    fork: forks.fork,
    launchTimeoutsMs: { check: 50, download: 30 },
  };
  const session = new UpdateSession(env);
  return {
    server,
    http,
    session,
    store,
    ota,
    fake,
    appState,
    opened,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

describe("cold start", () => {
  test("an offline launch opens the cached app", async () => {
    const updates = makeUpdates({ check: () => Promise.reject(new Error("offline")) });
    const { session, server } = setup({ updates });
    expect(session.snapshot().gate).toBe("checking");
    const stop = session.start();
    await waitFor(() => session.snapshot().gate === "ready", "ready gate");
    await waitFor(() => server.requests.length === 1, "release lookup");
    expect(session.snapshot().prompt).toBeUndefined();
    stop();
  });

  test("a slow download opens the app and offers the update later without reloading", async () => {
    const download = Promise.withResolvers<OtaFetchResult>();
    const updates = makeUpdates({
      check: () => Promise.resolve({ isAvailable: true, isRollBackToEmbedded: false }),
      fetch: () => download.promise,
    });
    const { session } = setup({ updates });
    const stop = session.start();
    await waitFor(() => session.snapshot().gate === "ready", "ready after timeout");
    expect(session.snapshot().prompt).toBeUndefined();
    download.resolve(newUpdate);
    await waitFor(() => session.snapshot().prompt !== undefined, "late prompt");
    expect(session.snapshot().prompt).toEqual({ kind: "ota-update", updateId: "ota-7" });
    expect(updates.log).toEqual(["check", "fetch"]);

    session.accept();
    await waitFor(() => updates.log.includes("reload"), "reload on accept");
    stop();
  });

  test("a quick download reloads once before the app opens", async () => {
    const updates = makeUpdates({
      check: () => Promise.resolve({ isAvailable: true, isRollBackToEmbedded: false }),
      fetch: () => Promise.resolve(newUpdate),
    });
    const { session } = setup({ updates });
    const stop = session.start();
    await waitFor(() => updates.log.includes("reload"), "reload");
    expect(Arr.filter(updates.log, (entry) => entry === "reload")).toHaveLength(1);
    stop();
  });

  test.each([{ platform: "web" }, { dev: true }])("%o skips update work", async (options) => {
    const { session, server, ota } = setup(options);
    expect(session.snapshot().gate).toBe("ready");
    const stop = session.start();
    await Bun.sleep(20);
    expect(server.requests).toEqual([]);
    expect(ota.log).toEqual([]);
    stop();
  });
});

describe("required upgrades", () => {
  test("a 426 pauses sync but a subsequent install can still look up the new APK", async () => {
    const { session, server, fake, http } = setup();
    const stop = session.start();
    await waitFor(
      () => session.snapshot().gate === "ready" && server.requests.length === 1,
      "initial check",
    );
    const pull = HttpClient.get(`${server.origin}/api/sync/pull`).pipe(Effect.provide(http));
    const response = await Effect.runPromise(pull);
    expect(response.status).toBe(426);
    expect(session.snapshot().gate).toBe("required");
    const blocked = await Effect.runPromiseExit(pull);
    expect(blocked._tag).toBe("Failure");
    server.publish(releaseOffer(6));
    session.accept();
    await waitFor(() => fake.log.includes("install /cache/updates/6.apk"), "install after 426");
    expect(server.requests).toEqual([
      "/api/mobile/releases/latest",
      "/api/sync/pull",
      "/api/mobile/releases/latest",
    ]);
    stop();
  });

  test("a JS floor with no compatible OTA can still discover the required native update", async () => {
    const { session, server, store, fake } = setup();
    const stop = session.start();
    await waitFor(
      () => session.snapshot().gate === "ready" && server.requests.length === 1,
      "initial check",
    );
    server.publish(releaseOffer(6));
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 2 });
    await waitFor(() => session.snapshot().requirement?.reason === "native", "native recovery");
    expect(session.snapshot().requirement?.minSupportedVersionCode).toBe(6);
    session.accept();
    await waitFor(
      () => fake.log.includes("install /cache/updates/6.apk"),
      "install on new runtime",
    );
    stop();
  });

  test("a release floor blocks the app and installs the required APK", async () => {
    const { session, server, fake } = setup();
    server.publish({ ...releaseOffer(6), minSupportedVersionCode: 6 });
    const stop = session.start();
    await waitFor(() => session.snapshot().gate === "required", "required gate");
    expect(session.snapshot().requirement?.reason).toBe("native");
    expect(session.snapshot().fallbackUrl).toBeUndefined();
    session.accept();
    await waitFor(() => fake.log.includes("install /cache/updates/6.apk"), "install");
    await waitFor(() => session.snapshot().activity.kind === "idle", "idle after install");
    stop();
  });

  test("a failed required install offers a retry and the browser download", async () => {
    const fake = makeFakeUpdater({ cached: true, installFails: true });
    const { session, server, opened } = setup({ fake });
    server.publish({ ...releaseOffer(6), minSupportedVersionCode: 6 });
    const stop = session.start();
    await waitFor(() => session.snapshot().gate === "required", "required gate");
    session.accept();
    await waitFor(() => session.snapshot().activity.kind === "error", "error");
    // The fixture serves plain HTTP, so the APK link falls back to the website.
    expect(session.snapshot().fallbackUrl).toBe(`${server.origin}/?install=android`);
    session.openFallback();
    await waitFor(() => opened.length === 1, "browser fallback");
    stop();
  });

  test("a 426 requiring a newer JS API reloads into the OTA update once the launch settles", async () => {
    let available = false;
    const updates = makeUpdates({
      check: () => Promise.resolve({ isAvailable: available, isRollBackToEmbedded: false }),
      fetch: () => Promise.resolve(newUpdate),
    });
    const { session, store } = setup({ updates });
    const stop = session.start();
    await waitFor(() => session.snapshot().gate === "ready", "ready");
    available = true;
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 2 });
    expect(session.snapshot().gate).toBe("updating");
    await waitFor(() => updates.log.includes("reload"), "required reload");
    store.report({ minSupportedVersionCode: 0, minSupportedJsApiVersion: 3 });
    await Bun.sleep(20);
    expect(Arr.filter(updates.log, (entry) => entry === "reload")).toHaveLength(1);
    stop();
  });
});

describe("optional updates", () => {
  test("background progress precedes the install action and accepting reuses the verified file", async () => {
    const fake = makeFakeUpdater({ unmetered: true });
    const { session } = setup({ fake, httpsRelease: releaseOffer(5) });
    const fractions: number[] = [];
    const unsubscribe = session.subscribe(() => {
      const { backgroundProgress, prompt } = session.snapshot();
      if (backgroundProgress === undefined) return;
      expect(prompt).toBeUndefined();
      expect(backgroundProgress.offer).toEqual(releaseOffer(5));
      fractions.push(backgroundProgress.fraction);
    });
    const stop = session.start();
    await waitFor(() => session.snapshot().prompt?.kind === "native-release", "prepared prompt");
    expect(fractions).toContain(0.5);
    expect(session.snapshot().fallbackUrl).toBeUndefined();
    expect(session.snapshot().backgroundProgress).toBeUndefined();
    expect(session.snapshot().downloadRequired).toBe(false);
    session.accept();
    await waitFor(() => fake.log.includes("install /cache/updates/5.apk"), "install");
    expect(fake.log).toEqual([
      "listen",
      "download https://namko.test/api/mobile/releases/0.5.0/apk unmetered=true",
      "unlisten",
      "install /cache/updates/5.apk",
    ]);
    unsubscribe();
    stop();
  });

  test("a dismissed metered offer stays hidden when Wi-Fi later downloads it", async () => {
    const fake = makeFakeUpdater();
    const { session, appState, advance } = setup({ fake, httpsRelease: releaseOffer(5) });
    const stop = session.start();
    await waitFor(() => session.snapshot().downloadRequired, "metered offer");
    session.dismiss();
    const visible: string[] = [];
    const unsubscribe = session.subscribe(() => {
      const { prompt, backgroundProgress } = session.snapshot();
      if (prompt !== undefined || backgroundProgress !== undefined) visible.push("banner");
    });
    fake.state.unmetered = true;
    advance(16 * 60 * 1000);
    appState.emit("active");
    await waitFor(() => fake.log.includes("unlisten"), "background download");
    unsubscribe();
    stop();
    expect(visible).toEqual([]);
  });

  for (const [locale, label] of [
    ["cs", "Aktualizovat"],
    ["uk", "Оновити"],
  ] as const) {
    test(`the ${locale} install label stays stable across completion`, async () => {
      const fake = makeFakeUpdater({ unmetered: true });
      const { session } = setup({ fake, httpsRelease: releaseOffer(5) });
      setLocale(locale);
      const labels = new Set<string>();
      const unsubscribe = session.subscribe(() => {
        const snapshot = session.snapshot();
        if (snapshot.backgroundProgress !== undefined) labels.add(optionalAction(snapshot));
      });
      const stop = session.start();
      try {
        await waitFor(() => session.snapshot().prompt?.kind === "native-release", "ready offer");
        expect([...labels]).toEqual([label]);
        expect(optionalAction(session.snapshot())).toBe(label);
      } finally {
        unsubscribe();
        stop();
        setLocale("cs");
      }
    });
  }

  test("an uncached metered offer asks for a download without transferring bytes", async () => {
    const fake = makeFakeUpdater();
    const { session, server } = setup({ fake });
    server.publish(releaseOffer(5));
    const stop = session.start();
    await waitFor(() => session.snapshot().prompt?.kind === "native-release", "download prompt");
    expect(session.snapshot().downloadRequired).toBe(true);
    expect(session.snapshot().backgroundProgress).toBeUndefined();
    expect(fake.log).toEqual([]);
    stop();
  });

  test("offers a verified cached APK, then remembers a dismissal for the session", async () => {
    const fake = makeFakeUpdater({ cached: true, unmetered: true });
    const { session, server, appState, advance } = setup({ fake });
    server.publish(releaseOffer(5));
    const stop = session.start();
    await waitFor(() => session.snapshot().prompt?.kind === "native-release", "native prompt");
    expect(fake.log).toEqual([]);
    expect(session.snapshot().downloadRequired).toBe(false);
    session.dismiss();
    expect(session.snapshot().prompt).toBeUndefined();
    advance(16 * 60 * 1000);
    appState.emit("active");
    await waitFor(() => server.requests.length === 2, "foreground check");
    await Bun.sleep(20);
    expect(session.snapshot().prompt).toBeUndefined();
    stop();
  });

  test("an app managed by an updater gets no in-app APK banner", async () => {
    const { session, server, fake } = setup({ installer: "org.fdroid.fdroid" });
    server.publish(releaseOffer(5));
    const stop = session.start();
    await waitFor(() => server.requests.length === 1, "lookup");
    await Bun.sleep(20);
    expect(session.snapshot().prompt).toBeUndefined();
    expect(fake.log).toEqual([]);
    stop();
  });

  test("resumes the install when the user returns from granting permission", async () => {
    const fake = makeFakeUpdater({ cached: true, canInstall: false });
    const { session, server, appState } = setup({ fake });
    server.publish(releaseOffer(5));
    const stop = session.start();
    await waitFor(() => session.snapshot().prompt !== undefined, "prompt");
    session.accept();
    await waitFor(() => session.snapshot().activity.kind === "permission", "permission");
    expect(fake.log).toEqual(["settings"]);
    fake.state.canInstall = true;
    appState.emit("active");
    await waitFor(() => fake.log.includes("install /cache/updates/5.apk"), "resumed install");
    stop();
  });

  test("stopping the session removes its listeners", () => {
    const { session, appState } = setup();
    const stop = session.start();
    expect(appState.listeners.size).toBe(2);
    stop();
    expect(appState.listeners.size).toBe(0);
  });
});
