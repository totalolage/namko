import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import { searchKey } from "./ingredient-lookup";
import { quantityForms } from "./quantity-forms";
import type { UnitCatalog } from "./unit-catalog";
import { formsOf, hasForm } from "./unit-forms";
import { lookup, same } from "./unit-graph";
import { seedOf, seeds } from "./unit-seeds";

const asciiWord = /^[a-z0-9]+$/u;
const trailingPunct = /[.\s]+$/u;

/** Normalizes a unit spelling for lookup: trims, folds case/diacritics and drops trailing dots. */
export const unitKey = (text: string) =>
  asciiWord.test(text) ? text : Str.replace(trailingPunct, "")(searchKey(text));

const seedEntries = Arr.flatMap(seeds, (s) =>
  Arr.map(
    [s.unit, ...(formsOf(s.name) ?? [s.name]), ...s.detail],
    (alias) => [alias, s.unit] as const,
  ),
);

const seedByExact: ReadonlyMap<string, string> = new Map(seedEntries);
const seedByKey: ReadonlyMap<string, string> = new Map(
  Arr.map(seedEntries, ([alias, unit]) => [unitKey(alias), unit] as const),
);

const seedAliasOf = (word: string): string | undefined =>
  seedByExact.get(word) ?? seedByKey.get(unitKey(word));

/** A spelling or abbreviation can identify a unit without adding another catalog entry. */
export const aliases = (unit: string) => {
  const seed = seedOf.get(unit);
  const name = seed?.name ?? unit;
  return [name, ...(quantityForms(name) ?? []), ...(seed?.detail ?? [])];
};

/** Preserve explicit household entries even when they also spell another unit's plural. */
export const namedUnit = (names: readonly string[]) => (text: string) => {
  const typed = Str.trim(text);
  const key = unitKey(text);
  if (key === "") return null;
  const tests: ReadonlyArray<(unit: string) => boolean> = [
    (unit) => unit === typed,
    (unit) => aliases(unit).includes(typed),
    (unit) => unitKey(unit) === key,
    (unit) => Arr.some(aliases(unit), (alias) => unitKey(alias) === key),
  ];
  for (const test of tests) {
    const found = Arr.findFirst(names, test);
    if (Option.isSome(found)) return found.value;
  }
  return null;
};

/** A deduplicated picker option and the catalog spellings folded into it. */
export interface UnitOption {
  readonly unit: string;
  readonly variants: readonly string[];
}

/** Either plain unit names or deduplicated options carrying their folded variants. */
export type UnitSource = readonly string[] | readonly UnitOption[];

interface Group {
  readonly base: string;
  readonly scale: number;
  readonly members: string[];
}

const hasFoldedForm = (other: string, unit: string) => {
  if (other === unit) return false;
  if (hasForm(other, unit)) return true;
  const key = unitKey(unit);
  return (
    key !== "" && Arr.some(formsOf(Str.toLowerCase(other)) ?? [], (form) => unitKey(form) === key)
  );
};

const isUnlinked = (catalog: UnitCatalog, unit: string) =>
  (catalog.components.get(lookup(catalog.global, unit).base)?.length ?? 1) === 1;

const isUnlinkedCustom = (catalog: UnitCatalog, members: readonly string[]) =>
  Arr.every(members, (unit) => !seedOf.has(unit) && isUnlinked(catalog, unit));

const preferenceRank = (catalog: UnitCatalog, members: readonly string[], unit: string) => {
  const base = lookup(catalog.global, unit).base;
  return [
    seedOf.has(unit) ? 0 : 1,
    isUnlinked(catalog, unit) ? 1 : 0,
    catalog.display.get(unit) === unit ? 0 : 1,
    Arr.some(members, (other) => hasFoldedForm(other, unit)) ? 1 : 0,
    Str.endsWith(".")(unit) ? 1 : 0,
    unit === Str.toLowerCase(unit) ? 0 : 1,
    unit === searchKey(unit) ? 1 : 0,
    unit === base ? 0 : 1,
  ] as const;
};

const bestOf = (catalog: UnitCatalog, members: readonly string[]) => {
  const order = Order.make<string>((a, b) => {
    const ra = preferenceRank(catalog, members, a);
    const rb = preferenceRank(catalog, members, b);
    for (let i = 0; i < ra.length; i++) {
      const diff = Order.Number(ra[i] ?? 0, rb[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return Order.String(a, b);
  });
  return Arr.sort(members, order)[0] ?? "";
};

const effectiveMeasure = (catalog: UnitCatalog, unit: string) => {
  if (!seedOf.has(unit) && isUnlinked(catalog, unit)) {
    const seed = seedAliasOf(unit);
    if (seed !== undefined && catalog.global.has(seed)) return lookup(catalog.global, seed);
  }
  return lookup(catalog.global, unit);
};

const groupByMeasure = (catalog: UnitCatalog): Group[] => {
  const groups: Group[] = [];
  for (const unit of catalog.names) {
    const { base, scale } = effectiveMeasure(catalog, unit);
    const existing = Arr.findFirst(groups, (g) => g.base === base && same(g.scale, scale));
    if (Option.isSome(existing)) existing.value.members.push(unit);
    else groups.push({ base, scale, members: [unit] });
  }
  return groups;
};

const mergeByKey = (catalog: UnitCatalog, groups: readonly Group[]) => {
  const merged: Array<{ rep: string; members: string[] }> = [];
  const byKey = new Map<string, { rep: string; members: string[] }>();
  for (const group of groups) {
    const rep = bestOf(catalog, group.members);
    const key = unitKey(rep);
    const existing = key === "" ? undefined : byKey.get(key);
    const canFold =
      existing !== undefined &&
      (isUnlinkedCustom(catalog, group.members) || isUnlinkedCustom(catalog, existing.members));
    if (canFold) {
      existing.members.push(...group.members);
      existing.rep = bestOf(catalog, existing.members);
    } else {
      const entry = { rep, members: [...group.members] };
      merged.push(entry);
      if (key !== "" && existing === undefined) byKey.set(key, entry);
    }
  }
  return merged;
};

const mergeUnlinkedForms = (
  catalog: UnitCatalog,
  entries: ReadonlyArray<{ rep: string; members: string[] }>,
) => {
  const kept: Array<{ rep: string; members: string[] }> = [];
  const singularOwner = (unit: string) =>
    Arr.findFirst(
      entries,
      (entry) =>
        entry.rep !== unit && Arr.some(entry.members, (other) => hasFoldedForm(other, unit)),
    );
  for (const entry of entries) {
    const owner = isUnlinkedCustom(catalog, entry.members)
      ? singularOwner(entry.rep)
      : Option.none();
    if (Option.isSome(owner)) {
      owner.value.members.push(...entry.members);
      owner.value.rep = bestOf(catalog, owner.value.members);
    } else {
      kept.push(entry);
    }
  }
  return kept;
};

/**
 * Deduplicates household units for selection: folds seeded aliases (e.g. ks.),
 * 1 : 1 linked equivalents, case/punctuation duplicates, and plurals whose
 * singular is already present.
 */
export const unitOptionsOf = (catalog: UnitCatalog): readonly UnitOption[] => {
  const entries = mergeUnlinkedForms(catalog, mergeByKey(catalog, groupByMeasure(catalog)));
  const index = new Map(Arr.map(catalog.names, (unit, at) => [unit, at] as const));
  const byCatalogOrder = Order.mapInput(
    Order.Number,
    (entry: { readonly rep: string }) => index.get(entry.rep) ?? Number.MAX_SAFE_INTEGER,
  );
  return Arr.map(Arr.sort(entries, byCatalogOrder), (entry) => ({
    unit: entry.rep,
    variants: Arr.filter(Arr.dedupe(entry.members), (m) => m !== entry.rep),
  }));
};

/** Every spelling, alias and folded variant that identifies this canonical option. */
export const optionTerms = (option: UnitOption): readonly string[] =>
  Arr.dedupe([
    option.unit,
    ...aliases(option.unit),
    ...option.variants,
    ...Arr.flatMap(option.variants, aliases),
  ]);

/** Whether a search query matches any of the unit's terms (ignoring case, diacritics, trailing dots). */
export const matchesUnitTerms = (query: string) => (terms: readonly string[]) => {
  const key = unitKey(query);
  return key === "" || Arr.some(terms, (term) => Str.includes(key)(unitKey(term)));
};

/** Finds the canonical option a typed spelling refers to, including folded variants. */
export const namedUnitOption = (options: readonly UnitOption[]) => (text: string) => {
  const typed = Str.trim(text);
  const key = unitKey(text);
  if (key === "") return null;
  const tests: ReadonlyArray<(option: UnitOption) => boolean> = [
    (option) => option.unit === typed,
    (option) => option.variants.includes(typed),
    (option) => optionTerms(option).includes(typed),
    (option) => unitKey(option.unit) === key,
    (option) => Arr.some(optionTerms(option), (term) => unitKey(term) === key),
  ];
  for (const test of tests) {
    const found = Arr.findFirst(options, test);
    if (Option.isSome(found)) return found.value.unit;
  }
  return null;
};

const isOptionList = (source: UnitSource): source is readonly UnitOption[] =>
  source.length > 0 && !Predicate.isString(source[0]);

/** Normalizes plain names or deduplicated options into UnitOption entries. */
export const toUnitOptions = (source: UnitSource): readonly UnitOption[] =>
  isOptionList(source) ? source : Arr.map(source, (unit): UnitOption => ({ unit, variants: [] }));

/** Resolves typed text against either plain unit names or deduplicated options with variants. */
export const namedUnitIn = (source: UnitSource) =>
  isOptionList(source) ? namedUnitOption(source) : namedUnit(source);
