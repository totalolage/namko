// Release CLI for the workflow and the TrueNAS promote step. See deploy/release.md.
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { JS_API_VERSION } from "../apps/mobile/src/updates/upgrade-floors";
import {
  type AssembleInput,
  assembleRelease,
  releaseCrypto,
  signingKey,
  verifyingKey,
} from "../apps/server/src/release/assemble";
import { renderCompose } from "../apps/server/src/release/compose";
import { planRelease, ReleaseMode } from "../apps/server/src/release/plan";
import { promoteRelease, readIndex, verifyReleaseSet } from "../apps/server/src/release/store";

class UsageError extends Schema.TaggedError<UsageError, { readonly brand: unique symbol }>()(
  "UsageError",
  { message: Schema.String },
) {}

const usage = `Usage: release.ts <command> [--name value]...
  plan --mode M --fingerprint F --app-json FILE --out FILE [--previous DIR]
       [--rollback-runtime R] [--min-version-code N] [--min-js-api-version N]
  assemble --plan FILE --out DIR --private-key FILE --public-key FILE --origin URL --now ISO
       [--previous DIR] [--export DIR] [--expo-config FILE] [--apk FILE] [--obtainium-url URL]
  promote --from DIR --to DIR
  verify --dir DIR
  render-compose --template FILE --version V`;

const [command = "", ...rest] = process.argv.slice(2);
const flags = new Map(
  Arr.flatMap(Arr.chunksOf(rest, 2), ([name, value]) =>
    value !== undefined && Str.startsWith("--")(name) ? [[Str.slice(2)(name), value] as const] : [],
  ),
);

const optional = (name: string) => flags.get(name);
const required = (name: string) => {
  const value = flags.get(name);
  return value === undefined
    ? Effect.fail(UsageError.make({ message: `Missing --${name}\n${usage}` }))
    : Effect.succeed(value);
};
const integer = (name: string) => {
  const value = flags.get(name);
  return value === undefined ? undefined : Number(value);
};

const AppJson = Schema.fromJsonString(
  Schema.Struct({ expo: Schema.Struct({ version: Schema.String }) }),
);
const JsonText = Schema.fromJsonString(Schema.Json);
const PlanJson = Schema.fromJsonString(
  Schema.Struct({
    kind: Schema.Literals(["release", "rollback"]),
    publish: Schema.Boolean,
    apk: Schema.Boolean,
    runtimeVersion: Schema.String,
    sequence: Schema.Int,
    version: Schema.String,
    floors: Schema.Struct({
      minSupportedVersionCode: Schema.Int,
      minSupportedJsApiVersion: Schema.Int,
    }),
  }),
);

/** Reads the file named by a required flag. */
const readFlagFile = Effect.fn("readFlagFile")(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* required(name);
  return yield* fs.readFileString(path);
});

const previousIndex = Effect.fn("previousIndex")(function* () {
  const dir = optional("previous");
  if (dir === undefined) return { dir, index: undefined };
  const index = yield* readIndex(dir);
  return { dir: index === undefined ? undefined : dir, index };
});

const plan = Effect.fn("plan")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const modeText = yield* required("mode");
  const mode = yield* Schema.decodeUnknownEffect(ReleaseMode)(modeText);
  const appText = yield* readFlagFile("app-json");
  const app = yield* Schema.decodeEffect(AppJson)(appText);
  const fingerprint = yield* required("fingerprint");
  const out = yield* required("out");
  const previous = yield* previousIndex();
  const planned = yield* planRelease({
    bundleApiVersion: JS_API_VERSION,
    mode,
    fingerprint,
    baseVersion: app.expo.version,
    previous: previous.index,
    rollbackRuntime: optional("rollback-runtime"),
    minSupportedVersionCode: integer("min-version-code"),
    minSupportedJsApiVersion: integer("min-js-api-version"),
  });
  const text = yield* Schema.encodeEffect(PlanJson)(planned);
  yield* fs.writeFileString(out, `${text}\n`);
  yield* Console.log(text);
});

const expoConfig = Effect.fn("expoConfig")(function* () {
  if (optional("expo-config") === undefined) return null;
  const text = yield* readFlagFile("expo-config");
  return yield* Schema.decodeEffect(JsonText)(text);
});

const assemble = Effect.fn("assemble")(function* () {
  const planText = yield* readFlagFile("plan");
  const planned = yield* Schema.decodeEffect(PlanJson)(planText);
  const previous = yield* previousIndex();
  const privatePem = yield* readFlagFile("private-key");
  const publicPem = yield* readFlagFile("public-key");
  const privateKey = yield* signingKey(privatePem);
  const publicKey = yield* verifyingKey(publicPem);
  const config = yield* expoConfig();
  const outDir = yield* required("out");
  const origin = yield* required("origin");
  const now = yield* required("now");
  const input: AssembleInput = {
    plan: planned,
    previous: previous.index,
    previousDir: previous.dir,
    outDir,
    origin,
    now,
    signingKey: privateKey,
    verifyingKey: publicKey,
    exportDir: optional("export"),
    expoConfig: config,
    apkFile: optional("apk"),
    obtainiumUrl: optional("obtainium-url"),
  };
  const index = yield* assembleRelease(input);
  yield* Console.log(
    `Assembled ${index.version}: ${index.apks.length} APKs, ${index.updates.length} updates`,
  );
});

const promote = Effect.fn("promote")(function* () {
  const from = yield* required("from");
  const to = yield* required("to");
  const result = yield* promoteRelease({ from, to });
  yield* Console.log(
    result.kind === "promoted"
      ? `Promoted release ${result.version}`
      : `Kept newer release ${result.version}`,
  );
});

const verify = Effect.fn("verify")(function* () {
  const dir = yield* required("dir");
  const index = yield* readIndex(dir);
  if (index === undefined) return yield* UsageError.make({ message: `${dir} has no index.json` });
  yield* verifyReleaseSet({ dir, index });
  yield* Console.log(`Verified release ${index.version}`);
});

const render = Effect.fn("render")(function* () {
  const template = yield* readFlagFile("template");
  const version = yield* required("version");
  const rendered = yield* renderCompose({ template, version });
  yield* Console.log(rendered);
});

const program = Effect.gen(function* () {
  switch (command) {
    case "plan":
      return yield* plan();
    case "assemble":
      return yield* assemble();
    case "promote":
      return yield* promote();
    case "verify":
      return yield* verify();
    case "render-compose":
      return yield* render();
    default:
      return yield* UsageError.make({ message: usage });
  }
});

program.pipe(Effect.provide([BunServices.layer, releaseCrypto]), BunRuntime.runMain);
