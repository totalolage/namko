import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ApkUpdater } from "./apk-updater";
import type { NativeUpdateOffer } from "./native-release";
import type { UpdateActivity } from "./update-activity";

export class ApkOriginMismatch extends Schema.TaggedError<
  ApkOriginMismatch,
  { readonly brand: unique symbol }
>()("ApkOriginMismatch", { apkUrl: Schema.String }) {}

/**
 * The absolute APK address, which must be HTTPS on the household's origin.
 * Release metadata cannot redirect installation to another host.
 */
export const resolveApkUrl = ({
  offer,
  origin,
}: {
  readonly offer: NativeUpdateOffer;
  readonly origin: string;
}): string | undefined => {
  const base = URL.parse(origin);
  const resolved = URL.parse(offer.apkUrl, origin);
  const sameOrigin = base !== null && resolved !== null && resolved.origin === base.origin;
  return sameOrigin && resolved.protocol === "https:" ? resolved.href : undefined;
};

export const apkUrl = Effect.fn("apkUrl")(function* (offer: NativeUpdateOffer, origin: string) {
  const resolved = resolveApkUrl({ offer, origin });
  if (resolved === undefined) return yield* ApkOriginMismatch.make({ apkUrl: offer.apkUrl });
  return resolved;
});

/**
 * Downloads an optional APK in the background only on an unmetered network,
 * so the banner can offer an install that starts at once. A metered
 * connection waits for a tap. A download that fails after the device left
 * the unmetered network is not an error.
 */
export const prepareOptionalApk = Effect.fn("prepareOptionalApk")(function* (
  updater: ApkUpdater | undefined,
  offer: NativeUpdateOffer,
  origin: string,
  reportProgress: (fraction: number) => void,
) {
  if (updater === undefined) return "download" as const;
  if ((yield* updater.cachedPath(offer)) !== null) return "ready" as const;
  if (!(yield* updater.isOnUnmeteredNetwork())) return "download" as const;
  return yield* downloadWithProgress(updater, offer, origin, true, reportProgress).pipe(
    Effect.as("ready" as const),
    Effect.catch((error) =>
      updater
        .isOnUnmeteredNetwork()
        .pipe(
          Effect.flatMap((connected) =>
            connected ? Effect.fail(error) : Effect.succeed("download" as const),
          ),
        ),
    ),
  );
});

export type InstallOutcome = "installed" | "permission" | "denied" | "outdated";

const downloadWithProgress = Effect.fn("downloadWithProgress")(function* (
  updater: ApkUpdater,
  offer: NativeUpdateOffer,
  origin: string,
  unmeteredOnly: boolean,
  reportProgress: (fraction: number) => void,
) {
  const url = yield* apkUrl(offer, origin);
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      reportProgress(0);
      return updater.listen(offer.versionCode, reportProgress);
    }),
    () => updater.download({ offer, url, origin, unmeteredOnly }),
    (subscription) => Effect.sync(() => subscription.remove()),
  );
});

/**
 * Installs a verified APK through Android's PackageInstaller. The native
 * module checks length, SHA-256, package, signer and version before staging
 * the session and Android asks the user to confirm. Without the install
 * permission this opens its settings and reports `permission`, and a resumed
 * attempt that still lacks it reports `denied`.
 */
export const installVerifiedApk = Effect.fn("installVerifiedApk")(function* ({
  updater,
  offer,
  origin,
  reportActivity,
  resume,
  stillEligible,
}: {
  readonly updater: ApkUpdater;
  readonly offer: NativeUpdateOffer;
  readonly origin: string;
  readonly reportActivity: (activity: UpdateActivity) => void;
  readonly resume: boolean;
  readonly stillEligible: () => boolean;
}) {
  if (resume && !(yield* updater.canInstall())) return "denied" satisfies InstallOutcome;
  const cached = yield* updater.cachedPath(offer);
  const path =
    cached ??
    (yield* downloadWithProgress(updater, offer, origin, false, (fraction) =>
      reportActivity({ kind: "downloading", fraction }),
    ));
  const allowed = yield* updater.canInstall();
  if (!stillEligible()) return "outdated" satisfies InstallOutcome;
  if (!allowed) {
    yield* updater.openPermissionSettings();
    return "permission" satisfies InstallOutcome;
  }
  reportActivity({ kind: "working" });
  yield* updater.install(path);
  return "installed" satisfies InstallOutcome;
});
