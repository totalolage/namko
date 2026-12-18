import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { EnrichmentManifest, emptyEnrichmentManifest } from "./enrichment";

export class EnrichmentCacheError extends Schema.TaggedError<
  EnrichmentCacheError,
  { readonly brand: unique symbol }
>()("EnrichmentCacheError", {
  cause: Schema.Defect(),
}) {}

const fail = (cause: unknown) => EnrichmentCacheError.make({ cause });

export interface CachedBlob {
  readonly sha256: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

/** Membership-scoped offline cache for enrichment manifests and immutable generated blobs. */
export interface EnrichmentCache {
  readonly readManifest: (
    membership: string,
  ) => Effect.Effect<EnrichmentManifest, EnrichmentCacheError>;
  readonly writeManifest: (
    membership: string,
    manifest: EnrichmentManifest,
  ) => Effect.Effect<void, EnrichmentCacheError>;
  readonly readBlob: (
    membership: string,
    sha256: string,
  ) => Effect.Effect<Option.Option<CachedBlob>, EnrichmentCacheError>;
  readonly writeBlob: (
    membership: string,
    blob: CachedBlob,
  ) => Effect.Effect<void, EnrichmentCacheError>;
  readonly forget: (membership: string) => Effect.Effect<void, EnrichmentCacheError>;
  readonly close: Effect.Effect<void>;
}

export function createMemoryEnrichmentCache(): EnrichmentCache {
  const manifests = new Map<string, EnrichmentManifest>();
  const blobs = new Map<string, Map<string, CachedBlob>>();
  return {
    readManifest: (membership) =>
      Effect.sync(() => manifests.get(membership) ?? emptyEnrichmentManifest),
    writeManifest: (membership, manifest) =>
      Effect.sync(() => {
        manifests.set(membership, manifest);
      }),
    readBlob: (membership, sha256) =>
      Effect.sync(() => Option.fromUndefinedOr(blobs.get(membership)?.get(sha256))),
    writeBlob: (membership, blob) =>
      Effect.sync(() => {
        const bucket = blobs.get(membership) ?? new Map<string, CachedBlob>();
        bucket.set(blob.sha256, blob);
        blobs.set(membership, bucket);
      }),
    forget: (membership) =>
      Effect.sync(() => {
        manifests.delete(membership);
        blobs.delete(membership);
      }),
    close: Effect.void,
  };
}

// Structural subset of IndexedDB so packages/core typechecks without DOM lib.
export type EnrichmentIdbKey = string | number | readonly EnrichmentIdbKey[];
export interface EnrichmentKeyRange {
  readonly lower: EnrichmentIdbKey;
  readonly upper: EnrichmentIdbKey;
}
interface ManifestRow {
  readonly membership: string;
  readonly manifest: EnrichmentManifest;
}
interface BlobRow {
  readonly membership: string;
  readonly sha256: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}
export type EnrichmentStored = ManifestRow | BlobRow;

export interface EnrichmentIdbRequest<T> {
  readonly result: T;
  readonly error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}
export interface EnrichmentIdbObjectStore {
  readonly put: (value: EnrichmentStored) => EnrichmentIdbRequest<EnrichmentIdbKey>;
  readonly get: (key: EnrichmentIdbKey) => EnrichmentIdbRequest<unknown>;
  readonly delete: (query: EnrichmentIdbKey | EnrichmentKeyRange) => EnrichmentIdbRequest<unknown>;
}
export interface EnrichmentIdbTransaction {
  readonly error: Error | null;
  readonly objectStore: (name: string) => EnrichmentIdbObjectStore;
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}
export interface EnrichmentIdbDatabase {
  readonly createObjectStore: (name: string, options: { keyPath: string | string[] }) => void;
  readonly transaction: (
    names: string[],
    mode: "readonly" | "readwrite",
  ) => EnrichmentIdbTransaction;
  readonly close: () => void;
  onversionchange: (() => void) | null;
}
export interface EnrichmentIdbOpenRequest extends EnrichmentIdbRequest<EnrichmentIdbDatabase> {
  onupgradeneeded: ((event: { readonly oldVersion: number }) => void) | null;
  onblocked: (() => void) | null;
}
export interface EnrichmentIdbFactory {
  readonly open: (name: string, version: number) => EnrichmentIdbOpenRequest;
}
export interface EnrichmentKeyRangeFactory {
  readonly bound: (lower: EnrichmentIdbKey, upper: EnrichmentIdbKey) => EnrichmentKeyRange;
}

const ManifestRowSchema = Schema.Struct({
  membership: Schema.String,
  manifest: EnrichmentManifest,
});
const BlobRowSchema = Schema.Struct({
  membership: Schema.String,
  sha256: Schema.String,
  contentType: Schema.String,
  bytes: Schema.Uint8Array,
});
const decodeManifestRow = Schema.decodeUnknownOption(ManifestRowSchema);
const decodeBlobRow = Schema.decodeUnknownOption(BlobRowSchema);

const isIdbFactory = Schema.is(
  Schema.declare(
    (value): value is EnrichmentIdbFactory =>
      Predicate.hasProperty(value, "open") && Predicate.isFunction(value.open),
  ),
);
const isKeyRangeFactory = Schema.is(
  Schema.declare(
    (value): value is EnrichmentKeyRangeFactory =>
      Predicate.hasProperty(value, "bound") && Predicate.isFunction(value.bound),
  ),
);

export const openIndexedDbEnrichmentCache = Effect.fn("EnrichmentCache.openIndexedDb")(
  function* (options: {
    readonly name: string;
    readonly factory?: EnrichmentIdbFactory | undefined;
    readonly keyRange?: EnrichmentKeyRangeFactory | undefined;
  }) {
    const factory = Option.fromUndefinedOr(options.factory).pipe(Option.orElse(browserFactory));
    const keyRange = Option.fromUndefinedOr(options.keyRange).pipe(Option.orElse(browserKeyRange));
    if (Option.isNone(factory) || Option.isNone(keyRange)) {
      return createMemoryEnrichmentCache();
    }
    const db = yield* openDb(factory.value, options.name);
    return makeIndexedDbCache(db, keyRange.value);
  },
);

function makeIndexedDbCache(
  db: EnrichmentIdbDatabase,
  range: EnrichmentKeyRangeFactory,
): EnrichmentCache {
  return {
    readManifest: Effect.fn("EnrichmentCache.readManifest")(function* (membership: string) {
      const tx = db.transaction(["manifests"], "readonly");
      const raw = yield* runRequest(() => tx.objectStore("manifests").get(membership));
      return Option.match(decodeManifestRow(raw), {
        onNone: () => emptyEnrichmentManifest,
        onSome: (row) => row.manifest,
      });
    }),
    writeManifest: Effect.fn("EnrichmentCache.writeManifest")(function* (
      membership: string,
      manifest: EnrichmentManifest,
    ) {
      const tx = db.transaction(["manifests"], "readwrite");
      tx.objectStore("manifests").put({ membership, manifest });
      yield* runTransaction(tx);
    }),
    readBlob: Effect.fn("EnrichmentCache.readBlob")(function* (membership: string, sha256: string) {
      const tx = db.transaction(["blobs"], "readonly");
      const raw = yield* runRequest(() => tx.objectStore("blobs").get([membership, sha256]));
      return Option.map(
        decodeBlobRow(raw),
        (row): CachedBlob => ({
          sha256: row.sha256,
          contentType: row.contentType,
          bytes: row.bytes,
        }),
      );
    }),
    writeBlob: Effect.fn("EnrichmentCache.writeBlob")(function* (
      membership: string,
      blob: CachedBlob,
    ) {
      const tx = db.transaction(["blobs"], "readwrite");
      tx.objectStore("blobs").put({ membership, ...blob });
      yield* runTransaction(tx);
    }),
    forget: Effect.fn("EnrichmentCache.forget")(function* (membership: string) {
      const tx = db.transaction(["manifests", "blobs"], "readwrite");
      tx.objectStore("manifests").delete(membership);
      tx.objectStore("blobs").delete(range.bound([membership, ""], [membership, "\uffff"]));
      yield* runTransaction(tx);
    }),
    close: Effect.sync(() => db.close()),
  };
}

function browserFactory(): Option.Option<EnrichmentIdbFactory> {
  const candidate = Reflect.get(globalThis, "indexedDB");
  return isIdbFactory(candidate) ? Option.some(candidate) : Option.none();
}

function browserKeyRange(): Option.Option<EnrichmentKeyRangeFactory> {
  const candidate = Reflect.get(globalThis, "IDBKeyRange");
  return isKeyRangeFactory(candidate) ? Option.some(candidate) : Option.none();
}

function runRequest<T>(make: () => EnrichmentIdbRequest<T>) {
  return Effect.callback<T, EnrichmentCacheError>((resume) => {
    const req = make();
    req.onsuccess = () => resume(Effect.succeed(req.result));
    req.onerror = () =>
      resume(Effect.fail(fail(req.error ?? new Error("IndexedDB request failed"))));
  });
}

function runTransaction(tx: EnrichmentIdbTransaction) {
  return Effect.callback<void, EnrichmentCacheError>((resume) => {
    tx.oncomplete = () => resume(Effect.void);
    tx.onerror = () => resume(Effect.fail(fail(tx.error ?? new Error("IndexedDB tx error"))));
    tx.onabort = () => resume(Effect.fail(fail(tx.error ?? new Error("IndexedDB tx abort"))));
  });
}

function openDb(factory: EnrichmentIdbFactory, name: string) {
  return Effect.callback<EnrichmentIdbDatabase, EnrichmentCacheError>((resume) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) {
        req.result.createObjectStore("manifests", { keyPath: "membership" });
        req.result.createObjectStore("blobs", { keyPath: ["membership", "sha256"] });
      }
    };
    req.onblocked = () => resume(Effect.fail(fail(new Error("IndexedDB upgrade blocked"))));
    req.onerror = () => resume(Effect.fail(fail(req.error ?? new Error("IndexedDB open failed"))));
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resume(Effect.succeed(db));
    };
  });
}
