import * as Arr from "effect/Array";
import * as Fn from "effect/Function";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { searchKey } from "./ingredient-lookup";
import { dishLimits } from "./recipe-image";

export const EntityKind = Schema.Literals(["ingredient", "recipe"]);
export type EntityKind = typeof EntityKind.Type;

export const AssetVariantName = Schema.Literals(["profile", "hero", "icon", "texture"]);
export type AssetVariantName = typeof AssetVariantName.Type;

export const allVariants: readonly AssetVariantName[] = ["profile", "hero", "icon", "texture"];

/**
 * Variants generated without a request: recipes add hero; ingredients skip it.
 * Texture is deferred for both kinds; existing ready textures stay served.
 * To re-enable, append "texture" to both lists; the server's concept cost
 * estimate (apps/server/src/enrichment/prompts.ts) derives from this list.
 */
export const eagerVariantsFor = (kind: EntityKind): readonly AssetVariantName[] =>
  kind === "recipe" ? ["profile", "hero", "icon"] : ["profile", "icon"];

const LocaleCode = Schema.NonEmptyString.check(
  Schema.isTrimmed(),
  Schema.isPattern(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u),
);

export const VariantAsset = Schema.Struct({
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
  contentType: Schema.NonEmptyString,
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type VariantAsset = typeof VariantAsset.Type;

const ConceptVariants = Schema.Struct({
  profile: Schema.optionalKey(VariantAsset),
  hero: Schema.optionalKey(VariantAsset),
  icon: Schema.optionalKey(VariantAsset),
  texture: Schema.optionalKey(VariantAsset),
});

export const ConceptAssets = Schema.Struct({
  id: Schema.NonEmptyString,
  kind: EntityKind,
  slug: Schema.NonEmptyString,
  variants: ConceptVariants,
});
export type ConceptAssets = typeof ConceptAssets.Type;

export const EntityBinding = Schema.Struct({
  conceptId: Schema.NonEmptyString,
  source: Schema.Literals(["auto", "manual"]),
  status: Schema.Literals(["pending", "ready", "failed"]),
  sharedCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
export type EntityBinding = typeof EntityBinding.Type;

export const TranslationMeta = Schema.Struct({
  sourceText: Schema.String,
  sourceLocale: Schema.String,
});
export type TranslationMeta = typeof TranslationMeta.Type;

export const EnrichmentManifest = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  locales: Schema.Array(LocaleCode),
  entities: Schema.Record(Schema.String, EntityBinding),
  concepts: Schema.Record(Schema.String, ConceptAssets),
  translations: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  translationMeta: Schema.optional(Schema.Record(Schema.String, TranslationMeta)),
});
export type EnrichmentManifest = typeof EnrichmentManifest.Type;

export const emptyEnrichmentManifest: EnrichmentManifest = {
  revision: 0,
  locales: ["cs", "uk"],
  entities: {},
  concepts: {},
  translations: {},
  translationMeta: {},
};

export const EnrichmentSettings = Schema.Struct({
  enabled: Schema.Boolean,
  geminiFallback: Schema.Boolean,
  monthlyCapMicrousd: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  locales: Schema.Array(LocaleCode).check(Schema.isMinLength(1)),
});
export type EnrichmentSettings = typeof EnrichmentSettings.Type;

export const EnrichmentSettingsResponse = Schema.Struct({
  settings: EnrichmentSettings,
  month: Schema.String.check(Schema.isPattern(/^[0-9]{4}-[0-9]{2}$/u)),
  spentMicrousd: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type EnrichmentSettingsResponse = typeof EnrichmentSettingsResponse.Type;

export const RegenerateRequest = Schema.Struct({
  membership: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256)),
  entityKind: EntityKind,
  entityId: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256)),
  instructions: Schema.optionalKey(
    Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(dishLimits.instructions)),
  ),
  referenceSha256: Schema.optionalKey(VariantAsset.fields.sha256),
  detach: Schema.optional(Schema.Boolean),
});
export type RegenerateRequest = typeof RegenerateRequest.Type;

/** Only a displayed recipe illustration can supply a reference for adjustment. */
export function recipeImageRequest(input: {
  readonly membership: string;
  readonly recipe: string;
  readonly instructions?: string | undefined;
  readonly referenceSha256?: string | undefined;
}): RegenerateRequest {
  const instructions = Str.trim(input.instructions ?? "");
  const recipe = {
    membership: input.membership,
    entityKind: "recipe",
    entityId: input.recipe,
  } as const;
  const body = instructions === "" ? recipe : { ...recipe, instructions };
  return input.referenceSha256 === undefined
    ? body
    : { ...body, referenceSha256: input.referenceSha256 };
}

export const UpdateSettingsRequest = Schema.Struct({
  membership: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256)),
  enabled: Schema.optional(Schema.Boolean),
  geminiFallback: Schema.optional(Schema.Boolean),
  monthlyCapMicrousd: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  locales: Schema.optional(Schema.Array(LocaleCode).check(Schema.isMinLength(1))),
});
export type UpdateSettingsRequest = typeof UpdateSettingsRequest.Type;

export const entityKey: {
  (id: string): (kind: EntityKind) => string;
  (kind: EntityKind, id: string): string;
} = Fn.dual(2, (kind: EntityKind, id: string) => `${kind}:${id}`);

/** Deterministic Layer 1 normalization: strips diacritics, fat %, pack weights and noise tokens. */
const noisePatterns: readonly RegExp[] = [
  /\b\d+(?:[.,]\d+)?\s*%/gu,
  /\b\d+(?:[.,]\d+)?\s*(?:kg|g|mg|ml|dl|cl|l|ks|pcs)\b/gu,
  /\b(?:bio|eco|eko|organic|bez\s+laktozy|lactose\s+free|bez\s+lepku|gluten\s+free|cerstv[ayeio]?|fresh|extra|premium|classic|klasik)\b/gu,
];

export function normalizeConceptKey(text: string): string {
  let key: string = searchKey(text);
  for (const pattern of noisePatterns) key = Str.replace(pattern, " ")(key);
  return Str.trim(Str.replace(/[^a-z0-9\p{L}]+/gu, " ")(key));
}

/** Resolves the best ready asset for an entity slot, falling back to `profile` if needed. */
export const resolveEntityAsset: {
  (
    kind: EntityKind,
    id: string,
    variant: AssetVariantName,
  ): (manifest: EnrichmentManifest) => VariantAsset | undefined;
  (
    manifest: EnrichmentManifest,
    kind: EntityKind,
    id: string,
    variant: AssetVariantName,
  ): VariantAsset | undefined;
} = Fn.dual(
  4,
  (
    manifest: EnrichmentManifest,
    kind: EntityKind,
    id: string,
    variant: AssetVariantName,
  ): VariantAsset | undefined => {
    const binding = manifest.entities[entityKey(kind, id)];
    if (binding === undefined) return undefined;
    const concept = manifest.concepts[binding.conceptId];
    if (concept === undefined) return undefined;
    const direct = concept.variants[variant];
    if (direct !== undefined) return direct;
    if (variant === "texture") return undefined;
    return concept.variants.profile;
  },
);

/** Returns the translated entity name when fresh for `fallbackName`, never overriding the typed locale. */
export const localizedEntityName: {
  (
    kind: EntityKind,
    id: string,
    fallbackName: string,
    locale: string,
  ): (manifest: EnrichmentManifest) => string;
  (
    manifest: EnrichmentManifest,
    kind: EntityKind,
    id: string,
    fallbackName: string,
    locale: string,
  ): string;
} = Fn.dual(
  5,
  (
    manifest: EnrichmentManifest,
    kind: EntityKind,
    id: string,
    fallbackName: string,
    locale: string,
  ): string => {
    const key = entityKey(kind, id);
    const meta = manifest.translationMeta?.[key];
    if (meta !== undefined) {
      if (Str.trim(meta.sourceText) !== Str.trim(fallbackName)) return fallbackName;
      if (meta.sourceLocale === locale) return fallbackName;
    }
    const row = manifest.translations[key];
    const translated = row?.[locale];
    return translated !== undefined && Str.trim(translated) !== "" ? translated : fallbackName;
  },
);

/** Collects all known fresh localized names for an entity so autocomplete works across languages. */
export const allEntityNames: {
  (
    kind: EntityKind,
    id: string,
    fallbackName: string,
  ): (manifest: EnrichmentManifest) => readonly string[];
  (
    manifest: EnrichmentManifest,
    kind: EntityKind,
    id: string,
    fallbackName: string,
  ): readonly string[];
} = Fn.dual(
  4,
  (
    manifest: EnrichmentManifest,
    kind: EntityKind,
    id: string,
    fallbackName: string,
  ): readonly string[] => {
    const key = entityKey(kind, id);
    const meta = manifest.translationMeta?.[key];
    if (meta !== undefined && Str.trim(meta.sourceText) !== Str.trim(fallbackName)) {
      return [fallbackName];
    }
    const row = manifest.translations[key];
    if (row === undefined) return [fallbackName];
    const values = Arr.filter(Rec.values(row), (value) => Str.trim(value) !== "");
    return Arr.dedupe([fallbackName, ...values]);
  },
);

/** Builds a lookup map of item ID -> extra fresh localized names for cross-locale search. */
export function itemTranslationAliases(input: {
  readonly manifest: EnrichmentManifest;
  readonly catalog?: ReadonlyMap<string, string> | undefined;
}): ReadonlyMap<string, readonly string[]> {
  const prefix = "ingredient:";
  const entries: Array<readonly [string, readonly string[]]> = [];
  for (const [key, row] of Rec.toEntries(input.manifest.translations)) {
    if (!Str.startsWith(prefix)(key)) continue;
    const itemId = Str.slice(prefix.length)(key);
    const meta = input.manifest.translationMeta?.[key];
    const current = input.catalog?.get(itemId);
    if (
      meta !== undefined &&
      current !== undefined &&
      Str.trim(meta.sourceText) !== Str.trim(current)
    ) {
      continue;
    }
    const values = Arr.filter(Rec.values(row), (value) => Str.trim(value) !== "");
    if (values.length > 0) entries.push([itemId, values]);
  }
  return new Map(entries);
}

/** Formats micro-USD (1e-6 USD) into a compact currency string like "$2.45". */
export const formatMicrousd = (microusd: number): string =>
  `$${(Math.max(0, microusd) / 1_000_000).toFixed(2)}`;
