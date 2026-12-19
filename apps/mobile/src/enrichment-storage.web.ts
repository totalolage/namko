import type * as Effect from "effect/Effect";
import {
  type EnrichmentCache,
  type EnrichmentCacheError,
  openIndexedDbEnrichmentCache,
} from "../../../packages/core/src/enrichment-cache";

/** The Expo web PWA keeps cached enrichment manifests and blobs in its own IndexedDB database. */
export const openEnrichmentCache: Effect.Effect<EnrichmentCache, EnrichmentCacheError> =
  openIndexedDbEnrichmentCache({ name: "namko-enrichment-pwa" });
