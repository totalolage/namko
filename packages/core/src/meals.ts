import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { Decisions, Ingredient, Row } from "./history";
import { parts } from "./history";
import type { Operation } from "./operations";
import { packageUnit } from "./unit-catalog";
import { type Quantities, rounded } from "./units";

interface Recipe {
  recipe: string;
  name: string;
  photo: string;
  base: string;
  ingredients: Ingredient[];
}
type Edit = Extract<Operation, { kind: "recipe" }>;
interface Shop {
  checks: Check[];
  q: Quantities;
  trip: number;
  rows: Row[];
  trips: Map<number, Row[]>;
}
interface Batch {
  batch: string;
  recipe: string;
  name: string;
  multiplier: number;
  missing: string[];
}
type Field = "name" | "ingredients" | "photo";
function take(
  field: Field,
  op: Edit,
  previous: Recipe,
  versions: Map<string, Recipe>,
  review: Decisions,
) {
  const base = versions.get(op.base);
  if (previous.base === op.base || previous[field] === base?.[field]) return true;
  const id = parts(["recipe", op.id, field]);
  const choice = review.choices.get(id);
  if (choice === undefined)
    review.conflicts.push({ id, description: previous.name, choices: ["Původní", "Nová verze"] });
  return choice === "Nová verze";
}
function dishes(
  ops: Operation[],
  review: Decisions,
  root: (id: string) => string,
  catalog: Map<string, string>,
) {
  function normalize(i: Ingredient) {
    const item = root(i.item);
    const name = catalog.get(item) ?? i.name;
    if (i.toTaste === true) return { item, name, amount: null, unit: "", toTaste: true };
    return { item, name, amount: i.amount, unit: i.unit };
  }
  const recipes = new Map<string, Recipe>();
  const versions = new Map<string, Recipe>();
  for (const op of ops) {
    if (op.kind !== "recipe") continue;
    const old = recipes.get(op.recipe) ?? {
      recipe: op.recipe,
      base: "",
      name: "",
      photo: "",
      ingredients: [],
    };
    const recipe = { ...old, base: op.id };
    if (op.name !== undefined && take("name", op, old, versions, review)) recipe.name = op.name;
    if (op.photo !== undefined && take("photo", op, old, versions, review)) recipe.photo = op.photo;
    const lines = changedLines(op, versions.get(op.base), normalize);
    if (lines !== undefined && take("ingredients", op, old, versions, review))
      recipe.ingredients = lines;
    recipes.set(op.recipe, recipe);
    versions.set(op.id, recipe);
  }
  return recipes;
}
function changedLines(
  op: Edit,
  base: Recipe | undefined,
  normalize: (line: Ingredient) => Ingredient,
) {
  if (op.ingredients === undefined) return;
  const lines = Arr.map(op.ingredients, normalize);
  // A catalog photo change leaves the recipe lines at their original version.
  if (base !== undefined && sameLines(lines, base.ingredients)) return;
  return lines;
}
const sameLines = Arr.makeEquivalence<Ingredient>(
  (a, b) =>
    a.item === b.item &&
    a.amount === b.amount &&
    a.unit === b.unit &&
    a.name === b.name &&
    a.toTaste === b.toTaste,
);

interface Requirement extends Ingredient {
  readonly equivalent?: { amount: number; unit: string };
}
const spoons = new Set(["lžíce", "lžička"]);
function combinedUnit(previous: string | undefined, unit: string, base: string) {
  if (previous === undefined || previous === unit) return unit;
  return spoons.has(previous) && spoons.has(unit) ? "lžíce" : base;
}
function combine(
  q: Quantities,
  totals: Map<string, Ingredient>,
  i: Ingredient,
  multiplier: number,
) {
  const key = parts([i.item, i.amount === null ? "" : q.base(i), i.amount === null]);
  const old = totals.get(key);
  if (i.amount === null) {
    if (old?.toTaste !== true) totals.set(key, { ...i, unit: "" });
    return;
  }
  const amount = i.amount * multiplier * q.scale(i) + (old?.amount ?? 0);
  totals.set(key, {
    ...i,
    unit: combinedUnit(old?.unit, i.unit, q.base(i)),
    amount,
  });
}
function displayUnit(i: Ingredient, base: string) {
  if (base === "g") {
    if (i.amount !== null && i.amount > 0 && i.amount < 1) return "mg";
    return (i.amount ?? 0) >= 1000 ? "kg" : "g";
  }
  if (base === "ml") return (i.amount ?? 0) >= 1000 ? "l" : "ml";
  return base;
}
// Totals are accumulated in base measures. Preserve a list row's unit for later checks.
function display(i: Ingredient, { rows, q }: Shop): Requirement {
  if (i.amount === null) return i;
  const existing = Option.getOrUndefined(Arr.findFirst(rows, (r) => q.key(r) === q.key(i)))?.unit;
  const base = q.base(i);
  const pack = packageUnit(q.units, i.item, base);
  const spoon = spoons.has(i.unit) ? i.unit : undefined;
  const preferred = pack ?? spoon;
  const unit = existing ?? preferred ?? displayUnit(i, base);
  const result = { ...i, unit, amount: rounded(i.amount / q.scale({ ...i, unit })) };
  if (preferred === undefined) return result;
  const other = unit === preferred ? displayUnit(i, base) : preferred;
  if (other === unit) return result;
  return {
    ...result,
    equivalent: { unit: other, amount: rounded(i.amount / q.scale({ ...i, unit: other })) },
  };
}
function matches(a: Ingredient, b: Ingredient) {
  return a.item === b.item && a.unit === b.unit;
}
type Check = Extract<Operation, { kind: "check" }>;
function checkInDisplayUnit(c: Check, { rows, q }: { rows: readonly Ingredient[]; q: Quantities }) {
  const unit = Option.getOrUndefined(Arr.findFirst(rows, (r) => q.key(r) === q.key(c)))?.unit;
  if (unit === undefined || unit === c.unit) return c;
  return {
    ...c,
    unit,
    share: c.share === null ? null : q.convert(c, c.share, unit),
    expected: c.expected === null ? null : q.convert(c, c.expected, unit),
  };
}
function need(i: Requirement, checks: Check[], rows: Row[]) {
  const old = Option.getOrUndefined(
    Arr.findLast(
      checks,
      (c) => matches(c, i) && (i.amount === 0 || (c.expected === null) === (i.amount === null)),
    ),
  );
  const current = Option.getOrUndefined(Arr.findFirst(rows, (r) => matches(r, i)))?.amount ?? null;
  const share = old?.share ?? null;
  const proposed =
    i.amount === null ? current : Math.max(0, rounded((current ?? 0) - (share ?? 0) + i.amount));
  return {
    ...i,
    current,
    share,
    proposed,
    reviewed: old !== undefined,
    changed: old !== undefined && old.expected !== i.amount,
  };
}
function kitchen(plan: Batch[], recipes: Map<string, Recipe>, shop: Shop) {
  const totals = new Map<string, Ingredient>();
  for (const batch of plan) {
    for (const i of recipes.get(batch.recipe)?.ingredients ?? [])
      combine(shop.q, totals, i, batch.multiplier);
  }
  const all = Arr.map([...totals.values()], (i) => display(i, shop));
  const rows = [...all, ...shop.rows];
  const checks = Arr.map(shop.checks, (c) => checkInDisplayUnit(c, { rows, q: shop.q }));
  for (const check of checks)
    if (!Arr.some(all, (i) => matches(i, check))) all.push({ ...check, amount: 0 });
  return Arr.map(all, (i) => need(i, checks, shop.rows));
}
function missing(
  batch: string,
  ingredients: Ingredient[],
  trip: number,
  ops: Operation[],
  shop: Shop,
) {
  const rows = shop.trips.get(trip) ?? [];
  const required = new Set(Arr.map(ingredients, (i) => i.item));
  for (const op of ops) if (op.kind === "dismiss" && op.batch === batch) required.delete(op.item);
  const absent = Arr.filter(
    rows,
    (r) =>
      !r.done &&
      required.has(r.item) &&
      Arr.some(shop.rows, (current) => shop.q.key(r) === shop.q.key(current) && !current.done),
  );
  return [...new Set(Arr.map(absent, (i) => i.item))];
}
function meals(
  ops: Operation[],
  shop: Shop,
  review: Decisions,
  root: (id: string) => string,
  catalog: Map<string, string>,
) {
  const recipes = dishes(ops, review, root, catalog);
  const plan: Batch[] = [];
  const cooking: Batch[] = [];
  const selections = new Map(
    Arr.flatMap(ops, (o) => (o.kind === "plan" ? [[o.batch, o] as const] : [])),
  );
  for (const { batch, recipe, multiplier, trip } of selections.values()) {
    const dish = recipes.get(recipe);
    if (
      dish === undefined ||
      multiplier === 0 ||
      Arr.some(ops, (o) => o.kind === "cook" && o.batch === batch)
    )
      continue;
    const entry = {
      batch,
      recipe,
      name: dish.name,
      multiplier,
      missing: missing(batch, dish.ingredients, trip, ops, shop),
    };
    if (trip === shop.trip) plan.push(entry);
    else if (trip < shop.trip) cooking.push(entry);
  }
  return {
    recipes: [...recipes.values()],
    plan,
    cooking,
    kitchen: kitchen(plan, recipes, shop),
  };
}
export const planning = { meals };
