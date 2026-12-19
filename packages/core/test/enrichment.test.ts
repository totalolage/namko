import { expect, test } from "bun:test";
import * as Str from "effect/String";
import {
  allEntityNames,
  allVariants,
  type EnrichmentManifest,
  eagerVariantsFor,
  emptyEnrichmentManifest,
  entityKey,
  formatMicrousd,
  isEntityPending,
  itemTranslationAliases,
  localizedEntityName,
  normalizeConceptKey,
  resolveEntityAsset,
} from "../src/enrichment";
import {
  ingredientLookup,
  ingredientNamed,
  recipeIngredientMatches,
} from "../src/ingredient-lookup";

const shaProfile = Str.repeat(64)("a");
const shaIcon = Str.repeat(64)("b");
const shaTexture = Str.repeat(64)("c");

const sampleManifest: EnrichmentManifest = {
  revision: 4,
  locales: ["cs", "uk"],
  entities: {
    [entityKey("ingredient", "i-cream")]: {
      conceptId: "c-cream",
      source: "auto",
      status: "ready",
      sharedCount: 2,
    },
    [entityKey("recipe", "r-pending")]: {
      conceptId: "c-pending",
      source: "auto",
      status: "pending",
      sharedCount: 1,
    },
  },
  concepts: {
    "c-cream": {
      id: "c-cream",
      kind: "ingredient",
      slug: "cream",
      variants: {
        profile: { sha256: shaProfile, contentType: "image/webp", width: 768, height: 768 },
        icon: { sha256: shaIcon, contentType: "image/webp", width: 256, height: 256 },
        texture: { sha256: shaTexture, contentType: "image/webp", width: 512, height: 512 },
      },
    },
    "c-pending": {
      id: "c-pending",
      kind: "recipe",
      slug: "goulash",
      variants: {},
    },
  },
  translations: {
    [entityKey("ingredient", "i-cream")]: {
      cs: "Smetana na vaření",
      uk: "Вершки для приготування",
    },
    [entityKey("recipe", "r-pending")]: {
      cs: "Guláš",
      uk: "Гуляш",
    },
  },
  translationMeta: {
    [entityKey("ingredient", "i-cream")]: {
      sourceText: "Smetana na vaření 12%",
      sourceLocale: "cs",
    },
    [entityKey("recipe", "r-pending")]: {
      sourceText: "Guláš",
      sourceLocale: "cs",
    },
  },
};

test("normalizeConceptKey strips diacritics, fat percentages, weights and noise qualifiers", () => {
  expect(normalizeConceptKey("  Smetana na vaření 12% 250 ml BIO ")).toBe("smetana na vareni");
  expect(normalizeConceptKey("Mléko čerstvé 3,5% 1 l bez laktózy")).toBe("mleko");
  expect(normalizeConceptKey("Вершки 33%")).toBe("вершки");
});

test("eagerVariantsFor includes hero for recipes and skips it for ingredients", () => {
  expect(allVariants).toEqual(["profile", "hero", "icon", "texture"]);
  expect(eagerVariantsFor("recipe")).toEqual(["profile", "hero", "icon", "texture"]);
  expect(eagerVariantsFor("ingredient")).toEqual(["profile", "icon", "texture"]);
});

test("resolveEntityAsset returns requested variant, falls back to profile, never falls back for texture", () => {
  expect(resolveEntityAsset(sampleManifest, "ingredient", "i-cream", "icon")?.sha256).toBe(shaIcon);
  expect(resolveEntityAsset(sampleManifest, "ingredient", "i-cream", "hero")?.sha256).toBe(
    shaProfile,
  );
  expect(resolveEntityAsset(sampleManifest, "ingredient", "i-cream", "texture")?.sha256).toBe(
    shaTexture,
  );
  expect(resolveEntityAsset(sampleManifest, "recipe", "r-pending", "texture")).toBeUndefined();
  expect(
    resolveEntityAsset(emptyEnrichmentManifest, "ingredient", "i-cream", "icon"),
  ).toBeUndefined();
});

test("localizedEntityName and allEntityNames resolve fresh translations and never mask renames or typed locale", () => {
  expect(
    localizedEntityName(sampleManifest, "ingredient", "i-cream", "Smetana na vaření 12%", "uk"),
  ).toBe("Вершки для приготування");
  // Never replace the name in the locale it was typed in.
  expect(
    localizedEntityName(sampleManifest, "ingredient", "i-cream", "Smetana na vaření 12%", "cs"),
  ).toBe("Smetana na vaření 12%");
  // Immediately reflect a rename even before re-translation runs (R1).
  expect(
    localizedEntityName(sampleManifest, "ingredient", "i-cream", "Smetana ke šlehání 33%", "uk"),
  ).toBe("Smetana ke šlehání 33%");
  expect(
    localizedEntityName(sampleManifest, "ingredient", "i-cream", "Smetana na vaření 12%", "en"),
  ).toBe("Smetana na vaření 12%");
  expect(allEntityNames(sampleManifest, "ingredient", "i-cream", "Smetana na vaření 12%")).toEqual([
    "Smetana na vaření 12%",
    "Smetana na vaření",
    "Вершки для приготування",
  ]);
  expect(allEntityNames(sampleManifest, "ingredient", "i-cream", "Smetana ke šlehání 33%")).toEqual(
    ["Smetana ke šlehání 33%"],
  );
  expect(allEntityNames(sampleManifest, "ingredient", "missing", "Mléko")).toEqual(["Mléko"]);
  expect(isEntityPending(sampleManifest, "recipe", "r-pending")).toBe(true);
  expect(isEntityPending(sampleManifest, "ingredient", "i-cream")).toBe(false);
  expect(formatMicrousd(2_450_000)).toBe("$2.45");
});

test("ingredientLookup and ingredientNamed match across fresh localized aliases and skip stale ones", () => {
  const catalog = new Map([["i-cream", "Smetana na vaření 12%"]]);
  const aliases = itemTranslationAliases({ manifest: sampleManifest, catalog });
  expect(ingredientNamed({ text: "Вершки для приготування", aliases })(catalog)).toBe("i-cream");
  expect(ingredientLookup({ text: "верш", locale: "uk", aliases })(catalog)).toEqual({
    matches: [{ item: "i-cream", name: "Smetana na vaření 12%" }],
    create: "верш",
  });
  expect(
    ingredientLookup({ text: "Вершки для приготування", locale: "uk", aliases })(catalog),
  ).toEqual({
    matches: [{ item: "i-cream", name: "Smetana na vaření 12%" }],
    create: null,
  });
  expect(
    recipeIngredientMatches({
      text: "верш",
      locale: "uk",
      aliases,
      draftNames: ["Вершки для приготування", "Вершки густі", " вершки густі "],
    })(catalog),
  ).toEqual([
    { item: "", name: "Вершки густі" },
    { item: "i-cream", name: "Smetana na vaření 12%" },
  ]);
  const renamedCatalog = new Map([["i-cream", "Mléko polotučné"]]);
  const staleAliases = itemTranslationAliases({
    manifest: sampleManifest,
    catalog: renamedCatalog,
  });
  expect(staleAliases.size).toBe(0);
});
