import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { ApkUpdater } from "./apk-updater";
import type { NativeUpdateOffer } from "./native-release";
import { MobileBridgeError } from "./ota-update";

export const releaseOffer = (versionCode: number): NativeUpdateOffer => ({
  version: `0.${versionCode}.0`,
  versionCode,
  apkUrl: `/api/mobile/releases/0.${versionCode}.0/apk`,
  apkSha256: Str.repeat(64)("c"),
  sizeBytes: 1000,
});

/** A stand-in for the native updater that records what the app asked Android to do. */
export function makeFakeUpdater(
  options: {
    readonly cached?: boolean;
    readonly unmetered?: boolean;
    readonly canInstall?: boolean;
    readonly downloadFails?: boolean;
    readonly installFails?: boolean;
  } = {},
) {
  const state = {
    cached: options.cached === true,
    unmetered: options.unmetered === true,
    canInstall: options.canInstall !== false,
    downloadFails: options.downloadFails === true,
    installFails: options.installFails === true,
  };
  const log: string[] = [];
  let progress: ((fraction: number) => void) | undefined;
  const bridgeFailure = (message: string) =>
    Effect.fail(MobileBridgeError.make({ cause: new Error(message) }));
  const updater: ApkUpdater = {
    isOnUnmeteredNetwork: () => Effect.sync(() => state.unmetered),
    cachedPath: (offer) =>
      Effect.sync(() => (state.cached ? `/cache/updates/${offer.versionCode}.apk` : null)),
    download: ({ offer, url, unmeteredOnly }) =>
      Effect.suspend(() => {
        log.push(`download ${url} unmetered=${unmeteredOnly}`);
        progress?.(0.5);
        if (state.downloadFails) return bridgeFailure("APK_DOWNLOAD");
        state.cached = true;
        return Effect.succeed(`/cache/updates/${offer.versionCode}.apk`);
      }),
    canInstall: () => Effect.sync(() => state.canInstall),
    openPermissionSettings: () =>
      Effect.sync(() => {
        log.push("settings");
      }),
    install: (path) =>
      Effect.suspend(() => {
        log.push(`install ${path}`);
        return bridgeFailure("APK_INSTALL_ABORTED").pipe(
          Effect.when(Effect.sync(() => state.installFails)),
          Effect.asVoid,
        );
      }),
    openInstaller: (packageName, url) =>
      Effect.sync(() => {
        log.push(`installer ${packageName} ${url}`);
      }),
    listen: (_versionCode, onProgress) => {
      progress = onProgress;
      log.push("listen");
      return {
        remove: () => {
          progress = undefined;
          log.push("unlisten");
        },
      };
    },
  };
  return { updater, log, state };
}

/** A fixture release server for `/api/mobile/releases/latest` on a free local port. */
export const startReleaseServer = () => {
  const requests: string[] = [];
  let latest: () => Response = () => new Response(null, { status: 404 });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      requests.push(path);
      if (path === "/api/sync/pull" && request.headers.get("x-namko-app-version") === "4/1")
        return Response.json(
          { _tag: "UpgradeRequired", minSupportedVersionCode: 6, minSupportedJsApiVersion: 1 },
          { status: 426 },
        );
      return path === "/api/mobile/releases/latest"
        ? latest()
        : new Response(null, { status: 404 });
    },
  });
  return {
    origin: server.url.origin,
    requests,
    serve: (respond: () => Response) => {
      latest = respond;
    },
    publish: (release: NativeUpdateOffer) => {
      latest = () => Response.json(release);
    },
    stop: () => server.stop(true),
  };
};
