import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import type { ApkUpdater } from "./apk-updater";
import type { AndroidAppInfo } from "./app-info";
import type { UpgradeRequired } from "./app-version";
import {
  type LaunchGate,
  type LaunchUpdatePhase,
  type LaunchUpdateSource,
  resolveLaunchGate,
  runLaunchUpdate,
  shouldCheckLaunchUpdate,
} from "./launch-update";
import {
  checkNativeRelease,
  type NativeReleaseCheck,
  type NativeUpdateOffer,
  nextNativeUpdate,
} from "./native-release";
import { prepareOptionalApk } from "./native-update";
import type { fromMobilePromise, ReadyUpdate } from "./ota-update";
import { type UpdateActionError, UpdateActions } from "./update-actions";
import type { UpdateActivity } from "./update-activity";
import {
  type AppStateSource,
  planUpdateCheck,
  runUpdateCheck,
  scheduleUpdateChecks,
  type UpdateCheckPlan,
} from "./update-check";
import {
  dismissUpdatePrompt,
  nextReadyUpdate,
  noUpdatePromptDismissals,
  selectUpdatePrompt,
  type UpdatePrompt,
} from "./update-prompt";
import { installedByUpdater } from "./updater-install";
import { observeReleaseFloors, type UpgradeStore } from "./upgrade-floors";

/** What the gate renders. */
export interface UpdateSnapshot {
  readonly downloadRequired: boolean;
  readonly backgroundProgress:
    | { readonly fraction: number; readonly offer: NativeUpdateOffer }
    | undefined;
  readonly gate: LaunchGate;
  readonly launchPhase: LaunchUpdatePhase;
  readonly requirement: UpgradeRequired | undefined;
  readonly activity: UpdateActivity;
  readonly prompt: UpdatePrompt | undefined;
  readonly fallbackUrl: string | undefined;
}

/**
 * Starts an effect in the app runtime, which provides the HTTP client, and
 * returns the function that interrupts it.
 */
export type ForkEffect = (effect: Effect.Effect<void, never, HttpClient.HttpClient>) => () => void;

export interface UpdateSessionEnvironment {
  readonly platform: string;
  readonly dev: boolean;
  readonly origin: string;
  readonly updates: LaunchUpdateSource & {
    readonly isEnabled: boolean;
    readonly restartCount: number;
  };
  readonly appInfo: AndroidAppInfo;
  readonly updater: ApkUpdater | undefined;
  readonly store: UpgradeStore;
  readonly appState: AppStateSource;
  readonly now: () => number;
  readonly openUrl: (url: string) => ReturnType<typeof fromMobilePromise<void>>;
  readonly fork: ForkEffect;
  /** Cold-start limits. Defaults: 5 s for the check and 15 s for the download. */
  readonly launchTimeoutsMs?: { readonly check: number; readonly download: number };
}

const quietly = <A, E, R>(
  label: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<void, never, R> =>
  effect.pipe(
    Effect.asVoid,
    Effect.catchCause((cause) => Effect.logWarning(label, cause)),
  );

const knownRelease = (check: NativeReleaseCheck) => {
  if (check.kind === "newer") return check.offer;
  return check.kind === "current" ? check.release : undefined;
};

const managingInstaller = (appInfo: AndroidAppInfo) =>
  installedByUpdater(appInfo.installingPackageName) ? appInfo.installingPackageName : null;

const checksLaunch = (env: UpdateSessionEnvironment) =>
  shouldCheckLaunchUpdate({
    platform: env.platform,
    otaUpdatesEnabled: env.updates.isEnabled && !env.dev,
    restartCount: env.updates.restartCount,
  });

type UpdateAction = Effect.Effect<void, UpdateActionError, HttpClient.HttpClient>;

/** Runs one action. Success returns to idle unless the install waits for permission. */
const settleAction = (
  work: UpdateAction,
  activity: () => UpdateActivity,
  setActivity: (next: UpdateActivity) => void,
): Effect.Effect<void, never, HttpClient.HttpClient> =>
  work.pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        if (activity().kind !== "permission") setActivity({ kind: "idle" });
      }),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("Update action failed", cause).pipe(
        Effect.andThen(Effect.sync(() => setActivity({ kind: "error" }))),
      ),
    ),
  );

/**
 * One app session of update work: the cold-start OTA check, foreground
 * checks, session floors, the optional banner and installs. The gate
 * subscribes to `snapshot` and forwards taps.
 */
export class UpdateSession {
  private readonly releaseUrl: string;
  private readonly managedBy: string | null;
  private readonly launchChecks: boolean;
  private readonly actions: UpdateActions;
  private readonly listeners = new Set<() => void>();
  private readonly cleanups: Array<() => void> = [];
  private launchPhase: LaunchUpdatePhase;
  private launchSettled: boolean;
  private readyUpdate: ReadyUpdate | undefined;
  private release: NativeUpdateOffer | undefined;
  private preparing: NativeUpdateOffer | undefined;
  private prepared: { offer: NativeUpdateOffer; action: "download" | "ready" } | undefined;
  private backgroundProgress: number | undefined;
  private dismissals = noUpdatePromptDismissals;
  private activity: UpdateActivity = { kind: "idle" };
  private busy = false;
  private autoApplied = false;
  private current: UpdateSnapshot;

  private readonly env: UpdateSessionEnvironment;

  constructor(env: UpdateSessionEnvironment) {
    this.env = env;
    this.releaseUrl = new URL("/api/mobile/releases/latest", env.origin).href;
    this.managedBy = managingInstaller(env.appInfo);
    this.launchChecks = checksLaunch(env);
    this.launchPhase = this.launchChecks ? "checking" : "done";
    this.launchSettled = !this.launchChecks;
    this.actions = new UpdateActions({
      updater: env.updater,
      updates: env.updates,
      store: env.store,
      installedBuildVersion: env.appInfo.versionCode,
      managedBy: this.managedBy,
      origin: env.origin,
      release: () => this.release,
      lookupRelease: checkNativeRelease({
        installedBuildVersion: env.appInfo.versionCode,
        latestReleaseUrl: this.releaseUrl,
      }),
      onReleaseCheck: (check) => this.onReleaseCheck(check),
      openUrl: env.openUrl,
      reportActivity: (next) => this.setActivity(next),
    });
    this.current = this.computeSnapshot();
  }

  readonly snapshot = (): UpdateSnapshot => this.current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Starts the session's checks and listeners and returns the function that stops them. */
  start(): () => void {
    this.cleanups.push(this.env.store.subscribe(() => this.onRequirement()));
    const subscription = this.env.appState.addEventListener("change", (state) =>
      this.resumeOnForeground(state),
    );
    this.cleanups.push(() => subscription.remove());
    this.startLaunchCheck();
    this.startForegroundChecks();
    return () => {
      for (const cleanup of this.cleanups.splice(0)) cleanup();
    };
  }

  readonly accept = (): void => {
    this.run(this.actions.accept(this.current.prompt, this.readyUpdate));
  };

  readonly dismiss = (): void => {
    const prompt = this.current.prompt;
    if (prompt === undefined) return;
    this.dismissals = dismissUpdatePrompt(this.dismissals, prompt);
    this.setActivity({ kind: "idle" });
  };

  readonly openFallback = (): void => {
    const url = this.current.fallbackUrl;
    if (url !== undefined) this.run(this.env.openUrl(url));
  };

  private computeSnapshot(): UpdateSnapshot {
    const requirement = this.env.store.get();
    const prompt = selectUpdatePrompt({
      nativeUpdate: this.prepared?.offer === this.release ? this.release : undefined,
      readyUpdate: this.readyUpdate,
      runsEmbeddedUpdate: this.env.updates.isEmbeddedLaunch,
      dismissals: this.dismissals,
    });
    const activity = this.activity;
    const gate = resolveLaunchGate({
      requirement,
      activityKind: activity.kind,
      launchPhase: this.launchPhase,
      restoring: false,
    });
    return {
      downloadRequired: prompt?.kind === "native-release" && this.prepared?.action === "download",
      backgroundProgress:
        this.preparing !== undefined &&
        this.preparing === this.release &&
        !this.dismissals.versionCodes.has(this.preparing.versionCode) &&
        this.backgroundProgress !== undefined
          ? { fraction: this.backgroundProgress, offer: this.preparing }
          : undefined,
      gate,
      launchPhase: this.launchPhase,
      requirement,
      activity,
      prompt,
      fallbackUrl: this.fallback(requirement, prompt),
    };
  }

  // An unmanaged native requirement offers the browser only after the in-app install failed.
  private fallback(requirement: UpgradeRequired | undefined, prompt: UpdatePrompt | undefined) {
    if (requirement === undefined && this.activity.kind !== "error") return;
    const inAppNative =
      requirement?.reason === "native" && this.managedBy === null && this.activity.kind !== "error";
    return inAppNative ? undefined : this.actions.fallbackUrl(prompt, this.activity);
  }

  private emit() {
    this.current = this.computeSnapshot();
    for (const listener of this.listeners) listener();
  }

  private setActivity(next: UpdateActivity) {
    this.activity = next;
    this.emit();
  }

  private run(work: UpdateAction | undefined) {
    if (work === undefined || this.busy) return;
    this.busy = true;
    this.setActivity({ kind: "working" });
    const settled = settleAction(
      work,
      () => this.activity,
      (next) => this.setActivity(next),
    );
    this.env.fork(
      settled.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.busy = false;
          }),
        ),
      ),
    );
  }

  private onReleaseCheck(check: NativeReleaseCheck) {
    const known = knownRelease(check);
    if (known !== undefined) observeReleaseFloors({ store: this.env.store, release: known });
    this.release = nextNativeUpdate(this.release, check);
    this.prepareOptional();
    this.emit();
  }

  private onReadyUpdate(found: ReadyUpdate | undefined) {
    this.readyUpdate = nextReadyUpdate(this.readyUpdate, found);
    this.emit();
  }

  private onRequirement() {
    this.autoApplyRequiredJs();
    this.emit();
  }

  private prepareOptional() {
    const offer = this.release;
    if (offer === undefined || offer === this.preparing) return;
    if (this.managedBy !== null || this.env.store.get() !== undefined) return;
    this.preparing = offer;
    this.backgroundProgress = undefined;
    const progress = (fraction: number | undefined) => {
      if (this.release !== offer) return;
      this.backgroundProgress = fraction;
      this.emit();
    };
    const prepare = prepareOptionalApk(this.env.updater, offer, this.env.origin, progress).pipe(
      Effect.tap((action) =>
        Effect.sync(() => {
          if (this.release === offer) this.prepared = { offer, action };
        }),
      ),
      Effect.ensuring(Effect.sync(() => progress(undefined))),
    );
    this.env.fork(quietly("APK preparation failed", prepare));
  }

  // A JS requirement reloads once, after the cold-start check settles.
  private autoApplyRequiredJs() {
    if (this.env.store.get()?.reason !== "js") {
      this.autoApplied = false;
      return;
    }
    if (!this.launchSettled || this.autoApplied) return;
    this.autoApplied = true;
    this.run(this.actions.applyRequiredJs(this.readyUpdate));
  }

  private startLaunchCheck() {
    if (!this.launchChecks) return;
    const launch = runLaunchUpdate({
      updates: this.env.updates,
      onPhase: (phase) => {
        this.launchPhase = phase;
        this.emit();
      },
      onLateReadyUpdate: (update) => this.onReadyUpdate(update),
      checkTimeoutMs: this.env.launchTimeoutsMs?.check,
      downloadTimeoutMs: this.env.launchTimeoutsMs?.download,
    });
    const settle = Effect.sync(() => {
      this.launchSettled = true;
      this.autoApplyRequiredJs();
    });
    this.cleanups.push(this.env.fork(launch.pipe(Effect.ensuring(settle))));
  }

  private startForegroundChecks() {
    const plan = planUpdateCheck({
      platform: this.env.platform,
      otaUpdatesEnabled: this.env.updates.isEnabled,
      dev: this.env.dev,
    });
    if (!(plan.otaUpdate || plan.nativeRelease)) return;
    const stop = scheduleUpdateChecks({
      plan,
      appState: this.env.appState,
      now: this.env.now,
      check: (checks) => this.check(checks),
    });
    this.cleanups.push(stop);
  }

  private check(plan: UpdateCheckPlan) {
    const work = runUpdateCheck({
      plan,
      updates: this.env.updates,
      installedBuildVersion: this.env.appInfo.versionCode,
      latestReleaseUrl: this.releaseUrl,
      onReadyUpdate: (found) => this.onReadyUpdate(found),
      onNativeRelease: (check) => this.onReleaseCheck(check),
    });
    this.env.fork(quietly("Update check failed", work));
  }

  private resumeOnForeground(state: string) {
    if (state !== "active" || !this.actions.hasPendingPermission()) return;
    const resumed = this.actions.resumeAfterPermission();
    if (resumed === undefined) this.setActivity({ kind: "idle" });
    else this.run(resumed);
  }
}
