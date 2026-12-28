import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { requiredUpdate, type UpgradeRequired } from "./app-version";
import { type NativeUpdateOffer, readVersionCode } from "./native-release";

/** The API contract version this JavaScript bundle speaks. Raise it with breaking API changes. */
export const JS_API_VERSION = 10;

const Floors = Schema.Struct({
  minSupportedVersionCode: Schema.Int,
  minSupportedJsApiVersion: Schema.Int,
});

type VersionFloors = typeof Floors.Type;

const UpgradeRequiredBody = Schema.TaggedStruct("UpgradeRequired", {
  minSupportedVersionCode: Schema.Int,
  minSupportedJsApiVersion: Schema.Int,
});

const decodeUpgradeRequired = Schema.decodeUnknownOption(UpgradeRequiredBody);
const decodeFloors = Schema.decodeUnknownOption(Floors);

/**
 * The highest native and JS requirements this running build has seen. A
 * requirement never relaxes within a session, and a native one stays native.
 */
export interface UpgradeStore {
  readonly get: () => UpgradeRequired | undefined;
  readonly subscribe: (listener: () => void) => () => void;
  readonly report: (floors: VersionFloors) => void;
  /** No OTA reaches this runtime but `versionCode` does: require that APK. */
  readonly requireNative: (versionCode: number) => void;
}

const sameRequirement = (a: UpgradeRequired | undefined, b: UpgradeRequired | undefined) =>
  a?.reason === b?.reason &&
  a?.minSupportedVersionCode === b?.minSupportedVersionCode &&
  a?.minSupportedJsApiVersion === b?.minSupportedJsApiVersion;

export const makeUpgradeStore = ({
  build,
  jsApiVersion = JS_API_VERSION,
}: {
  readonly build: string | null;
  readonly jsApiVersion?: number;
}): UpgradeStore => {
  let current: UpgradeRequired | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: UpgradeRequired | undefined) => {
    if (sameRequirement(current, next)) return;
    current = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    report: (floors) => publish(requiredUpdate({ build, jsApiVersion, floors, previous: current })),
    requireNative: (versionCode) =>
      publish({
        _tag: "UpgradeRequired",
        reason: "native",
        minSupportedVersionCode: Math.max(versionCode, current?.minSupportedVersionCode ?? 0),
        minSupportedJsApiVersion: current?.minSupportedJsApiVersion ?? 0,
      }),
  };
};

const positiveVersionCode = /^[1-9]\d*$/;

/** `X-Namko-App-Version: <versionCode>/<jsApiVersion>` for Namko's versioned API, Android only. */
export const appVersionHeaders = ({
  platform,
  versionCode,
  jsApiVersion = JS_API_VERSION,
}: {
  readonly platform: string;
  readonly versionCode: string | null;
  readonly jsApiVersion?: number;
}): ReadonlyMap<string, string> =>
  platform === "android" && versionCode !== null && positiveVersionCode.test(versionCode)
    ? new Map([["X-Namko-App-Version", `${versionCode}/${jsApiVersion}`]])
    : new Map();

/** Records the floors from an HTTP 426 response. Other responses are ignored. */
export const observeUpgradeResponse = ({
  store,
  status,
  body,
}: {
  readonly store: UpgradeStore;
  readonly status: number;
  readonly body: Schema.Json;
}): void => {
  if (status !== 426) return;
  Option.map(decodeUpgradeRequired(body), store.report);
};

/** Records floors published in the mobile config response, when present. */
export const observeConfigFloors = ({
  store,
  floors,
}: {
  readonly store: UpgradeStore;
  readonly floors: Schema.Json;
}): void => {
  Option.map(decodeFloors(floors), store.report);
};

/** Records the floors that release metadata carries, whether or not the release is newer. */
export const observeReleaseFloors = ({
  store,
  release,
}: {
  readonly store: UpgradeStore;
  readonly release: NativeUpdateOffer;
}): void =>
  store.report({
    minSupportedVersionCode: release.minSupportedVersionCode ?? 0,
    minSupportedJsApiVersion: release.minSupportedJsApiVersion ?? 0,
  });

/** An APK satisfies a requirement only when it reaches the native floor. */
export const compatibleApk = ({
  requirement,
  offer,
}: {
  readonly requirement: UpgradeRequired | undefined;
  readonly offer: NativeUpdateOffer | undefined;
}): NativeUpdateOffer | undefined =>
  offer !== undefined && offer.versionCode >= (requirement?.minSupportedVersionCode ?? 0)
    ? offer
    : undefined;

/** Whether an install may still go ahead: a JS requirement needs a reload, not an APK. */
export const canInstallOffer = ({
  offer,
  requirement,
  installedBuildVersion,
}: {
  readonly offer: NativeUpdateOffer;
  readonly requirement: UpgradeRequired | undefined;
  readonly installedBuildVersion: string | null;
}): boolean => {
  const installed = readVersionCode(installedBuildVersion);
  return (
    requirement?.reason !== "js" &&
    compatibleApk({ requirement, offer }) !== undefined &&
    (installed === undefined || offer.versionCode > installed)
  );
};
