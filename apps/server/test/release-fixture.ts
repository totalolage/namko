import * as BunServices from "@effect/platform-bun/BunServices";
import * as Digest from "effect/crypto/Digest";
import * as KeyFormat from "effect/crypto/KeyFormat";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import {
  type AssembleInput,
  releaseCrypto,
  signingKey,
  verifyingKey,
} from "../src/release/assemble";
import type { ReleaseIndex } from "../src/release/model";
import type { ReleasePlan } from "../src/release/plan";

export const origin = "https://namko.f8y.dev";
const testLayer = Layer.mergeAll(BunServices.layer, releaseCrypto);

export const run = <A, E>(
  effect: Effect.Effect<A, E, FileSystem.FileSystem | Signature.Signature | Digest.Digest>,
) => effect.pipe(Effect.provide(testLayer), Effect.runPromise);

const rsa = Signature.rsaPkcs1v15({ hash: Digest.sha256, modulusLength: 2048 });

/** A fresh RSA key pair as the PEM text CI and the app would hold. */
export const keyPair = Effect.gen(function* () {
  const signature = yield* Signature.Signature;
  const pair = yield* signature.generateKeyPair(rsa);
  const privatePem = yield* KeyFormat.encode(KeyFormat.pem(KeyFormat.pkcs8), pair.privateKey);
  const publicPem = yield* KeyFormat.encode(KeyFormat.pem(KeyFormat.spki), pair.publicKey);
  return { privatePem, publicPem };
});

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectory({ prefix: "namko-release-" });
});

/** A minimal `expo export --platform android` output with one image asset. */
export const writeExport = Effect.fn("writeExport")(function* (dir: string, bundle: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(`${dir}/_expo/static/js/android`, { recursive: true });
  yield* fs.makeDirectory(`${dir}/assets`, { recursive: true });
  yield* fs.writeFileString(`${dir}/_expo/static/js/android/entry-abc.hbc`, bundle);
  yield* fs.writeFileString(`${dir}/assets/0123`, "png bytes");
  yield* fs.writeFileString(
    `${dir}/metadata.json`,
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        android: {
          bundle: "_expo/static/js/android/entry-abc.hbc",
          assets: [{ path: "assets/0123", ext: "png" }],
        },
      },
    }),
  );
});

export const assembleInput = Effect.fn("assembleInput")(function* (options: {
  readonly plan: ReleasePlan;
  readonly previous: ReleaseIndex | undefined;
  readonly previousDir: string | undefined;
  readonly outDir: string;
  readonly exportDir: string | undefined;
  readonly apkFile: string | undefined;
  readonly keys: { readonly privatePem: string; readonly publicPem: string };
  readonly now: string;
}) {
  const privateKey = yield* signingKey(options.keys.privatePem);
  const publicKey = yield* verifyingKey(options.keys.publicPem);
  const input: AssembleInput = {
    plan: options.plan,
    previous: options.previous,
    previousDir: options.previousDir,
    outDir: options.outDir,
    origin,
    now: options.now,
    signingKey: privateKey,
    verifyingKey: publicKey,
    exportDir: options.exportDir,
    expoConfig: { name: "Ňamko", extra: { apiOrigin: origin } },
    apkFile: options.apkFile,
    obtainiumUrl: undefined,
  };
  return input;
});

export const plan = (overrides: Partial<ReleasePlan>): ReleasePlan => ({
  kind: "release",
  publish: true,
  apk: true,
  runtimeVersion: "runtime-a",
  sequence: 1,
  version: "0.1.1",
  floors: { minSupportedVersionCode: 0, minSupportedJsApiVersion: 0 },
  ...overrides,
});
