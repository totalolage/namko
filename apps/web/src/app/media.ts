import {
  type AssetVariantName,
  type EnrichmentManifest,
  type EntityKind,
  resolveEntityAsset,
} from "../../../../packages/core/src/enrichment";

const photoUrl = (photo: string) => `/api/photos/${encodeURIComponent(photo)}`;

export interface DisplayedAsset {
  readonly src: string;
  readonly referenceSha256: string | undefined;
}

/** Resolves the displayed image URL and, only when displaying a cached enrichment asset, its SHA-256. */
export const displayedEntityAsset = (input: {
  readonly manifest: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
  readonly kind: EntityKind;
  readonly id: string;
  readonly variant: AssetVariantName;
  readonly legacy: string;
}): DisplayedAsset => {
  const asset = resolveEntityAsset(input.manifest, input.kind, input.id, input.variant);
  const cached = asset === undefined ? undefined : input.blobs[asset.sha256];
  if (asset !== undefined && cached !== undefined && cached !== "") {
    return { src: cached, referenceSha256: asset.sha256 };
  }
  return {
    src: input.legacy === "" ? "" : photoUrl(input.legacy),
    referenceSha256: undefined,
  };
};

/** Prefers the per-membership cached enrichment blob URL, falling back to any legacy photo ID. */
export const entityAssetUrl = (input: {
  readonly manifest: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
  readonly kind: EntityKind;
  readonly id: string;
  readonly variant: AssetVariantName;
  readonly legacy: string;
}): string => displayedEntityAsset(input).src;
