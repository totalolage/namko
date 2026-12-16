import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import {
  ingredientLookup,
  ingredientNamed,
  sameName,
} from "../../../../../packages/core/src/ingredient-lookup";
import { locale, t } from "../../locale";
import type { Batch, Ingredient, Intent, Recipe } from "../core";
import { formatNumber, matchesQuery, parseAmount, searchKey } from "../format";
import type { Checked } from "../shopping/purchase";
import { amountError } from "./kitchen";
import type { Photo } from "./photo";

/** A dish in the collection with the batches selected for the next shop (P1). */
export interface Dish {
  readonly recipe: Recipe;
  readonly batches: readonly Batch[];
}

const byName = Order.mapInput(Order.String, (dish: Dish) => searchKey(dish.recipe.name));

export function dishes(input: {
  readonly recipes: readonly Recipe[];
  readonly plan: readonly Batch[];
  readonly query: string;
}): Dish[] {
  const { recipes, plan, query } = input;
  const matching = Arr.filter(recipes, (recipe) => matchesQuery(query)(recipe.name));
  return Arr.sort(
    Arr.map(matching, (recipe) => ({
      recipe,
      batches: Arr.filter(plan, (batch) => batch.recipe === recipe.recipe),
    })),
    byName,
  );
}

/** Selecting a dish adds its usual batch at 1× without a date. */
export const selectIntent =
  (id: () => string) =>
  (recipe: Pick<Recipe, "recipe">): Intent => ({
    kind: "plan",
    recipe: recipe.recipe,
    batch: id(),
    multiplier: 1,
  });

/** Rescales a batch. Multiplier 0 removes the selection. */
export const scaleIntent =
  (multiplier: number) =>
  (batch: Pick<Batch, "recipe" | "batch">): Intent => ({
    kind: "plan",
    recipe: batch.recipe,
    batch: batch.batch,
    multiplier,
  });

export const multipliers = [0.5, 1, 2, 3] as const;

export function formatMultiplier(multiplier: number) {
  return multiplier === 0.5 ? "½×" : `${formatNumber(multiplier)}×`;
}

/** Ingredients for a batch size. Unmeasured ingredients appear once, unscaled. */
export const scaled =
  (multiplier: number) =>
  (ingredients: readonly Ingredient[]): Ingredient[] =>
    Arr.map(ingredients, (i) => ({
      ...i,
      amount: i.amount === null ? null : Number((i.amount * multiplier).toFixed(9)),
    }));

/** An ingredient row in the recipe editor (P3, P8). `photo` is a newly chosen item photo. */
export interface IngredientDraft {
  readonly item: string | undefined;
  readonly name: string;
  readonly amount: string;
  readonly unit: string;
  readonly photo: Photo | undefined;
}

export interface RecipeDraft {
  readonly name: string;
  readonly ingredients: readonly IngredientDraft[];
}

export const emptyIngredient: IngredientDraft = {
  item: undefined,
  name: "",
  amount: "",
  unit: "",
  photo: undefined,
};

/** Names a row. A chosen photo belongs to the item it was taken for, so a new name drops it. */
export const renamed =
  (next: { readonly name: string; readonly item: string | undefined }) =>
  (draft: IngredientDraft): IngredientDraft => ({
    ...draft,
    ...next,
    photo:
      sameName({ before: draft.name, after: next.name }) &&
      (next.item === undefined || draft.item === undefined || next.item === draft.item)
        ? draft.photo
        : undefined,
  });

/** Indexes of rows whose newly chosen photo must be queued before the recipe saves. */
export const queuedPhotos = (draft: RecipeDraft) =>
  Arr.flatMap(draft.ingredients, (line, index) =>
    line.photo !== undefined && Str.trim(line.name) !== "" ? [index] : [],
  );

export function recipeDraft(recipe: Recipe | undefined): RecipeDraft {
  if (recipe === undefined) return { name: "", ingredients: [emptyIngredient] };
  return {
    name: recipe.name,
    ingredients: Arr.map(recipe.ingredients, (i) => ({
      item: i.item,
      name: i.name,
      amount: i.amount === null ? "" : formatNumber(i.amount),
      unit: i.unit,
      photo: undefined,
    })),
  };
}

export const ingredientOptions = (query: string) => (catalog: ReadonlyMap<string, string>) => {
  const { matches, create } = ingredientLookup({ text: query, locale: locale() })(catalog);
  return { choices: Arr.take(matches, 5), create: create ?? undefined };
};

type RecipeIntent = Extract<Intent, { kind: "recipe" }>;
type IngredientLine = NonNullable<RecipeIntent["ingredients"]>[number];

function ingredient(
  draft: IngredientDraft,
  catalog: Map<string, string>,
  id: () => string,
  photo: string | undefined,
): Checked<IngredientLine> {
  const name = Str.trim(draft.name);
  const amount = parseAmount(draft.amount);
  if (Option.isNone(amount)) return { ok: false, error: amountError(name) };
  const item = draft.item ?? ingredientNamed(name)(catalog) ?? id();
  const unit = amount.value === null ? "" : Str.trim(draft.unit);
  const label = catalog.get(item) ?? name;
  catalog.set(item, label);
  const line = { item, name: label, amount: amount.value, unit };
  return { ok: true, value: photo === undefined ? line : { ...line, itemPhoto: photo } };
}

/** A new item photo changes its line, so photo-only edits still save the ingredients. */
const sameIngredients = (a: readonly IngredientLine[], b: readonly Ingredient[]) =>
  a.length === b.length &&
  Arr.every(
    Arr.zip(a, b),
    ([x, y]) =>
      x.item === y.item && x.amount === y.amount && x.unit === y.unit && x.itemPhoto === undefined,
  );

/**
 * Saves a recipe locally. A new recipe has base "". An edit names the version it
 * started from and submits only changed fields so independent edits merge. `photos` maps
 * a draft row's index to the queued photo id its item gets.
 */
export function recipeIntent(input: {
  readonly recipe: Recipe | undefined;
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly id: () => string;
  readonly photos?: ReadonlyMap<number, string>;
}): Checked<Option.Option<RecipeIntent>> {
  const { recipe, draft, catalog, id, photos = new Map<number, string>() } = input;
  const name = Str.trim(draft.name);
  if (name === "") return { ok: false, error: t("Zadejte název jídla.", "Введіть назву страви.") };
  const filled = Arr.filter(
    Arr.map(draft.ingredients, (line, index) => ({ line, photo: photos.get(index) })),
    ({ line }) => Str.trim(line.name) !== "",
  );
  // Later rows can reuse an item introduced earlier in this draft.
  const items = new Map(catalog);
  const parsed = Arr.map(filled, ({ line, photo }) => ingredient(line, items, id, photo));
  const failure = Arr.findFirst(parsed, (p) => !p.ok);
  if (Option.isSome(failure) && !failure.value.ok) return failure.value;
  const ingredients = Arr.flatMap(parsed, (p) => (p.ok ? [p.value] : []));
  const intent: RecipeIntent = {
    kind: "recipe",
    recipe: recipe?.recipe ?? id(),
    base: recipe?.base ?? "",
  };
  if (recipe === undefined)
    return { ok: true, value: Option.some({ ...intent, name, ingredients }) };
  const named = name === recipe.name ? intent : { ...intent, name };
  const edited = sameIngredients(ingredients, recipe.ingredients)
    ? named
    : { ...named, ingredients };
  return { ok: true, value: edited === intent ? Option.none() : Option.some(edited) };
}

/** A saved recipe as intents to send: none when nothing changed. */
export const recipeChanges = (
  result: Checked<Option.Option<RecipeIntent>>,
): Checked<readonly Intent[]> =>
  result.ok ? { ok: true, value: Option.toArray(result.value) } : result;

/** Replaces the ingredient at `index`, or appends one at the end. */
export const withIngredient =
  (change: { readonly index: number; readonly next: IngredientDraft }) =>
  (draft: RecipeDraft): RecipeDraft => ({
    ...draft,
    ingredients:
      change.index >= draft.ingredients.length
        ? [...draft.ingredients, change.next]
        : Arr.map(draft.ingredients, (old, at) => (at === change.index ? change.next : old)),
  });

/** A chosen photo lands on its row only if the row still names what it was chosen for. */
export const withItemPhoto =
  (change: { readonly index: number; readonly name: string; readonly photo: Photo }) =>
  (draft: RecipeDraft): RecipeDraft => {
    const line = draft.ingredients[change.index];
    if (line === undefined || !sameName({ before: line.name, after: change.name })) return draft;
    return withIngredient({ index: change.index, next: { ...line, photo: change.photo } })(draft);
  };

export const recipeTitle = (recipe: Recipe | undefined) =>
  recipe === undefined
    ? t("Nový recept", "Новий рецепт")
    : t("Upravit recept", "Редагувати рецепт");
