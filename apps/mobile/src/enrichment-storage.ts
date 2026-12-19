import * as Effect from "effect/Effect";
import { openDatabaseAsync } from "expo-sqlite";
import {
  type EnrichmentCache,
  EnrichmentCacheError,
} from "../../../packages/core/src/enrichment-cache";
import { openEnrichmentSqlite } from "./enrichment-sqlite";

/** Android keeps cached enrichment manifests and immutable generated blobs in SQLite. */
export const openEnrichmentCache: Effect.Effect<EnrichmentCache, EnrichmentCacheError> =
  Effect.tryPromise({
    try: () => openDatabaseAsync("namko-enrichment.db"),
    catch: (cause) => EnrichmentCacheError.make({ cause }),
  }).pipe(Effect.flatMap(openEnrichmentSqlite), Effect.withSpan("openEnrichmentCache"));
