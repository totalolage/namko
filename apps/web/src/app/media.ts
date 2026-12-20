import {
  type AssetVariantName,
  type EnrichmentManifest,
  type EntityKind,
  resolveEntityAsset,
} from "../../../../packages/core/src/enrichment";

const photoUrl = (photo: string) => `/api/photos/${encodeURIComponent(photo)}`;

/** Prefers the per-membership cached enrichment blob URL, falling back to any legacy photo ID. */
export const entityAssetUrl = (input: {
  readonly manifest: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
  readonly kind: EntityKind;
  readonly id: string;
  readonly variant: AssetVariantName;
  readonly legacy: string;
}): string => {
  const asset = resolveEntityAsset(input.manifest, input.kind, input.id, input.variant);
  const cached = asset === undefined ? undefined : input.blobs[asset.sha256];
  if (cached !== undefined && cached !== "") return cached;
  return input.legacy === "" ? "" : photoUrl(input.legacy);
};
