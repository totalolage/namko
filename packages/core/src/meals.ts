import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { Decisions, Ingredient, Row } from "./history";
import { parts } from "./history";
import type { Operation } from "./operations";
import { baseUnit, factor, rounded } from "./units";

interface Recipe {
  recipe: string;
  name: string;
  photo: string;
  base: string;
  ingredients: Ingredient[];
}
type Edit = Extract<Operation, { kind: "recipe" }>;
interface Shop {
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
    return { item, name: catalog.get(item) ?? i.name, amount: i.amount, unit: i.unit };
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
  (a, b) => a.item === b.item && a.amount === b.amount && a.unit === b.unit && a.name === b.name,
);

function combine(totals: Map<string, Ingredient>, i: Ingredient, multiplier: number) {
  const unit = i.amount === null ? "" : baseUnit(i.unit);
  const key = parts([i.item, unit, i.amount === null]);
  const old = totals.get(key);
  const value =
    i.amount === null ? null : i.amount * multiplier * factor(i.unit) + (old?.amount ?? 0);
  totals.set(key, { ...i, unit, amount: value });
}
function display(i: Ingredient, rows: Row[]) {
  if (i.amount === null) return i;
  const unit = Option.getOrUndefined(
    Arr.findFirst(rows, (r) => r.item === i.item && baseUnit(r.unit) === i.unit),
  )?.unit;
  const large = i.unit === "ml" ? "l" : "kg";
  const scale = unit ?? (i.amount >= 1000 && (i.unit === "ml" || i.unit === "g") ? large : i.unit);
  return { ...i, unit: scale, amount: rounded(i.amount / factor(scale)) };
}
function matches(a: Ingredient, b: Ingredient) {
  return a.item === b.item && a.unit === b.unit;
}
type Check = Extract<Operation, { kind: "check" }>;
function need(i: Ingredient, checks: Check[], rows: Row[]) {
  const old = Option.getOrUndefined(Arr.findLast(checks, (c) => matches(c, i)));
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
function kitchen(plan: Batch[], recipes: Map<string, Recipe>, ops: Operation[], shop: Shop) {
  const totals = new Map<string, Ingredient>();
  for (const batch of plan) {
    for (const i of recipes.get(batch.recipe)?.ingredients ?? [])
      combine(totals, i, batch.multiplier);
  }
  const checks = Arr.filter(ops, (o): o is Check => o.kind === "check" && o.trip === shop.trip);
  const all = Arr.map([...totals.values()], (i) => display(i, shop.rows));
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
      Arr.some(shop.rows, (current) => matches(r, current) && !current.done),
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
    kitchen: kitchen(plan, recipes, ops, shop),
  };
}
export const planning = { meals };
