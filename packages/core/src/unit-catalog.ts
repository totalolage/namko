import * as Arr from "effect/Array";
import * as Fn from "effect/Function";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { packUnit } from "./operations";
import { formIndex, quantityForms } from "./quantity-forms";
import { hasForm, lemmas } from "./unit-forms";
import {
  type Edge,
  join,
  lookup,
  type Measure,
  type Measures,
  members,
  ratio,
  same,
} from "./unit-graph";
import { anchors, seedAlias, seedOf, seeds } from "./unit-seeds";

/** fromAmount of `from` equals toAmount of `to`, for one item when forItem is set. */
export interface UnitLink {
  readonly from: string;
  readonly to: string;
  readonly fromAmount: number;
  readonly toAmount: number;
  readonly forItem?: string;
}

export interface UnitPair {
  readonly from: string;
  readonly to: string;
}

interface ItemUnits {
  readonly measures: Measures;
  /** Package units from this item's links, oldest first. */
  readonly packages: readonly string[];
}

interface Graphs {
  readonly global: Measures;
  readonly items: ReadonlyMap<string, ItemUnits>;
}

export interface UnitCatalog extends Graphs {
  readonly names: readonly string[];
  /** Unit to the word whose forms label it, for linked plural forms. */
  readonly display: ReadonlyMap<string, string>;
  readonly components: ReadonlyMap<string, readonly string[]>;
}

const keys = (word: string) => {
  const seed = seedAlias.get(word);
  return seed === undefined ? lemmas(word) : [seed];
};

/** Forms or aliases of one word, which may only be linked 1 : 1. */
const related = (a: string, b: string) => {
  const other = keys(b);
  return a !== b && Arr.some(keys(a), (key) => Arr.contains(other, key));
};

const preferred = ["g", "ml", "ks"];

const rank = (unit: string, units: readonly string[]) => {
  const index = preferred.indexOf(unit);
  if (index >= 0) return index;
  return Arr.some(units, (other) => other !== unit && hasForm(other, unit)) ? 4 : 3;
};

/** Stable base: g, ml, ks, then a singular word, then code-point order. */
const pick = (units: readonly string[]) =>
  Arr.sort(
    units,
    Order.combine(
      Order.mapInput(Order.Number, (unit: string) => rank(unit, units)),
      Order.String,
    ),
  )[0] ?? "";

const register = (measures: Measures, units: readonly string[]): Measures => {
  const missing = Arr.filter(Arr.dedupe(units), (unit) => unit !== "" && !measures.has(unit));
  if (missing.length === 0) return measures;
  return new Map([
    ...measures,
    ...Arr.map(missing, (unit) => [unit, { base: unit, scale: 1 }] as const),
  ]);
};

const connect = (measures: Measures, edge: Edge) => {
  const registered = register(measures, [edge.from, edge.to]);
  return ratio(registered, edge.from, edge.to) === undefined
    ? join(registered, edge, pick)
    : registered;
};

const scopeOf = (graphs: Graphs, from: string, to: string): "item" | "global" => {
  const a = lookup(graphs.global, from).base;
  const b = lookup(graphs.global, to).base;
  if (a === b) return "global";
  const anchored = Number(anchors.has(a)) + Number(anchors.has(b));
  return anchored === 0 || (anchored === 1 && related(from, to)) ? "global" : "item";
};

const positive = (n: number) => n > 0 && Number.isFinite(n);

const malformed = (link: UnitLink) =>
  link.from === "" ||
  link.to === "" ||
  link.from === link.to ||
  link.forItem === "" ||
  !positive(link.fromAmount) ||
  !positive(link.toAmount) ||
  !positive(link.toAmount / link.fromAmount);

const disagrees = (measures: Measures, edge: Edge) => {
  const known = ratio(measures, edge.from, edge.to);
  return known !== undefined && !same(known, edge.perFrom);
};

const edgeOf = (link: UnitLink): Edge => ({
  from: link.from,
  to: link.to,
  perFrom: link.toAmount / link.fromAmount,
});

const itemMeasures = (graphs: Graphs, item: string | undefined) =>
  (item === undefined ? undefined : graphs.items.get(item)?.measures) ?? graphs.global;

const check = (graphs: Graphs, link: UnitLink) => {
  if (malformed(link)) return "invalid";
  if ((scopeOf(graphs, link.from, link.to) === "item") !== (link.forItem !== undefined)) {
    return "invalid";
  }
  const edge = edgeOf(link);
  if (related(link.from, link.to) && !same(edge.perFrom, 1)) return "conflict";
  const known = ratio(itemMeasures(graphs, link.forItem), link.from, link.to);
  if (known !== undefined) return same(known, edge.perFrom) ? "duplicate" : "conflict";
  const items = link.forItem === undefined ? [...graphs.items.values()] : [];
  return Arr.some(items, (item) => disagrees(item.measures, edge)) ? "conflict" : undefined;
};

const applyGlobal = (graphs: Graphs, global: Measures, edge: Edge): Graphs => ({
  global: join(global, edge, pick),
  items: new Map(
    Arr.map([...graphs.items], ([id, units]) => [
      id,
      { packages: units.packages, measures: connect(units.measures, edge) },
    ]),
  ),
});

const apply = (graphs: Graphs, link: UnitLink): Graphs => {
  const global = register(graphs.global, [link.from, link.to]);
  const edge = edgeOf(link);
  if (link.forItem === undefined) return applyGlobal(graphs, global, edge);
  const current = graphs.items.get(link.forItem);
  const contents = (unit: string) => anchors.has(lookup(global, unit).base);
  const packages = Arr.take(
    Arr.filter([link.from, link.to], (unit) => !contents(unit)),
    1,
  );
  return {
    global,
    items: new Map(graphs.items).set(link.forItem, {
      measures: connect(current?.measures ?? global, edge),
      packages: [...(current?.packages ?? []), ...packages],
    }),
  };
};

const displayOf = (
  global: Measures,
  components: ReadonlyMap<string, readonly string[]>,
  unit: string,
) => {
  const base = lookup(global, unit).base;
  const alias = seedAlias.get(unit);
  if (alias !== undefined && lookup(global, alias).base === base) return alias;
  const lemma = Arr.findFirst(
    components.get(base) ?? [],
    (other) => other !== unit && hasForm(other, unit),
  );
  return Option.getOrElse(lemma, () => unit);
};

const nameOf = (unit: string) => seedOf.get(unit)?.name ?? unit;
const collator = new Intl.Collator("cs");
const byName = Order.combine(
  Order.make((a: string, b: string) => Order.Number(collator.compare(nameOf(a), nameOf(b)), 0)),
  Order.String,
);

const finish = (graphs: Graphs): UnitCatalog => {
  const units = [...graphs.global.keys()];
  const bases = Arr.dedupe(Arr.map(units, (unit) => lookup(graphs.global, unit).base));
  const components = new Map(
    Arr.map(bases, (base) => [base, members(graphs.global, base)] as const),
  );
  const names = Arr.sort(units, byName);
  const display = new Map(
    Arr.map(names, (unit) => [unit, displayOf(graphs.global, components, unit)] as const),
  );
  return { ...graphs, names, components, display };
};

const seeded: Measures = new Map(
  Arr.map(seeds, (s) => [s.unit, { base: s.base, scale: s.scale }] as const),
);

const start = (names: readonly string[]): Graphs => ({
  global: register(seeded, [packUnit, ...names]),
  items: new Map(),
});

const extend = (graphs: Graphs, link: UnitLink) =>
  check(graphs, link) === undefined ? apply(graphs, link) : graphs;

/** Each snapshot sees the links before the next change, even if it is read later. */
export const unitReplay = (links: readonly UnitLink[]) => {
  let graphs = start([]);
  const events = links.values();
  return () => {
    const next = events.next();
    if (next.done === true) return;
    const before = graphs;
    graphs = extend(graphs, next.value);
    return () => finish(before);
  };
};

/** Applies links in order and skips any that linkError would reject. */
export const buildUnits: {
  (links: readonly UnitLink[]): (names: readonly string[]) => UnitCatalog;
  (names: readonly string[], links: readonly UnitLink[]): UnitCatalog;
} = Fn.dual(2, (names: readonly string[], links: readonly UnitLink[]) =>
  finish(Arr.reduce(links, start(names), extend)),
);

export const unitNames = (catalog: UnitCatalog): readonly string[] => catalog.names;

/** The unit as written next to an amount, or its name when amount is null. */
export const unitLabel: {
  (unit: string, amount: number | null): (catalog: UnitCatalog) => string;
  (catalog: UnitCatalog, unit: string, amount: number | null): string;
} = Fn.dual(3, (catalog: UnitCatalog, unit: string, amount: number | null) => {
  if (amount === null) return nameOf(unit);
  const word = catalog.display.get(unit) ?? unit;
  const seed = seedOf.get(word);
  if (seed?.symbol === true) return seed.unit;
  const name = seed?.name ?? word;
  const forms = quantityForms(name);
  if (forms === undefined) return name;
  // Keep the distinction between unconfirmed spellings in the link directory.
  if (forms[0] !== name && catalog.global.has(forms[0]) && hasForm(forms[0], name)) return name;
  return forms[formIndex(amount)];
});

const smaller = (catalog: UnitCatalog, own: Measure) => {
  const scaled = Arr.map(
    catalog.components.get(own.base) ?? [],
    (unit) => [unit, lookup(catalog.global, unit).scale] as const,
  );
  const below = Arr.filter(scaled, ([, scale]) => scale < own.scale && !same(scale, own.scale));
  const largest = Order.flip(
    Order.mapInput(Order.Number, (entry: readonly [string, number]) => entry[1]),
  );
  return Arr.sort(below, largest)[0]?.[0];
};

const amountFormat = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 6 });

const conversion = (catalog: UnitCatalog, unit: string) => {
  const own = lookup(catalog.global, unit);
  const above = unit !== own.base && (own.scale > 1 || same(own.scale, 1));
  const target = above ? own.base : smaller(catalog, own);
  if (target === undefined) return [];
  const amount = own.scale / lookup(catalog.global, target).scale;
  if (same(amount, 1)) return [unitLabel(catalog, target, null)];
  return [`${amountFormat.format(amount)} ${unitLabel(catalog, target, amount)}`];
};

/** Abbreviation, plural forms and the nearest standard conversion. */
export const unitDetail: {
  (unit: string): (catalog: UnitCatalog) => string;
  (catalog: UnitCatalog, unit: string): string;
} = Fn.dual(2, (catalog: UnitCatalog, unit: string) => {
  const labels = quantityForms(unit);
  const forms =
    labels?.[0] === unit ? Arr.filter([labels[1], labels[2]], (form) => form !== unit) : [];
  const own = seedOf.get(unit)?.detail ?? forms;
  return Arr.join(Arr.dedupe([...own, ...conversion(catalog, unit)]), " · ");
});

const orient = (a: string, b: string): UnitPair =>
  hasForm(b, a) || seedOf.has(b) ? { from: b, to: a } : { from: a, to: b };

const suggest = (catalog: UnitCatalog) =>
  Arr.filter(
    Arr.flatMap(catalog.names, (a, index) =>
      Arr.map(
        Arr.filter(Arr.drop(catalog.names, index + 1), (b) => related(a, b)),
        (b) => orient(a, b),
      ),
    ),
    (pair) => check(catalog, { ...pair, fromAmount: 1, toAmount: 1 }) === undefined,
  );

const suggestions = new WeakMap<UnitCatalog, readonly UnitPair[]>();

/** Plural forms or aliases that are not linked yet, singular first. */
export const unitSuggestions = (catalog: UnitCatalog): readonly UnitPair[] => {
  const cached = suggestions.get(catalog);
  if (cached !== undefined) return cached;
  const computed = suggest(catalog);
  suggestions.set(catalog, computed);
  return computed;
};

export const unitScope: {
  (from: string, to: string): (catalog: UnitCatalog) => "item" | "global";
  (catalog: UnitCatalog, from: string, to: string): "item" | "global";
} = Fn.dual(3, (catalog: UnitCatalog, from: string, to: string) => scopeOf(catalog, from, to));

export const linkError: {
  (link: UnitLink): (catalog: UnitCatalog) => "invalid" | "conflict" | "duplicate" | undefined;
  (catalog: UnitCatalog, link: UnitLink): "invalid" | "conflict" | "duplicate" | undefined;
} = Fn.dual(2, (catalog: UnitCatalog, link: UnitLink) => check(catalog, link));

export const measure: {
  (item: string, unit: string): (catalog: UnitCatalog) => Measure;
  (catalog: UnitCatalog, item: string, unit: string): Measure;
} = Fn.dual(3, (catalog: UnitCatalog, item: string, unit: string) =>
  lookup(itemMeasures(catalog, item), unit),
);

/** The item's first linked package unit whose contents share this base. */
export const packageUnit: {
  (item: string, base: string): (catalog: UnitCatalog) => string | undefined;
  (catalog: UnitCatalog, item: string, base: string): string | undefined;
} = Fn.dual(3, (catalog: UnitCatalog, item: string, base: string) => {
  const units = catalog.items.get(item);
  if (units === undefined) return;
  const shown = Arr.map(units.packages, (unit) => lookup(catalog.global, unit).base);
  return Option.getOrUndefined(
    Arr.findFirst(shown, (unit) => lookup(units.measures, unit).base === base),
  );
});
