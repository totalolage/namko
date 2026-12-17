import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { ingredientNamed, searchKey } from "../../../packages/core/src/ingredient-lookup";
import type { UnitCatalog } from "../../../packages/core/src/unit-catalog";
import { t } from "./locale";
import { lookup, parseAmount } from "./present";
import { unitNamed } from "./units";

export interface NamedFresh {
  readonly id: string;
  readonly name: string;
}

export interface PackSize {
  readonly amount: number;
  readonly unit: string;
}

export interface IngredientMatch {
  readonly item: string;
  readonly name: string;
  readonly fresh: boolean;
}

const freshPrefix = "\u0000";
const maxName = 256;

const combinedCatalog = (
  catalog: ReadonlyMap<string, string>,
  fresh: readonly NamedFresh[],
): ReadonlyMap<string, string> =>
  new Map([
    ...catalog,
    ...Arr.map(fresh, (entry) => [`${freshPrefix}${entry.id}`, entry.name] as const),
  ]);

/**
 * Household items and staged new items matching the search, plus the typed text to create only
 * when neither already has that name.
 */
export const ingredientSuggestions = (input: {
  readonly text: string;
  readonly catalog: ReadonlyMap<string, string>;
  readonly fresh: readonly NamedFresh[];
}) => {
  const { matches, create } = lookup({
    catalog: combinedCatalog(input.catalog, input.fresh),
    text: input.text,
  });
  return {
    matches: Arr.map(matches, ({ item, name }): IngredientMatch => {
      const fresh = Str.startsWith(freshPrefix)(item);
      return { item: fresh ? Str.slice(1)(item) : item, name, fresh };
    }),
    create,
  };
};

export type FreshNameCheck =
  | { readonly kind: "ok"; readonly name: string }
  | { readonly kind: "empty" }
  | { readonly kind: "long" }
  | {
      readonly kind: "existing";
      readonly item: string;
      readonly name: string;
      readonly fresh: boolean;
    };

/** A new ingredient name must be non-empty, within the limit, and unique across catalog and draft. */
export const checkFreshName =
  (input: {
    readonly catalog: ReadonlyMap<string, string>;
    readonly fresh: readonly NamedFresh[];
  }) =>
  (text: string): FreshNameCheck => {
    const name = Str.trim(text);
    if (name === "") return { kind: "empty" };
    if (name.length > maxName) return { kind: "long" };
    const existing = ingredientNamed(name)(input.catalog);
    if (existing !== null)
      return {
        kind: "existing",
        item: existing,
        name: input.catalog.get(existing) ?? name,
        fresh: false,
      };
    const staged = new Map(Arr.map(input.fresh, (entry) => [entry.id, entry.name] as const));
    const draft = ingredientNamed(name)(staged);
    if (draft !== null)
      return { kind: "existing", item: draft, name: staged.get(draft) ?? name, fresh: true };
    return { kind: "ok", name };
  };

export const freshNameError = (check: FreshNameCheck) => {
  switch (check.kind) {
    case "ok":
      return "";
    case "empty":
      return t("Zadejte název suroviny.", "Введіть назву інгредієнта.");
    case "long":
      return t("Název může mít nejvýš 256 znaků.", "Назва може мати щонайбільше 256 символів.");
    case "existing":
      return check.fresh
        ? t(
            `„${check.name}“ už je v tomto receptu jako nová surovina.`,
            `«${check.name}» вже є в цьому рецепті як новий інгредієнт.`,
          )
        : t(`„${check.name}“ už v domácnosti je.`, `«${check.name}» вже є в домівці.`);
  }
};

export type PackResult =
  | { readonly ok: true; readonly packs: readonly PackSize[] }
  | { readonly ok: false; readonly error: string };

const packKey = (pack: PackSize) => `${pack.amount}\u0000${searchKey(pack.unit)}`;

/** Validates and appends one common pack size. Units resolve to known household terms. */
export const addPack =
  (input: { readonly amount: string; readonly unit: string; readonly units: UnitCatalog }) =>
  (packs: readonly PackSize[]): PackResult => {
    const amount = parseAmount(input.amount);
    if (amount === "invalid" || amount === null || amount <= 0)
      return {
        ok: false,
        error: t(
          "Velikost balení musí být kladné číslo.",
          "Розмір упаковки має бути додатним числом.",
        ),
      };
    const typed = Str.trim(input.unit);
    const unit = unitNamed(input.units)(typed) ?? typed;
    if (unit === "" || unit.length > maxName)
      return {
        ok: false,
        error: t("Zadejte jednotku balení.", "Введіть одиницю упаковки."),
      };
    const next = { amount, unit };
    if (Arr.some(packs, (pack) => packKey(pack) === packKey(next)))
      return {
        ok: false,
        error: t("Toto balení už je v seznamu.", "Ця упаковка вже є у списку."),
      };
    return { ok: true, packs: [...packs, next] };
  };

/** Includes a partially or fully typed pack on submit; ignores completely blank pack fields. */
export const withPendingPack =
  (input: { readonly amount: string; readonly unit: string; readonly units: UnitCatalog }) =>
  (packs: readonly PackSize[]): PackResult =>
    Str.trim(input.amount) === "" && Str.trim(input.unit) === ""
      ? { ok: true, packs }
      : addPack(input)(packs);
