import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import type { Viewer } from "../auth/identity";
import { Household, householdLock } from "../household/service";
import { ApiError, invalid, membershipError, notFound } from "../http/errors";

export const maxPhotoBytes = 10 * 1024 * 1024;
const types = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);
const idPattern = /^[\w-]{1,128}$/;
const storageFailure = () => ApiError.make({ status: 500, body: { error: "storage" } });

const makeFiles = Effect.fn("PhotoFiles.make")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  /** Writes by atomic rename, so a reader never sees a partial file. */
  const write = Effect.fn("PhotoFiles.write")(function* (sha256: string, bytes: Uint8Array) {
    const suffix = yield* random.uuidV4();
    const temporary = path.join(directory, `.${sha256}.${suffix}`);
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* fs.writeFile(temporary, bytes);
    yield* fs.rename(temporary, path.join(directory, sha256));
  }, Effect.mapError(storageFailure));
  const read = Effect.fn("PhotoFiles.read")(function* (sha256: string) {
    return yield* fs.readFile(path.join(directory, sha256));
  }, Effect.mapError(storageFailure));
  return { write, read };
});

/** Content-addressed photo bytes on disk, outside the database and the journal. */
export class PhotoFiles extends Context.Service<
  PhotoFiles,
  Effect.Success<ReturnType<typeof makeFiles>>
>()("@namko/server/photos/service/PhotoFiles") {
  static readonly directory = (directory: string) =>
    Layer.effect(PhotoFiles, makeFiles(directory)).pipe(Layer.provide(SecureRandom.layerWebCrypto));

  static readonly layer = Config.String("PHOTO_DIR").pipe(
    Config.withDefault("/data/photos"),
    Effect.map(PhotoFiles.directory),
    Layer.unwrap,
  );
}

interface Upload {
  readonly membership: string;
  readonly id: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const household = yield* Household;
  const files = yield* PhotoFiles;
  const digest = yield* Digest.Digest;

  /** Idempotent per ID. The same ID with different bytes is a client bug and fails with 422. */
  const put = Effect.fn("Photos.put")(function* (viewer: Viewer, upload: Upload) {
    const { membership, id, contentType, bytes } = upload;
    if (!(idPattern.test(id) && types.has(contentType)) || bytes.length === 0)
      return yield* invalid;
    if (bytes.length > maxPhotoBytes)
      return yield* ApiError.make({ status: 413, body: { error: "too-large" } });
    yield* household.requireMember(viewer, membership);
    const sha256 = yield* digest
      .digestHex(Digest.sha256, bytes)
      .pipe(Effect.mapError(storageFailure));
    // Bytes land before the row, so every stored row has its file.
    yield* files.write(sha256, bytes);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT pg_advisory_xact_lock_shared(${householdLock})`;
        yield* household.requireMember(viewer, membership);
        const inserted =
          yield* sql`INSERT INTO photo (id, membership_id, sha256, content_type, size)
          VALUES (${id}, ${membership}, ${sha256}, ${contentType}, ${bytes.length})
          ON CONFLICT (id) DO NOTHING RETURNING id`;
        if (inserted.length > 0) return { created: true, id, sha256 };
        const [existing] = yield* sql<{
          sha256: string;
        }>`SELECT sha256 FROM photo WHERE id = ${id}`;
        if (existing?.sha256 !== sha256)
          return yield* ApiError.make({ status: 422, body: { error: "photo-conflict" } });
        return { created: false, id, sha256 };
      }),
    );
  });

  const get = Effect.fn("Photos.get")(function* (viewer: Viewer, id: string) {
    const member = yield* household.current(viewer);
    if (member === undefined) return yield* membershipError("not-a-member");
    const [row] = yield* sql<{ sha256: string; content_type: string }>`
      SELECT sha256, content_type FROM photo WHERE id = ${id}`;
    if (row === undefined) return yield* notFound;
    const bytes = yield* files.read(row.sha256);
    return { bytes, contentType: row.content_type };
  });

  return { put, get } as const;
});

export class Photos extends Context.Service<Photos, Effect.Success<typeof make>>()(
  "@namko/server/photos/service/Photos",
) {
  static readonly layer = Layer.effect(Photos, make);
}
