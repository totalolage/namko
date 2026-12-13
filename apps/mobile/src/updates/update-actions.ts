import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { ApkUpdater } from "./apk-updater";
import type { UpgradeRequired } from "./app-version";
import type { NativeReleaseCheck, NativeUpdateOffer } from "./native-release";
import { type ApkOriginMismatch, apkUrl, installVerifiedApk, resolveApkUrl } from "./native-update";
import {
  type fromMobilePromise,
  type MobileBridgeError,
  type OtaUpdateReloadSource,
  type OtaUpdateSource,
  type ReadyUpdate,
  type RequiredOtaUnavailable,
  reloadIntoUpdate,
  reloadRequiredUpdate,
} from "./ota-update";
import type { UpdateActivity } from "./update-activity";
import type { UpdatePrompt } from "./update-prompt";
import { canInstallOffer, compatibleApk, type UpgradeStore } from "./upgrade-floors";

class NativeUpdateError extends Schema.TaggedError<
  NativeUpdateError,
  { readonly brand: unique symbol }
>()("NativeUpdateError", {
  reason: Schema.Literals(["release-unavailable", "permission-declined"]),
}) {}

export type UpdateActionError =
  | NativeUpdateError
  | ApkOriginMismatch
  | RequiredOtaUnavailable
  | MobileBridgeError
  | Schema.SchemaError;

type UpdateAction = Effect.Effect<void, UpdateActionError, HttpClient.HttpClient>;

/** Where the website offers the APK when the app has no usable offer. */
export const manualDownloadPath = "/?install=android";

export interface UpdateActionsContext {
  readonly updater: ApkUpdater | undefined;
  readonly updates: OtaUpdateSource & OtaUpdateReloadSource;
  readonly store: UpgradeStore;
  readonly installedBuildVersion: string | null;
  /** The app store or updater that installed the app, which then owns native upgrades. */
  readonly managedBy: string | null;
  readonly origin: string;
  readonly release: () => NativeUpdateOffer | undefined;
  readonly lookupRelease: Effect.Effect<NativeReleaseCheck, never, HttpClient.HttpClient>;
  readonly onReleaseCheck: (check: NativeReleaseCheck) => void;
  readonly openUrl: (url: string) => ReturnType<typeof fromMobilePromise<void>>;
  readonly reportActivity: (activity: UpdateActivity) => void;
}

const manualPage = (origin: string) => new URL(manualDownloadPath, origin).href;

const releaseUnavailable = () => NativeUpdateError.make({ reason: "release-unavailable" });

const installerFallbackUrl = (
  offer: NativeUpdateOffer | undefined,
  origin: string,
  packageName: string,
) => {
  if (offer === undefined) return manualPage(origin);
  if (Str.startsWith("dev.imranr.obtainium")(packageName) && offer.obtainiumUrl !== undefined) {
    return offer.obtainiumUrl;
  }
  return resolveApkUrl({ offer, origin }) ?? manualPage(origin);
};

const eligible = (context: UpdateActionsContext, offer: NativeUpdateOffer) =>
  canInstallOffer({
    offer,
    requirement: context.store.get(),
    installedBuildVersion: context.installedBuildVersion,
  });

interface PermissionWait {
  offer: NativeUpdateOffer | undefined;
}

const installOffer = Effect.fnUntraced(function* (
  context: UpdateActionsContext,
  wait: PermissionWait,
  offer: NativeUpdateOffer,
  resume: boolean,
) {
  if (!eligible(context, offer)) return yield* releaseUnavailable();
  const { updater, origin, reportActivity } = context;
  if (updater === undefined) {
    const url = yield* apkUrl(offer, origin);
    return yield* context.openUrl(url);
  }
  const outcome = yield* installVerifiedApk({
    updater,
    offer,
    origin,
    reportActivity,
    resume,
    stillEligible: () => eligible(context, offer),
  });
  if (outcome === "denied") return yield* NativeUpdateError.make({ reason: "permission-declined" });
  if (outcome === "outdated") return yield* releaseUnavailable();
  if (outcome === "permission") {
    wait.offer = offer;
    reportActivity({ kind: "permission" });
  }
});

const findRequiredRelease = Effect.fnUntraced(function* (
  context: UpdateActionsContext,
  required: UpgradeRequired,
) {
  const known = compatibleApk({ requirement: required, offer: context.release() });
  if (known !== undefined) return known;
  const check = yield* context.lookupRelease;
  context.onReleaseCheck(check);
  return check.kind === "newer" ? check.offer : undefined;
});

/**
 * A native runtime change publishes later OTA updates only for the new
 * runtime, so when none reaches this one but a newer APK exists, the JS
 * requirement becomes a native one instead of a retry that cannot succeed.
 */
const applyRequiredJs = (
  context: UpdateActionsContext,
  required: UpgradeRequired,
  ready: ReadyUpdate | undefined,
) =>
  reloadRequiredUpdate(context.updates, ready).pipe(
    Effect.catchTag("RequiredOtaUnavailable", (unavailable) =>
      findRequiredRelease(context, required).pipe(
        Effect.flatMap((offer) =>
          offer === undefined
            ? Effect.fail(unavailable)
            : Effect.sync(() => context.store.requireNative(offer.versionCode)),
        ),
      ),
    ),
  );

const openManagingInstaller = (
  context: UpdateActionsContext,
  managedBy: string,
  offer: NativeUpdateOffer | undefined,
) => {
  const url = installerFallbackUrl(offer, context.origin, managedBy);
  return context.updater === undefined
    ? context.openUrl(url)
    : context.updater.openInstaller(managedBy, url);
};

const installRequiredNative = Effect.fnUntraced(function* (
  context: UpdateActionsContext,
  wait: PermissionWait,
  required: UpgradeRequired,
) {
  const found = yield* findRequiredRelease(context, required);
  const offer = compatibleApk({ requirement: context.store.get() ?? required, offer: found });
  if (context.managedBy !== null) {
    return yield* openManagingInstaller(context, context.managedBy, offer);
  }
  if (offer === undefined) return yield* releaseUnavailable();
  yield* installOffer(context, wait, offer, false);
});

const fallbackOffer = (
  context: UpdateActionsContext,
  required: UpgradeRequired | undefined,
  prompt: UpdatePrompt | undefined,
) => {
  if (required?.reason === "native") {
    return compatibleApk({ requirement: required, offer: context.release() });
  }
  return prompt?.kind === "native-release" ? prompt : undefined;
};

/**
 * The update actions behind the banner and the required-update screen. A
 * native requirement installs a compatible APK, or opens the updater that
 * manages the install. A JS requirement reloads into an OTA update.
 */
export class UpdateActions {
  private readonly wait: PermissionWait = { offer: undefined };

  private readonly context: UpdateActionsContext;

  constructor(context: UpdateActionsContext) {
    this.context = context;
  }

  /** The work behind the primary button, or nothing to do. */
  accept(
    prompt: UpdatePrompt | undefined,
    ready: ReadyUpdate | undefined,
  ): UpdateAction | undefined {
    const required = this.context.store.get();
    if (required?.reason === "native")
      return installRequiredNative(this.context, this.wait, required);
    if (required?.reason === "js") return applyRequiredJs(this.context, required, ready);
    if (prompt?.kind === "native-release")
      return installOffer(this.context, this.wait, prompt, false);
    if (prompt !== undefined) return reloadIntoUpdate(this.context.updates);
  }

  applyRequiredJs(ready: ReadyUpdate | undefined): UpdateAction | undefined {
    const required = this.context.store.get();
    return required?.reason === "js" ? applyRequiredJs(this.context, required, ready) : undefined;
  }

  hasPendingPermission(): boolean {
    return this.wait.offer !== undefined;
  }

  /** Resumes the install after the user returns from the permission settings. */
  resumeAfterPermission(): UpdateAction | undefined {
    const offer = this.wait.offer;
    this.wait.offer = undefined;
    if (offer === undefined || !eligible(this.context, offer)) return;
    return installOffer(this.context, this.wait, offer, true);
  }

  /** A browser download for when the in-app install cannot finish. */
  fallbackUrl(prompt: UpdatePrompt | undefined, activity: UpdateActivity): string | undefined {
    const required = this.context.store.get();
    const offer = fallbackOffer(this.context, required, prompt);
    const download =
      offer !== undefined && eligible(this.context, offer)
        ? resolveApkUrl({ offer, origin: this.context.origin })
        : undefined;
    if (download !== undefined) return download;
    if (required !== undefined && activity.kind === "error") return manualPage(this.context.origin);
  }
}
