import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { type ReleaseIndex, ReleaseIndexJson, referencedFiles } from "./model";

class ReleaseArtifactError extends Schema.TaggedError<
  ReleaseArtifactError,
  { readonly brand: unique symbol }
>()("ReleaseArtifactError", {
  problems: Schema.Array(Schema.String),
}) {}

const utf8 = new TextEncoder();

/** Lowercase hex SHA-256 of bytes or UTF-8 text. */
export const sha256Hex = Effect.fn("sha256Hex")(function* (data: Uint8Array | string) {
  const digest = yield* Digest.Digest;
  return yield* digest.digestHex(
    Digest.sha256,
    data instanceof Uint8Array ? data : utf8.encode(data),
  );
});

const indexFile = (dir: string) => `${dir}/index.json`;
const decodeIndex = Schema.decodeEffect(ReleaseIndexJson);
const encodeIndex = Schema.encodeEffect(ReleaseIndexJson);

/** The release index in `dir`, or `undefined` when the set has never been promoted. */
export const readIndex = Effect.fn("readIndex")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(indexFile(dir));
  if (!exists) return;
  const text = yield* fs.readFileString(indexFile(dir));
  return yield* decodeIndex(text);
});

/** Replaces `path` atomically so readers see the old or the new file, never a partial one. */
const replaceFile = Effect.fn("replaceFile")(function* (
  path: string,
  write: (temporary: string) => Effect.Effect<void, PlatformError.PlatformError>,
) {
  const fs = yield* FileSystem.FileSystem;
  const temporary = `${path}.tmp-${process.pid}`;
  yield* write(temporary);
  yield* fs.rename(temporary, path);
});

export const writeIndex = Effect.fn("writeIndex")(function* (target: {
  readonly dir: string;
  readonly index: ReleaseIndex;
}) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* encodeIndex(target.index);
  yield* replaceFile(indexFile(target.dir), (temporary) =>
    fs.writeFileString(temporary, `${text}\n`),
  );
});

/** Checks that every file the index references exists with its recorded size and SHA-256. */
export const verifyReleaseSet = Effect.fn("verifyReleaseSet")(function* (set: {
  readonly dir: string;
  readonly index: ReleaseIndex;
}) {
  const fs = yield* FileSystem.FileSystem;
  const problems: string[] = [];
  for (const file of referencedFiles(set.index)) {
    const path = `${set.dir}/${file.path}`;
    const exists = yield* fs.exists(path);
    if (!exists) {
      problems.push(`${file.path} is missing`);
      continue;
    }
    const bytes = yield* fs.readFile(path);
    if (file.sizeBytes !== undefined && bytes.byteLength !== file.sizeBytes)
      problems.push(`${file.path} has ${bytes.byteLength} bytes, expected ${file.sizeBytes}`);
    const actual = yield* sha256Hex(bytes);
    if (actual !== file.sha256) problems.push(`${file.path} has the wrong SHA-256`);
  }
  if (Arr.isReadonlyArrayNonEmpty(problems)) return yield* ReleaseArtifactError.make({ problems });
});

/** Copies referenced files that `to` lacks from `from`, each through a temporary name. */
export const copyMissing = Effect.fn("copyMissing")(function* (copy: {
  readonly from: string;
  readonly to: string;
  readonly index: ReleaseIndex;
}) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(`${copy.to}/apk`, { recursive: true });
  yield* fs.makeDirectory(`${copy.to}/assets`, { recursive: true });
  for (const file of referencedFiles(copy.index)) {
    const target = `${copy.to}/${file.path}`;
    const source = `${copy.from}/${file.path}`;
    const present = yield* fs.exists(target);
    const available = yield* fs.exists(source);
    if (present || !available) continue;
    yield* replaceFile(target, (temporary) => fs.copyFile(source, temporary));
  }
});

const removeUnreferenced = Effect.fn("removeUnreferenced")(function* (set: {
  readonly dir: string;
  readonly index: ReleaseIndex;
}) {
  const fs = yield* FileSystem.FileSystem;
  const keep = new Set(Arr.map(referencedFiles(set.index), (file) => file.path));
  for (const folder of ["apk", "assets"]) {
    const names = yield* fs.readDirectory(`${set.dir}/${folder}`);
    for (const name of names) {
      const path = `${folder}/${name}`;
      if (!keep.has(path)) yield* fs.remove(`${set.dir}/${path}`, { force: true });
    }
  }
});

interface PromotionResult {
  readonly kind: "promoted" | "kept-newer";
  readonly sequence: number;
  readonly version: string;
}

/**
 * Promotes the image's release set into the persistent one. A lower sequence never
 * replaces a newer promoted set. The index switches only after every artifact checks out.
 */
export const promoteRelease = Effect.fn("promoteRelease")(function* (dirs: {
  readonly from: string;
  readonly to: string;
}) {
  const incoming = yield* readIndex(dirs.from);
  if (incoming === undefined)
    return yield* ReleaseArtifactError.make({ problems: [`${dirs.from} has no index.json`] });
  const current = yield* readIndex(dirs.to);
  if (current !== undefined && current.sequence > incoming.sequence) {
    const kept: PromotionResult = {
      kind: "kept-newer",
      sequence: current.sequence,
      version: current.version,
    };
    return kept;
  }
  const target = { dir: dirs.to, index: incoming };
  yield* copyMissing({ ...dirs, index: incoming });
  yield* verifyReleaseSet(target);
  yield* writeIndex(target);
  yield* removeUnreferenced(target);
  const promoted: PromotionResult = {
    kind: "promoted",
    sequence: incoming.sequence,
    version: incoming.version,
  };
  return promoted;
});
