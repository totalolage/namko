import * as Arr from "effect/Array";
import * as Fn from "effect/Function";
import * as Option from "effect/Option";
import type { Decisions, Ingredient, Row } from "./history";
import { parts } from "./history";
import type { Operation } from "./operations";
import { measure, packageUnit, type UnitCatalog } from "./unit-catalog";
import { rounded } from "./units";

export interface Recipe {
  recipe: string;
  name: string;
  photo: string;
  base: string;
  ingredients: Ingredient[];
}

export interface RecipePick {
  readonly recipe: string;
  readonly multiplier: number;
}

export interface KitchenNeed extends Ingredient {
  readonly equivalent?: { readonly amount: number; readonly unit: string };
  readonly current: number | null;
}

type Edit = Extract<Operation, { kind: "recipe" }>;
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

function dishes(
  ops: Operation[],
  review: Decisions,
  root: (id: string) => string,
  catalog: Map<string, string>,
): Recipe[] {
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
  return [...recipes.values()];
}

const spoons = new Set(["lžíce", "lžička"]);
function combinedUnit(previous: string | undefined, unit: string, base: string) {
  if (previous === undefined || previous === unit) return unit;
  return spoons.has(previous) && spoons.has(unit) ? "lžíce" : base;
}

function combine(
  units: UnitCatalog,
  totals: Map<string, Ingredient>,
  i: Ingredient,
  multiplier: number,
) {
  const m = measure(units, i.item, i.unit);
  const key = parts([i.item, i.amount === null ? "" : m.base, i.amount === null]);
  const old = totals.get(key);
  if (i.amount === null) {
    if (old?.toTaste !== true) totals.set(key, { ...i, unit: "" });
    return;
  }
  const amount = i.amount * multiplier * m.scale + (old?.amount ?? 0);
  totals.set(key, {
    ...i,
    unit: combinedUnit(old?.unit, i.unit, m.base),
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

function display(i: Ingredient, rows: readonly Row[], units: UnitCatalog): KitchenNeed {
  const base = measure(units, i.item, i.unit).base;
  const existingRow = Option.getOrUndefined(
    Arr.findFirst(
      rows,
      (r) => !r.done && r.item === i.item && measure(units, r.item, r.unit).base === base,
    ),
  );
  if (i.amount === null) return { ...i, current: existingRow?.due ?? null };
  const pack = packageUnit(units, i.item, base);
  const spoon = spoons.has(i.unit) ? i.unit : undefined;
  const preferred = pack ?? spoon;
  const unit = existingRow?.unit ?? preferred ?? displayUnit(i, base);
  const scale = measure(units, i.item, unit).scale;
  const amount = rounded(i.amount / scale);
  const current = existingRow?.due ?? null;
  if (preferred === undefined) return { ...i, unit, amount, current };
  const other = unit === preferred ? displayUnit(i, base) : preferred;
  if (other === unit) return { ...i, unit, amount, current };
  return {
    ...i,
    unit,
    amount,
    current,
    equivalent: {
      unit: other,
      amount: rounded(i.amount / measure(units, i.item, other).scale),
    },
  };
}

interface KitchenContext {
  readonly recipes: readonly Recipe[];
  readonly rows: readonly Row[];
  readonly units: UnitCatalog;
}

/** Computes grouped kitchen-check requirements for an ephemeral set of recipe picks. */
export const kitchenNeeds: {
  (context: KitchenContext): (picks: readonly RecipePick[]) => KitchenNeed[];
  (picks: readonly RecipePick[], context: KitchenContext): KitchenNeed[];
} = Fn.dual(2, (picks: readonly RecipePick[], context: KitchenContext): KitchenNeed[] => {
  const byId = new Map(Arr.map(context.recipes, (r) => [r.recipe, r] as const));
  const totals = new Map<string, Ingredient>();
  for (const pick of picks) {
    if (pick.multiplier <= 0) continue;
    for (const ingredient of byId.get(pick.recipe)?.ingredients ?? []) {
      combine(context.units, totals, ingredient, pick.multiplier);
    }
  }
  return Arr.map([...totals.values()], (i) => display(i, context.rows, context.units));
});

export const planning = { recipes: dishes };
