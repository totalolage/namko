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
  updater: Pick<ApkUpdater, "cachedPath" | "isOnUnmeteredNetwork" | "download"> | undefined,
  offer: NativeUpdateOffer,
  origin: string,
) {
  if (updater === undefined) return offer;
  const cached = yield* updater.cachedPath(offer);
  if (cached !== null || !(yield* updater.isOnUnmeteredNetwork())) return offer;
  const url = yield* apkUrl(offer, origin);
  yield* updater
    .download({ offer, url, origin, unmeteredOnly: true })
    .pipe(
      Effect.catch((error) => Effect.fail(error).pipe(Effect.when(updater.isOnUnmeteredNetwork()))),
    );
  return offer;
});

export type InstallOutcome = "installed" | "permission" | "denied" | "outdated";

const downloadWithProgress = (
  updater: ApkUpdater,
  offer: NativeUpdateOffer,
  origin: string,
  reportActivity: (activity: UpdateActivity) => void,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      reportActivity({ kind: "downloading", fraction: 0 });
      return updater.listen(offer.versionCode, (fraction) =>
        reportActivity({ kind: "downloading", fraction }),
      );
    }),
    () =>
      apkUrl(offer, origin).pipe(
        Effect.flatMap((url) => updater.download({ offer, url, origin, unmeteredOnly: false })),
      ),
    (subscription) => Effect.sync(() => subscription.remove()),
  );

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
  const path = cached ?? (yield* downloadWithProgress(updater, offer, origin, reportActivity));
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
