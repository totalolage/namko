import {
  type AssetVariantName,
  type EntityKind,
  isEntityPending,
  resolveEntityAsset,
} from "../../../../../packages/core/src/enrichment";
import { useEnrichment, useEnrichmentBlob } from "../enrichment/hooks";
import { useStoredPhoto } from "./use-stored-photo";

function lookupEntityState(
  manifest: ReturnType<typeof useEnrichment>["manifest"],
  entity: { readonly kind: EntityKind; readonly id: string } | undefined,
  variant: AssetVariantName | undefined,
) {
  if (entity === undefined) return { sha256: undefined, pending: false };
  const asset = resolveEntityAsset(manifest, entity.kind, entity.id, variant ?? "profile");
  const pending = asset === undefined && isEntityPending(manifest, entity.kind, entity.id);
  return { sha256: asset?.sha256, pending };
}

export function useResolvedSurfaceSource(props: {
  readonly id: string;
  readonly entity?: { readonly kind: EntityKind; readonly id: string } | undefined;
  readonly variant?: AssetVariantName | undefined;
}) {
  const { manifest } = useEnrichment();
  const { sha256, pending } = lookupEntityState(manifest, props.entity, props.variant);
  const enriched = useEnrichmentBlob(sha256);
  const legacy = useStoredPhoto(enriched.kind === "ready" ? "" : props.id);
  if (enriched.kind === "ready") return enriched;
  if (legacy.kind === "ready" || legacy.kind === "loading") return legacy;
  if (sha256 !== undefined) return enriched;
  return pending ? ({ kind: "loading" } as const) : legacy;
}
