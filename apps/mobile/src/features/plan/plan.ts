import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import {
  staleIngredient,
  unchosenIngredient,
} from "../../../../../packages/core/src/ingredient-creation";
import { t } from "../../locale";
import type { Batch, Ingredient, Intent, Recipe } from "../core";
import { formatNumber, matchesQuery, parseAmount, searchKey } from "../format";
import type { Checked } from "../shopping/purchase";
import { newUnits, resolveUnit } from "../units/units";
import { amountError } from "./kitchen";
import { type FreshItem, freshName, freshNameMessage } from "./new-ingredient";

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
  readonly plannedOnly?: boolean;
}): Dish[] {
  const { recipes, plan, query } = input;
  const matching = Arr.filter(recipes, (recipe) => matchesQuery(query)(recipe.name));
  return Arr.sort(
    Arr.filter(
      Arr.map(matching, (recipe) => ({
        recipe,
        batches: Arr.filter(plan, (batch) => batch.recipe === recipe.recipe),
      })),
      (dish) => input.plannedOnly !== true || dish.batches.length > 0,
    ),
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

/**
 * An ingredient row in the recipe editor (P3, P8). `name` is the search text until an item is
 * chosen; `item` is a household item or one created in this draft, never inferred from text.
 */
export interface IngredientDraft {
  readonly replacing?: boolean;
  readonly item: string | undefined;
  readonly name: string;
  readonly amount: string;
  readonly unit: string;
  /** Seasoned to taste: no amount or unit. */
  readonly toTaste: boolean;
}

export interface RecipeDraft {
  readonly name: string;
  readonly ingredients: readonly IngredientDraft[];
  /** Items created in this editor; they reach the household only with the recipe. */
  readonly fresh?: readonly FreshItem[];
}

export const emptyIngredient: IngredientDraft = {
  item: undefined,
  name: "",
  amount: "",
  unit: "",
  toTaste: false,
};

/** Typing searches again: the row forgets its item until one is chosen. */
export const searched =
  (name: string) =>
  (draft: IngredientDraft): IngredientDraft => ({
    ...draft,
    name,
    item: undefined,
    replacing: draft.item !== undefined || draft.replacing === true,
  });

/** Choosing an item names the row as the item is named; the measure stays as typed. */
export const chosen =
  (choice: { readonly item: string; readonly name: string }) =>
  (draft: IngredientDraft): IngredientDraft => ({ ...draft, item: choice.item, name: choice.name });

/** The search a row offers: everything once an item is chosen, so another is easy to pick. */
export const rowQuery = (line: IngredientDraft) => (line.item === undefined ? line.name : "");

/**
 * Units known for a recipe row's chosen item within the unsaved draft: staged common packs and
 * units already entered on other rows for the same item.
 */
export function rowExtraUnits(input: {
  readonly draft: RecipeDraft;
  readonly index: number;
}): readonly string[] {
  const item = input.draft.ingredients[input.index]?.item;
  if (item === undefined || item === "") return [];
  const staged = Option.getOrUndefined(
    Arr.findFirst(input.draft.fresh ?? [], (entry) => entry.item === item),
  );
  const fromPacks = Arr.map(staged?.packs ?? [], (pack) => pack.unit);
  const fromSiblings = Arr.flatMap(input.draft.ingredients, (line, at) =>
    at !== input.index && line.item === item && !line.toTaste && line.unit !== ""
      ? [line.unit]
      : [],
  );
  return [...fromPacks, ...fromSiblings];
}

const filledRows = (draft: RecipeDraft) =>
  Arr.filter(draft.ingredients, (line) => Str.trim(line.name) !== "");

/** Created items the saved rows still use; abandoned ones never reach the household. */
const usedFresh = (draft: RecipeDraft) => {
  const used = new Set(Arr.map(filledRows(draft), (line) => line.item));
  return Arr.filter(draft.fresh ?? [], (f) => used.has(f.item));
};

/** Created items whose photo must be queued before the recipe saves. */
export const queuedPhotos = (draft: RecipeDraft) =>
  Arr.flatMap(usedFresh(draft), ({ item, photo }) =>
    photo === undefined ? [] : [{ item, photo }],
  );

/**
 * Stages a new item for a row and chooses it there, unless the row is gone. The row keeps its
 * amount, unit and to taste.
 */
export const withFresh =
  (change: { readonly index: number; readonly fresh: FreshItem }) =>
  (draft: RecipeDraft): RecipeDraft => {
    const line = draft.ingredients[change.index];
    if (line === undefined) return draft;
    return {
      ...withIngredient({ index: change.index, next: chosen(change.fresh)(line) })(draft),
      fresh: [...(draft.fresh ?? []), change.fresh],
    };
  };

/** Editable amounts must round-trip without display rounding or grouping separators. */
const ingredientDraft = (i: Ingredient): IngredientDraft => ({
  item: i.item,
  name: i.name,
  amount: i.amount === null ? "" : Str.replace(".", ",")(String(i.amount)),
  unit: i.unit,
  toTaste: i.toTaste === true,
});

export function recipeDraft(
  recipe: { readonly name: string; readonly ingredients: readonly Ingredient[] } | undefined,
): RecipeDraft {
  if (recipe === undefined) return { name: "", ingredients: [emptyIngredient] };
  return {
    name: recipe.name,
    ingredients: Arr.map(recipe.ingredients, ingredientDraft),
  };
}

type RecipeIntent = Extract<Intent, { kind: "recipe" }>;
type IngredientLine = NonNullable<RecipeIntent["ingredients"]>[number];

/** How a row is measured: to taste, unmeasured, or an amount with a household unit. */
function measure(
  draft: IngredientDraft,
  units: readonly string[],
): Option.Option<Pick<IngredientLine, "amount" | "unit" | "toTaste">> {
  if (draft.toTaste) return Option.some({ amount: null, unit: "", toTaste: true });
  return Option.map(parseAmount(draft.amount), (amount) => ({
    amount,
    unit: amount === null ? "" : resolveUnit(units)(draft.unit),
  }));
}

interface LineContext {
  readonly catalog: ReadonlyMap<string, string>;
  readonly fresh: ReadonlyMap<string, FreshItem>;
  /** Created items already introduced by an earlier line. */
  readonly introduced: Set<string>;
  readonly photos: ReadonlyMap<string, string>;
  readonly units: readonly string[];
}

const unchosenError = unchosenIngredient(t);
const staleError = staleIngredient(t);

/** The first line of a created item introduces its photo and packs, with units resolved. */
function introduced(line: IngredientLine, fresh: FreshItem, context: LineContext): IngredientLine {
  if (context.introduced.has(fresh.item)) return line;
  context.introduced.add(fresh.item);
  const photo = context.photos.get(fresh.item);
  const pictured = photo === undefined ? line : { ...line, itemPhoto: photo };
  if (fresh.packs.length === 0) return pictured;
  const resolve = resolveUnit(context.units);
  return {
    ...pictured,
    commonPacks: Arr.map(fresh.packs, (pack) => ({ ...pack, unit: resolve(pack.unit) })),
  };
}

/** A line names its item as the household or this draft does; a vanished item is refused. */
function ingredient(draft: IngredientDraft, context: LineContext): Checked<IngredientLine> {
  const typed = Str.trim(draft.name);
  if (draft.item === undefined) return { ok: false, error: unchosenError(typed) };
  const measured = measure(draft, context.units);
  if (Option.isNone(measured)) return { ok: false, error: amountError(typed) };
  const item = draft.item;
  const household = context.catalog.get(item);
  if (household !== undefined)
    return { ok: true, value: { item, name: household, ...measured.value } };
  const fresh = context.fresh.get(item);
  if (fresh === undefined) return { ok: false, error: staleError(typed) };
  const check = freshName({ catalog: context.catalog, fresh: [] })(fresh.name);
  if (check.kind !== "ok") return { ok: false, error: freshNameMessage(check) };
  const line = { item, name: fresh.name, ...measured.value };
  return { ok: true, value: introduced(line, fresh, context) };
}

/** A new item photo changes its line, so photo-only edits still save the ingredients. */
export const sameIngredients = (a: readonly IngredientLine[]) => (b: readonly Ingredient[]) =>
  a.length === b.length &&
  Arr.every(
    Arr.zip(a, b),
    ([x, y]) =>
      x.item === y.item &&
      x.amount === y.amount &&
      x.unit === y.unit &&
      (x.toTaste === true) === (y.toTaste === true) &&
      x.itemPhoto === undefined &&
      x.commonPacks === undefined,
  );

/**
 * Saves a recipe locally. A new recipe has base "". An edit names the version it
 * started from and submits only changed fields so independent edits merge. Every filled row
 * must name a chosen item. `photos` maps a created item to its queued photo id.
 */
export function recipeIntent(input: {
  readonly recipe: Recipe | undefined;
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly id: () => string;
  readonly photos?: ReadonlyMap<string, string>;
  /** Household unit names; typed units resolve to them ignoring case and diacritics. */
  readonly units?: readonly string[];
}): Checked<Option.Option<RecipeIntent>> {
  const { recipe, draft, catalog, id, photos = new Map<string, string>(), units = [] } = input;
  const name = Str.trim(draft.name);
  if (name === "") return { ok: false, error: t("Zadejte název jídla.", "Введіть назву страви.") };
  const context: LineContext = {
    catalog,
    fresh: new Map(Arr.map(draft.fresh ?? [], (f) => [f.item, f] as const)),
    introduced: new Set(),
    photos,
    units,
  };
  const parsed = Arr.map(filledRows(draft), (line) => ingredient(line, context));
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
  const edited = sameIngredients(ingredients)(recipe.ingredients)
    ? named
    : { ...named, ingredients };
  return { ok: true, value: edited === intent ? Option.none() : Option.some(edited) };
}

/** A saved recipe as intents to send: none when nothing changed. */
export const recipeChanges = (
  result: Checked<Option.Option<RecipeIntent>>,
): Checked<readonly Intent[]> =>
  result.ok ? { ok: true, value: Option.toArray(result.value) } : result;

/** Records units the saved ingredients introduce first, so the household keeps the new terms. */
export const withNewUnits =
  (units: readonly string[]) =>
  (result: Checked<readonly Intent[]>): Checked<readonly Intent[]> => {
    if (!result.ok) return result;
    const used = Arr.flatMap(result.value, (intent) =>
      intent.kind === "recipe"
        ? Arr.flatMap(intent.ingredients ?? [], (i) => [
            i.unit,
            ...Arr.map(i.commonPacks ?? [], (pack) => pack.unit),
          ])
        : [],
    );
    return { ok: true, value: [...newUnits(units)(used), ...result.value] };
  };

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

/** Edits one row of the latest draft; a row that is gone stays gone. */
export const withRow =
  (change: { readonly index: number; readonly edit: (line: IngredientDraft) => IngredientDraft }) =>
  (draft: RecipeDraft): RecipeDraft => {
    const line = draft.ingredients[change.index];
    return line === undefined
      ? draft
      : withIngredient({ index: change.index, next: change.edit(line) })(draft);
  };

/** Appends an empty row. */
export const withNewRow = (draft: RecipeDraft): RecipeDraft =>
  withIngredient({ index: draft.ingredients.length, next: emptyIngredient })(draft);

/** Removes the row at `index`; an out-of-range index leaves the draft unchanged. */
export const withoutRow =
  (index: number) =>
  (draft: RecipeDraft): RecipeDraft =>
    draft.ingredients[index] === undefined
      ? draft
      : { ...draft, ingredients: Arr.remove(draft.ingredients, index) };

/** Accessible label for removing an ingredient row in the recipe editor. */
export function removeIngredientLabel(name: string) {
  const trimmed = Str.trim(name);
  if (trimmed === "") return t("Odebrat surovinu", "Прибрати інгредієнт");
  return t(`Odebrat surovinu ${trimmed}`, `Прибрати інгредієнт ${trimmed}`);
}

/** Minimum interval between row removals so a double tap cannot also delete the shifted row. */
export const removeCooldownMs = 350;

/** Which control should receive keyboard focus after removing the row at `index`. */
export function nextFocusTarget({
  keys,
  index,
}: {
  readonly keys: readonly string[];
  readonly index: number;
}): string {
  return keys[index + 1] ?? keys[index - 1] ?? "add";
}

export const recipeTitle = (recipe: Recipe | undefined) =>
  recipe === undefined
    ? t("Nový recept", "Новий рецепт")
    : t("Upravit recept", "Редагувати рецепт");

export interface PlanChange {
  readonly recipe: string;
  readonly batch?: string;
  readonly quantity: "more" | "less" | number;
}

function nextQuantity(current: number, quantity: PlanChange["quantity"]) {
  if (quantity === "more") return Math.floor(current) + 1;
  if (quantity === "less") return Math.max(0, Math.ceil(current) - 1);
  return quantity;
}

/** Resolve rapid taps against the latest committed plan. Never revive a removed batch. */
export const planChange = (change: PlanChange) => (plan: readonly Batch[], id: () => string) => {
  const found = Arr.findFirst(
    plan,
    (b) => b.recipe === change.recipe && (change.batch === undefined || b.batch === change.batch),
  );
  if (Option.isNone(found)) {
    return change.batch === undefined && change.quantity === "more"
      ? selectIntent(id)(change)
      : undefined;
  }
  const batch = found.value;
  const multiplier = nextQuantity(batch.multiplier, change.quantity);
  return multiplier === batch.multiplier || (multiplier > 3 && multiplier > batch.multiplier)
    ? undefined
    : scaleIntent(multiplier)(batch);
};

/** Leave room for three touch targets, even beside the tablet navigation rail. */
export function cookbookColumns({
  width,
  fontScale,
}: {
  readonly width: number;
  readonly fontScale: number;
}) {
  const minimum = 150 * Math.max(1, fontScale);
  if (width < 2 * minimum) return 1;
  return Math.max(2, Math.floor(width / (196 * Math.max(1, fontScale))));
}

/** Change only the ingredient order or remove one occurrence, even for repeated items. */
export const changeIngredients =
  ({ from, to }: { readonly from: number; readonly to?: number }) =>
  (recipe: Recipe): Intent => {
    const remaining = Arr.remove(recipe.ingredients, from);
    const line = recipe.ingredients[from];
    const ingredients =
      to === undefined || line === undefined
        ? remaining
        : Option.getOrElse(Arr.insertAt(remaining, to, line), () => recipe.ingredients);
    return { kind: "recipe", base: recipe.base, recipe: recipe.recipe, ingredients };
  };

/** Identical lines need separate keys. A move keeps other photo controls mounted. */
export function ingredientRows(recipe: Recipe) {
  const occurrences = new Map<string, number>();
  return Arr.map(recipe.ingredients, (i, index) => {
    const key = `${i.item.length}:${i.item}:${i.unit}:${i.amount}:${i.toTaste === true}`;
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return {
      key: `${key}:${occurrence}`,
      line: i,
      index,
      last: index === recipe.ingredients.length - 1,
    };
  });
}
