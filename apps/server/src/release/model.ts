import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

export const Sha256Hex = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

const Floors = Schema.Struct({
  minSupportedVersionCode: Schema.Int,
  minSupportedJsApiVersion: Schema.Int,
});
export type Floors = typeof Floors.Type;

const ApkRelease = Schema.Struct({
  version: Schema.String,
  versionCode: Schema.Int,
  runtimeVersion: Schema.NonEmptyString,
  sha256: Sha256Hex,
  sizeBytes: Schema.Int,
  publishedAt: Schema.String,
});
export type ApkRelease = typeof ApkRelease.Type;

const AssetRef = Schema.Struct({ sha256: Sha256Hex, contentType: Schema.String });

const SignedBody = { body: Schema.String, signature: Schema.String };

const OtaUpdate = Schema.Struct({
  id: Schema.String,
  runtimeVersion: Schema.NonEmptyString,
  createdAt: Schema.String,
  ...SignedBody,
  assets: Schema.Array(AssetRef),
});
export type OtaUpdate = typeof OtaUpdate.Type;

const ChannelTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("update"), id: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("rollBackToEmbedded"), ...SignedBody }),
]);

const Channel = Schema.Struct({ runtimeVersion: Schema.NonEmptyString, current: ChannelTarget });
export type Channel = typeof Channel.Type;

export const ReleaseIndex = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  sequence: Schema.Int,
  version: Schema.String,
  origin: Schema.String,
  floors: Floors,
  obtainiumUrl: Schema.optionalKey(Schema.String),
  apks: Schema.Array(ApkRelease),
  updates: Schema.Array(OtaUpdate),
  channels: Schema.Array(Channel),
});
export type ReleaseIndex = typeof ReleaseIndex.Type;

export const ReleaseIndexJson = Schema.fromJsonString(ReleaseIndex);

export const apkPath = (versionCode: number) => `apk/${versionCode}.apk`;
export const assetPath = (sha256: string) => `assets/${sha256}`;

const byVersionCode: Order.Order<ApkRelease> = Order.mapInput(
  Order.Number,
  (apk: ApkRelease) => apk.versionCode,
);

/** Newest APK first. */
export const newestApkFirst = (apks: ReadonlyArray<ApkRelease>) =>
  Arr.sort(apks, Order.flip(byVersionCode));

/** The newest retained APK, which clients treat as the latest native release. */
export const latestApk = (index: ReleaseIndex): ApkRelease | undefined =>
  Arr.isReadonlyArrayNonEmpty(index.apks) ? Arr.max(index.apks, byVersionCode) : undefined;

/** Every content-addressed file the index needs, with its expected size when known. */
export const referencedFiles = (
  index: ReleaseIndex,
): ReadonlyArray<{
  readonly path: string;
  readonly sha256: string;
  readonly sizeBytes?: number;
}> => [
  ...Arr.map(index.apks, (apk) => ({
    path: apkPath(apk.versionCode),
    sha256: apk.sha256,
    sizeBytes: apk.sizeBytes,
  })),
  ...Arr.map(
    Arr.dedupe(Arr.flatMap(index.updates, (update) => Arr.map(update.assets, (a) => a.sha256))),
    (sha256) => ({ path: assetPath(sha256), sha256 }),
  ),
];
