import * as Arr from "effect/Array";
import { packUnit } from "./operations";
import { measure, type UnitCatalog, unitNames } from "./unit-catalog";
import { lookup } from "./unit-graph";
import { namedUnitOption, type UnitOption, unitOptionsOf } from "./unit-lookup";

/** Projection fields used to discover which units a household item already comes in. */
export interface ItemUnitSource {
  readonly units: UnitCatalog;
  readonly recipes: readonly {
    readonly ingredients: readonly { readonly item: string; readonly unit: string }[];
  }[];
  readonly rows: readonly { readonly item: string; readonly unit: string }[];
  readonly trips?: ReadonlyMap<number, readonly { readonly item: string; readonly unit: string }[]>;
  readonly purchases: readonly {
    readonly item: string;
    readonly unit: string;
    readonly pack?: { readonly unit: string } | undefined;
  }[];
}

/**
 * Household units partitioned for one ingredient:
 * - `direct`: canonical units the ingredient already uses
 * - `convertible`: other canonical units with a conversion ratio to a direct or item-linked unit
 * - `existing`: `direct` followed by `convertible` (the top section)
 * - `other`: remaining canonical units with no conversion ratio to this ingredient
 */
export interface ItemUnitGroups {
  readonly direct: readonly string[];
  readonly convertible: readonly string[];
  readonly existing: readonly string[];
  readonly other: readonly string[];
}

function sourceUnitsFor(source: ItemUnitSource, item: string): readonly string[] {
  const fromRecipes = Arr.flatMap(source.recipes, (recipe) =>
    Arr.flatMap(recipe.ingredients, (line) => (line.item === item ? [line.unit] : [])),
  );
  const tripRows = source.trips === undefined ? [source.rows] : [...source.trips.values()];
  const fromTrips = Arr.flatMap(tripRows, (rows) =>
    Arr.flatMap(rows, (row) => (row.item === item ? [row.unit] : [])),
  );
  const fromPurchases = Arr.flatMap(source.purchases, (buy) =>
    buy.item === item ? [buy.unit, buy.pack?.unit ?? ""] : [],
  );
  const fromItemLinks = source.units.items.get(item)?.packages ?? [];
  return [...fromRecipes, ...fromTrips, ...fromPurchases, ...fromItemLinks];
}

/**
 * Item-measure bases whose equivalence class merges two or more global components.
 * This catches item-specific links between two anchor families (such as `1 ks = 120 g`)
 * even before the item has any recipe or purchase history.
 */
function linkedItemBases(units: UnitCatalog, item: string): ReadonlySet<string> {
  const itemUnits = item === "" ? undefined : units.items.get(item);
  if (itemUnits === undefined) return new Set();
  const globalsByBase = new Map<string, Set<string>>();
  for (const unit of unitNames(units)) {
    const itemBase = lookup(itemUnits.measures, unit).base;
    const globalBase = lookup(units.global, unit).base;
    const seen = globalsByBase.get(itemBase) ?? new Set<string>();
    seen.add(globalBase);
    globalsByBase.set(itemBase, seen);
  }
  const merged = new Set<string>();
  for (const [base, globals] of globalsByBase) {
    if (globals.size >= 2) merged.add(base);
  }
  return merged;
}

function resolveKnownUnits(
  options: readonly UnitOption[],
  raw: readonly string[],
): ReadonlySet<string> {
  const resolve = namedUnitOption(options);
  const resolved = new Set<string>();
  for (const text of raw) {
    const known = resolve(text);
    if (known !== null) resolved.add(known);
  }
  return resolved;
}

/**
 * Splits deduplicated household units into an ingredient's existing/convertible units first and
 * remaining units second. When the ingredient has no known units or item-specific conversion
 * links, `existing` is empty and `other` contains all canonical household units.
 */
export function itemUnitGroups(input: {
  readonly source: ItemUnitSource;
  readonly item: string | undefined;
  readonly extraUnits?: readonly string[] | undefined;
}): ItemUnitGroups {
  const { source, extraUnits = [] } = input;
  const item = input.item ?? "";
  const options = unitOptionsOf(source.units);
  const names = Arr.map(options, (option) => option.unit);
  const raw = item === "" ? extraUnits : [...sourceUnitsFor(source, item), ...extraUnits];
  const directSet = resolveKnownUnits(options, raw);
  const bases = new Set<string>(linkedItemBases(source.units, item));
  for (const unit of directSet) {
    bases.add(measure(source.units, item, unit).base);
  }
  if (bases.size === 0) return { direct: [], convertible: [], existing: [], other: names };
  const direct = Arr.filter(names, (unit) => directSet.has(unit));
  const convertible = Arr.filter(
    names,
    (unit) => !directSet.has(unit) && bases.has(measure(source.units, item, unit).base),
  );
  const existing = [...direct, ...convertible];
  const existingSet = new Set(existing);
  const other = Arr.filter(names, (unit) => !existingSet.has(unit));
  return { direct, convertible, existing, other };
}

export const pieceUnit = "ks";
const countUnits = [pieceUnit, packUnit];
const commonMeasures = ["g", "kg", "ml", "l"];

/** Shopping shortcuts never restrict the searchable household catalogue. */
export function shoppingUnitGroups(input: Parameters<typeof itemUnitGroups>[0]): ItemUnitGroups {
  const groups = itemUnitGroups(input);
  const related =
    groups.existing.length === 0
      ? commonMeasures
      : Arr.filter(groups.convertible, (unit) => commonMeasures.includes(unit));
  const existing = Arr.dedupe([...groups.direct, ...countUnits, ...related]);
  const other = Arr.filter(
    [...groups.convertible, ...groups.other],
    (unit) => !existing.includes(unit),
  );
  return { ...groups, existing, other };
}
