import {
  type AssetVariantName,
  type EntityKind,
  resolveEntityAsset,
} from "../../../../../packages/core/src/enrichment";
import { useEnrichment, useEnrichmentBlob } from "../enrichment/hooks";
import { useStoredPhoto } from "./use-stored-photo";

export function useResolvedSurfaceSource(props: {
  readonly id: string;
  readonly entity?: { readonly kind: EntityKind; readonly id: string } | undefined;
  readonly variant?: AssetVariantName | undefined;
}) {
  const { manifest } = useEnrichment();
  const { entity, variant } = props;
  const sha256 =
    entity === undefined
      ? undefined
      : resolveEntityAsset(manifest, entity.kind, entity.id, variant ?? "profile")?.sha256;
  const enriched = useEnrichmentBlob(sha256);
  const legacy = useStoredPhoto(enriched.kind === "ready" ? "" : props.id);
  if (enriched.kind === "ready") return enriched;
  if (legacy.kind === "ready" || legacy.kind === "loading") return legacy;
  // Server work may be budget-paused indefinitely. Only actual retrieval shows loading dots.
  return sha256 === undefined ? legacy : enriched;
}
