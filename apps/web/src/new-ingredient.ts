import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  appendPack,
  checkIngredientName,
  hasPendingPack,
  ingredientNameMessage,
} from "../../../packages/core/src/ingredient-creation";
import type { UnitCatalog } from "../../../packages/core/src/unit-catalog";
import { unitKey } from "../../../packages/core/src/unit-lookup";
import { t } from "./locale";
import { lookup } from "./present";
import { canonicalUnitNamed } from "./units";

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
    const check = checkIngredientName(combinedCatalog(input.catalog, input.fresh))(text);
    if (check.kind !== "existing") return check;
    const fresh = Str.startsWith(freshPrefix)(check.item);
    return { ...check, fresh, item: fresh ? Str.slice(1)(check.item) : check.item };
  };

export const freshNameError = (check: FreshNameCheck) =>
  check.kind === "existing" && check.fresh
    ? t(
        `„${check.name}“ už je v tomto receptu jako nová surovina.`,
        `«${check.name}» вже є в цьому рецепті як новий інгредієнт.`,
      )
    : ingredientNameMessage(t)(check);

export type PackResult =
  | { readonly ok: true; readonly packs: readonly PackSize[] }
  | { readonly ok: false; readonly error: string };

/** Validates and appends one common pack size. Units resolve to known household terms. */
export const addPack =
  (input: { readonly amount: string; readonly unit: string; readonly units: UnitCatalog }) =>
  (packs: readonly PackSize[]): PackResult => {
    const typed = unitKey(input.unit) === "" ? "" : Str.trim(input.unit);
    const unit = typed === "" ? "" : (canonicalUnitNamed(input.units)(typed) ?? typed);
    const result = appendPack(t)({ amount: input.amount, unit })(packs);
    return result.ok ? { ok: true, packs: result.value } : result;
  };

/** Includes a partially or fully typed pack on submit; ignores completely blank pack fields. */
export const withPendingPack =
  (input: { readonly amount: string; readonly unit: string; readonly units: UnitCatalog }) =>
  (packs: readonly PackSize[]): PackResult =>
    !hasPendingPack(input) ? { ok: true, packs } : addPack(input)(packs);
