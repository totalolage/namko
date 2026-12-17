import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as KeyFormat from "effect/crypto/KeyFormat";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  contentTypeFor,
  type ManifestAsset,
  manifestBody,
  rollbackBody,
  updateIdFrom,
} from "./expo";
import { apkPath, assetPath, type Channel, type ReleaseIndex } from "./model";
import { type ReleasePlan, retain } from "./plan";
import { copyMissing, sha256Hex, verifyReleaseSet, writeIndex } from "./store";

class ReleaseSigningError extends Schema.TaggedError<
  ReleaseSigningError,
  { readonly brand: unique symbol }
>()("ReleaseSigningError", {
  message: Schema.String,
}) {}

const signingError = (message: string) => ReleaseSigningError.make({ message });

/** Digest and RSA signing on WebCrypto, which Bun provides. */
export const releaseCrypto = Layer.mergeAll(
  Digest.layerWebCrypto,
  Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
);

// Expo verifies RSASSA-PKCS1-v1_5 with SHA-256; the modulus comes from the imported key.
const rsaSha256 = Signature.rsaPkcs1v15({ hash: Digest.sha256, modulusLength: 2048 });
const utf8 = new TextEncoder();

/** The private key that signs manifests and directives, from PKCS#8 or PKCS#1 PEM. */
export const signingKey = (pem: string) =>
  KeyFormat.decodePrivate(KeyFormat.pem(KeyFormat.pkcs8), rsaSha256, pem).pipe(
    Effect.catch(() => KeyFormat.decodePrivate(KeyFormat.pem(KeyFormat.pkcs1), rsaSha256, pem)),
    Effect.mapError(() => signingError("The update signing key is not an RSA PEM private key")),
  );

/** The public key embedded in the app, from SPKI PEM. */
export const verifyingKey = (pem: string) =>
  KeyFormat.decodePublic(KeyFormat.pem(KeyFormat.spki), rsaSha256, pem).pipe(
    Effect.mapError(() => signingError("The update public key is not an RSA SPKI PEM key")),
  );

type SigningKey = Effect.Success<ReturnType<typeof signingKey>>;
type VerifyingKey = Effect.Success<ReturnType<typeof verifyingKey>>;

const signBody = Effect.fn("signBody")(function* (key: SigningKey, body: string) {
  const signature = yield* Signature.Signature;
  const bytes = yield* signature
    .sign(key, utf8.encode(body))
    .pipe(Effect.mapError(() => signingError("The update signing key cannot sign")));
  return Base64.encode(bytes);
});

const verifyBody = Effect.fn("verifyBody")(function* (
  key: VerifyingKey,
  signed: { readonly body: string; readonly signature: string },
) {
  const signature = yield* Signature.Signature;
  const bytes = Result.getOrElse(Base64.decode(signed.signature), () => new Uint8Array());
  const valid = yield* signature
    .verify(key, bytes, utf8.encode(signed.body))
    .pipe(Effect.mapError(() => signingError("The update public key cannot verify")));
  if (!valid) return yield* signingError("A signature does not match the app's update key");
});

const ExportMetadata = Schema.fromJsonString(
  Schema.Struct({
    fileMetadata: Schema.Struct({
      android: Schema.Struct({
        bundle: Schema.String,
        assets: Schema.Array(Schema.Struct({ path: Schema.String, ext: Schema.String })),
      }),
    }),
  }),
);
const decodeExportMetadata = Schema.decodeEffect(ExportMetadata);

export interface AssembleInput {
  readonly plan: ReleasePlan;
  readonly previous: ReleaseIndex | undefined;
  readonly previousDir: string | undefined;
  readonly outDir: string;
  readonly origin: string;
  readonly now: string;
  readonly signingKey: SigningKey;
  readonly verifyingKey: VerifyingKey;
  /** `expo export --platform android` output. Required unless rolling back. */
  readonly exportDir: string | undefined;
  /** `expo config --type public --json`, served to updated bundles as `expoConfig`. */
  readonly expoConfig: Schema.Json;
  /** The signed APK. Required when the plan builds one. */
  readonly apkFile: string | undefined;
  readonly obtainiumUrl: string | undefined;
}

const emptyIndex = (origin: string): ReleaseIndex => ({
  schemaVersion: 1,
  sequence: 0,
  version: "0.0.0",
  origin,
  floors: { minSupportedVersionCode: 0, minSupportedJsApiVersion: 0 },
  apks: [],
  updates: [],
  channels: [],
});

const storeAsset = Effect.fn("storeAsset")(function* (
  dirs: { readonly exportDir: string; readonly outDir: string },
  file: { readonly path: string; readonly ext: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const bytes = yield* fs.readFile(`${dirs.exportDir}/${file.path}`);
  const hash = yield* digest.digest(Digest.sha256, bytes);
  const asset: ManifestAsset = {
    sha256: Hex.encode(hash),
    hash: Base64Url.encode(hash),
    extension: file.ext,
    sizeBytes: bytes.byteLength,
  };
  yield* fs.writeFile(`${dirs.outDir}/${assetPath(asset.sha256)}`, bytes);
  return asset;
});

const bundleExtension = (bundle: string) =>
  Option.getOrElse(Arr.last(Str.split(".")(bundle)), () => "hbc");

const buildUpdate = Effect.fn("buildUpdate")(function* (input: AssembleInput, exportDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(`${exportDir}/metadata.json`);
  const metadata = yield* decodeExportMetadata(text);
  const android = metadata.fileMetadata.android;
  const dirs = { exportDir, outDir: input.outDir };
  const launchAsset = yield* storeAsset(dirs, {
    path: android.bundle,
    ext: bundleExtension(android.bundle),
  });
  const assets = yield* Effect.forEach(android.assets, (asset) => storeAsset(dirs, asset), {
    concurrency: 1,
  });
  const contentKey = Arr.join(
    [input.plan.runtimeVersion, input.now, launchAsset.sha256, ...Arr.map(assets, (a) => a.sha256)],
    "\n",
  );
  const contentHash = yield* sha256Hex(contentKey);
  const id = updateIdFrom(contentHash);
  const body = yield* manifestBody({
    id,
    createdAt: input.now,
    runtimeVersion: input.plan.runtimeVersion,
    origin: input.origin,
    launchAsset,
    assets,
    expoClient: input.expoConfig,
  });
  const signature = yield* signBody(input.signingKey, body);
  return {
    id,
    runtimeVersion: input.plan.runtimeVersion,
    createdAt: input.now,
    body,
    signature,
    assets: Arr.map([launchAsset, ...assets], (asset) => ({
      sha256: asset.sha256,
      contentType: contentTypeFor(asset.extension),
    })),
  };
});

const storeApk = Effect.fn("storeApk")(function* (input: AssembleInput, apkFile: string) {
  const fs = yield* FileSystem.FileSystem;
  const bytes = yield* fs.readFile(apkFile);
  yield* fs.writeFile(`${input.outDir}/${apkPath(input.plan.sequence)}`, bytes);
  const sha256 = yield* sha256Hex(bytes);
  return {
    version: input.plan.version,
    versionCode: input.plan.sequence,
    runtimeVersion: input.plan.runtimeVersion,
    sha256,
    sizeBytes: bytes.byteLength,
    publishedAt: input.now,
  };
});

const withChannel = (channels: ReadonlyArray<Channel>, channel: Channel) => [
  ...Arr.filter(channels, (c) => c.runtimeVersion !== channel.runtimeVersion),
  channel,
];

const rollbackContents = Effect.fn("rollbackContents")(function* (
  input: AssembleInput,
  previous: ReleaseIndex,
) {
  const body = yield* rollbackBody(input.now);
  const signature = yield* signBody(input.signingKey, body);
  const current: Channel["current"] = { kind: "rollBackToEmbedded", body, signature };
  return {
    apks: previous.apks,
    updates: previous.updates,
    channels: withChannel(previous.channels, {
      runtimeVersion: input.plan.runtimeVersion,
      current,
    }),
  };
});

const nextApks = Effect.fn("nextApks")(function* (input: AssembleInput, previous: ReleaseIndex) {
  if (!input.plan.apk) return previous.apks;
  if (input.apkFile === undefined)
    return yield* signingError("This plan builds an APK; pass --apk");
  const apk = yield* storeApk(input, input.apkFile);
  return [...previous.apks, apk];
});

const releaseContents = Effect.fn("releaseContents")(function* (
  input: AssembleInput,
  previous: ReleaseIndex,
) {
  if (input.exportDir === undefined) return yield* signingError("An OTA release needs --export");
  const update = yield* buildUpdate(input, input.exportDir);
  const apks = yield* nextApks(input, previous);
  const current: Channel["current"] = { kind: "update", id: update.id };
  return {
    apks,
    updates: [...previous.updates, update],
    channels: withChannel(previous.channels, {
      runtimeVersion: input.plan.runtimeVersion,
      current,
    }),
  };
});

const signedBodies = (index: ReleaseIndex) => [
  ...index.updates,
  ...Arr.flatMap(index.channels, (c) => (c.current.kind === "update" ? [] : [c.current])),
];

/**
 * Writes the next release set to `outDir`: new artifacts, previous artifacts the
 * bounded index still retains, and a signed index checked against the app's public key.
 */
export const assembleRelease = Effect.fn("assembleRelease")(function* (input: AssembleInput) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(`${input.outDir}/apk`, { recursive: true });
  yield* fs.makeDirectory(`${input.outDir}/assets`, { recursive: true });
  const previous = input.previous ?? emptyIndex(input.origin);
  const contents =
    input.plan.kind === "rollback"
      ? yield* rollbackContents(input, previous)
      : yield* releaseContents(input, previous);
  const index = retain({
    ...previous,
    sequence: input.plan.sequence,
    version: input.plan.version,
    origin: input.origin,
    floors: input.plan.floors,
    ...contents,
  });
  const released =
    input.obtainiumUrl === undefined ? index : { ...index, obtainiumUrl: input.obtainiumUrl };
  yield* Effect.forEach(
    signedBodies(released),
    (signed) => verifyBody(input.verifyingKey, signed),
    {
      concurrency: 1,
    },
  );
  if (input.previousDir !== undefined)
    yield* copyMissing({ from: input.previousDir, to: input.outDir, index: released });
  const target = { dir: input.outDir, index: released };
  yield* verifyReleaseSet(target);
  yield* writeIndex(target);
  return released;
});
