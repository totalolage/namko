import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { EnrichmentManifest, emptyEnrichmentManifest } from "../../../packages/core/src/enrichment";
import {
  type CachedBlob,
  type EnrichmentCache,
  EnrichmentCacheError,
} from "../../../packages/core/src/enrichment-cache";

type SqlValue = string | number | null | Uint8Array;

export interface EnrichmentSqlDatabase {
  readonly execAsync: (source: string) => Promise<void>;
  readonly runAsync: (source: string, ...params: SqlValue[]) => Promise<unknown>;
  readonly getAllAsync: (source: string, ...params: SqlValue[]) => Promise<unknown[]>;
  readonly closeAsync: () => Promise<void>;
}

const migrations = [
  `CREATE TABLE enrichment_manifest (
    membership TEXT PRIMARY KEY,
    body TEXT NOT NULL
  );
  CREATE TABLE enrichment_blob (
    membership TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    content_type TEXT NOT NULL,
    bytes BLOB NOT NULL,
    PRIMARY KEY (membership, sha256)
  );`,
];

const VersionRow = Schema.Struct({ user_version: Schema.Finite });
const ManifestRow = Schema.Struct({ body: Schema.fromJsonString(EnrichmentManifest) });
const BlobRow = Schema.Struct({
  sha256: Schema.String,
  content_type: Schema.String,
  bytes: Schema.Uint8Array,
});
const encodeManifest = Schema.encodeEffect(Schema.fromJsonString(EnrichmentManifest));
const decodeVersion = Schema.decodeUnknownOption(VersionRow);
const decodeManifestRow = Schema.decodeUnknownOption(ManifestRow);
const decodeBlobRow = Schema.decodeUnknownOption(BlobRow);

/** Opens a standalone SQLite cache for enrichment manifests and immutable generated blobs. */
export const openEnrichmentSqlite = Effect.fn("EnrichmentSqlite.open")(function* (
  db: EnrichmentSqlDatabase,
) {
  const lock = Semaphore.makeUnsafe(1);
  const run = <A>(effect: Effect.Effect<A, EnrichmentCacheError>) => lock.withPermits(1)(effect);
  yield* run(migrateDb(db));
  return {
    readManifest: (membership) => run(readManifestRow(db, membership)),
    writeManifest: (membership, manifest) => run(writeManifestRow(db, membership, manifest)),
    readBlob: (membership, sha256) => run(readBlobRow(db, membership, sha256)),
    writeBlob: (membership, blob) => run(writeBlobRow(db, membership, blob)),
    forget: (membership) => run(forgetMembership(db, membership)),
    close: Effect.ignore(trySql(() => db.closeAsync())),
  } satisfies EnrichmentCache;
});

function fail(cause: unknown) {
  return EnrichmentCacheError.make({ cause });
}

function trySql<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: fail });
}

const withTx = Effect.fn("EnrichmentSqlite.withTx")(function* <A>(
  db: EnrichmentSqlDatabase,
  work: Effect.Effect<A, EnrichmentCacheError>,
) {
  yield* trySql(() => db.execAsync("BEGIN IMMEDIATE"));
  return yield* work.pipe(
    Effect.tap(() => trySql(() => db.execAsync("COMMIT"))),
    Effect.onError(() => trySql(() => db.execAsync("ROLLBACK")).pipe(Effect.ignore)),
  );
});

const migrateDb = Effect.fn("EnrichmentSqlite.migrate")(function* (db: EnrichmentSqlDatabase) {
  const [row] = yield* trySql(() => db.getAllAsync("PRAGMA user_version"));
  const current = Option.match(decodeVersion(row), {
    onNone: () => 0,
    onSome: (v) => v.user_version,
  });
  for (let version = current; version < migrations.length; version++) {
    const sql = migrations[version];
    if (sql === undefined) continue;
    yield* withTx(
      db,
      trySql(() => db.execAsync(sql)).pipe(
        Effect.andThen(trySql(() => db.execAsync(`PRAGMA user_version = ${version + 1}`))),
      ),
    );
  }
});

const readManifestRow = Effect.fn("EnrichmentSqlite.readManifest")(function* (
  db: EnrichmentSqlDatabase,
  membership: string,
) {
  const rows = yield* trySql(() =>
    db.getAllAsync("SELECT body FROM enrichment_manifest WHERE membership = ?", membership),
  );
  return Option.match(decodeManifestRow(rows[0]), {
    onNone: () => emptyEnrichmentManifest,
    onSome: (row) => row.body,
  });
});

const writeManifestRow = Effect.fn("EnrichmentSqlite.writeManifest")(function* (
  db: EnrichmentSqlDatabase,
  membership: string,
  manifest: EnrichmentManifest,
) {
  const body = yield* encodeManifest(manifest).pipe(Effect.mapError(fail));
  yield* trySql(() =>
    db.runAsync(
      "INSERT OR REPLACE INTO enrichment_manifest (membership, body) VALUES (?, ?)",
      membership,
      body,
    ),
  );
});

const readBlobRow = Effect.fn("EnrichmentSqlite.readBlob")(function* (
  db: EnrichmentSqlDatabase,
  membership: string,
  sha256: string,
) {
  const rows = yield* trySql(() =>
    db.getAllAsync(
      "SELECT sha256, content_type, bytes FROM enrichment_blob WHERE membership = ? AND sha256 = ?",
      membership,
      sha256,
    ),
  );
  return Option.map(
    decodeBlobRow(rows[0]),
    (row): CachedBlob => ({
      sha256: row.sha256,
      contentType: row.content_type,
      bytes: row.bytes,
    }),
  );
});

const writeBlobRow = Effect.fn("EnrichmentSqlite.writeBlob")(function* (
  db: EnrichmentSqlDatabase,
  membership: string,
  blob: CachedBlob,
) {
  yield* trySql(() =>
    db.runAsync(
      "INSERT OR REPLACE INTO enrichment_blob (membership, sha256, content_type, bytes) VALUES (?, ?, ?, ?)",
      membership,
      blob.sha256,
      blob.contentType,
      blob.bytes,
    ),
  );
});

const forgetMembership = Effect.fn("EnrichmentSqlite.forget")(function* (
  db: EnrichmentSqlDatabase,
  membership: string,
) {
  yield* withTx(
    db,
    trySql(() =>
      db.runAsync("DELETE FROM enrichment_manifest WHERE membership = ?", membership),
    ).pipe(
      Effect.andThen(
        trySql(() => db.runAsync("DELETE FROM enrichment_blob WHERE membership = ?", membership)),
      ),
    ),
  );
});
