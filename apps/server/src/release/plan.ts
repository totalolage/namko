import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import {
  type ApkRelease,
  type Floors,
  latestApk,
  newestApkFirst,
  type OtaUpdate,
  type ReleaseIndex,
} from "./model";

export const ReleaseMode = Schema.Literals(["dry-run", "auto", "apk", "ota", "rollback"]);
export type ReleaseMode = typeof ReleaseMode.Type;

export class ReleasePlanError extends Schema.TaggedError<
  ReleasePlanError,
  { readonly brand: unique symbol }
>()("ReleasePlanError", {
  reason: Schema.Literals([
    "incompatible-ota-only",
    "no-runtime-to-roll-back",
    "unreachable-native-floor",
    "invalid-base-version",
    "unreachable-js-floor",
    "invalid-floor",
  ]),
  message: Schema.String,
}) {}

/** What one workflow run publishes. A dry run plans like `auto` and publishes nothing. */
export interface ReleasePlan {
  readonly kind: "release" | "rollback";
  readonly publish: boolean;
  readonly apk: boolean;
  readonly runtimeVersion: string;
  readonly sequence: number;
  readonly version: string;
  readonly floors: Floors;
}

export interface PlanInput {
  readonly mode: ReleaseMode;
  readonly bundleApiVersion: number;
  readonly fingerprint: string;
  readonly baseVersion: string;
  readonly previous: ReleaseIndex | undefined;
  readonly rollbackRuntime?: string | undefined;
  readonly minSupportedVersionCode?: number | undefined;
  readonly minSupportedJsApiVersion?: number | undefined;
}

const failPlan = (reason: ReleasePlanError["reason"], message: string) =>
  ReleasePlanError.make({ reason, message });

const baseVersionPattern = /^(\d+)\.(\d+)\.\d+$/;

interface Numbered {
  readonly input: PlanInput;
  readonly sequence: number;
  readonly version: string;
  readonly latest: ApkRelease | undefined;
}

export const planRelease = Effect.fn("planRelease")(function* (input: PlanInput) {
  const base = baseVersionPattern.exec(input.baseVersion);
  if (base === null)
    return yield* failPlan("invalid-base-version", `Expected x.y.z, got ${input.baseVersion}`);
  const sequence = (input.previous?.sequence ?? 0) + 1;
  const numbered: Numbered = {
    input,
    sequence,
    version: `${base[1]}.${base[2]}.${sequence}`,
    latest: input.previous === undefined ? undefined : latestApk(input.previous),
  };
  return input.mode === "rollback" ? yield* planRollback(numbered) : yield* planPublish(numbered);
});

const rollbackRuntime = ({ input, latest }: Numbered) =>
  input.rollbackRuntime === undefined || input.rollbackRuntime === ""
    ? latest?.runtimeVersion
    : input.rollbackRuntime;

const planRollback = Effect.fn("planRollback")(function* (numbered: Numbered) {
  const runtimeVersion = rollbackRuntime(numbered);
  const retained = Arr.some(
    numbered.input.previous?.apks ?? [],
    (candidate) => candidate.runtimeVersion === runtimeVersion,
  );
  if (runtimeVersion === undefined || !retained)
    return yield* failPlan(
      "no-runtime-to-roll-back",
      `No retained APK uses runtime ${runtimeVersion ?? "(none)"}`,
    );
  const floors = yield* nextFloors(numbered.input, numbered.latest?.versionCode ?? 0);
  const plan: ReleasePlan = {
    kind: "rollback",
    publish: true,
    apk: false,
    runtimeVersion,
    sequence: numbered.sequence,
    version: numbered.version,
    floors,
  };
  return plan;
});

const planPublish = Effect.fn("planPublish")(function* ({
  input,
  sequence,
  version,
  latest,
}: Numbered) {
  const compatible = latest?.runtimeVersion === input.fingerprint;
  if (input.mode === "ota" && !compatible)
    return yield* failPlan(
      "incompatible-ota-only",
      latest === undefined
        ? "OTA-only needs a published APK"
        : `Runtime ${input.fingerprint} differs from the latest APK runtime ${latest.runtimeVersion}`,
    );
  const apk = input.mode === "apk" || !compatible;
  const floors = yield* nextFloors(input, apk ? sequence : (latest?.versionCode ?? 0));
  const plan: ReleasePlan = {
    kind: "release",
    publish: input.mode !== "dry-run",
    apk,
    runtimeVersion: input.fingerprint,
    sequence,
    version,
    floors,
  };
  return plan;
});

const validFloor = (n: number) => Number.isSafeInteger(n) && n >= 0;
const nextFloors = (input: PlanInput, latestVersionCode: number) => {
  const previous = input.previous?.floors;
  const floors = {
    minSupportedVersionCode:
      input.minSupportedVersionCode ?? previous?.minSupportedVersionCode ?? 0,
    minSupportedJsApiVersion:
      input.minSupportedJsApiVersion ?? previous?.minSupportedJsApiVersion ?? 0,
  };
  if (!(validFloor(floors.minSupportedVersionCode) && validFloor(floors.minSupportedJsApiVersion)))
    return failPlan("invalid-floor", "Minimum versions must be nonnegative integers");
  if (floors.minSupportedJsApiVersion > input.bundleApiVersion)
    return failPlan("unreachable-js-floor", "The JavaScript bundle cannot satisfy this floor");
  return floors.minSupportedVersionCode > latestVersionCode
    ? failPlan(
        "unreachable-native-floor",
        `Native floor ${floors.minSupportedVersionCode} exceeds the latest APK ${latestVersionCode}`,
      )
    : Effect.succeed(floors);
};

const keptApks = 3;
const keptUpdatesPerRuntime = 5;
const newestFirst = Order.flip(
  Order.mapInput(Order.String, (update: OtaUpdate) => update.createdAt),
);

/** Bounds the release set: the newest APKs, their runtimes and recent updates for each. */
export const retain = (index: ReleaseIndex): ReleaseIndex => {
  const apks = Arr.take(newestApkFirst(index.apks), keptApks);
  const runtimes = new Set(Arr.map(apks, (apk) => apk.runtimeVersion));
  const channels = Arr.filter(index.channels, (channel) => runtimes.has(channel.runtimeVersion));
  const current = new Set(
    Arr.flatMap(channels, (channel) =>
      channel.current.kind === "update" ? [channel.current.id] : [],
    ),
  );
  const live = Arr.filter(index.updates, (update) => runtimes.has(update.runtimeVersion));
  const recent = new Set(
    Arr.flatMap(Rec.values(Arr.groupBy(live, (update) => update.runtimeVersion)), (sameRuntime) =>
      Arr.map(Arr.take(Arr.sort(sameRuntime, newestFirst), keptUpdatesPerRuntime), (u) => u.id),
    ),
  );
  const updates = Arr.filter(live, (update) => recent.has(update.id) || current.has(update.id));
  return { ...index, apks, channels, updates };
};
