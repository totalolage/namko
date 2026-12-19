import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import {
  checkIngredientName,
  ingredientNameMessage,
  staleIngredient,
} from "../../../../../packages/core/src/ingredient-creation";
import type { UnitSource } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import type { Batch, Ingredient, Intent, Recipe } from "../core";
import { formatNumber, matchesQuery, parseAmount, searchKey } from "../format";
import type { Checked } from "../shopping/purchase";
import { newUnits, resolveUnit } from "../units/units";
import { amountError } from "./kitchen";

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
 * An ingredient row in the recipe editor (P3, P8). `name` is the typed text; `item` is a chosen
 * household item, or undefined until matched or created on save.
 */
export interface IngredientDraft {
  /** Local to the editor. Quantity edits keep the name edit that a pending save resolved. */
  readonly nameEdit?: object;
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
}

export const emptyIngredient: IngredientDraft = {
  item: undefined,
  name: "",
  amount: "",
  unit: "",
  toTaste: false,
};

/** Typing searches again: the row forgets its item so existing household items are never renamed. */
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
  (choice: { readonly item: string | undefined; readonly name: string }) =>
  (draft: IngredientDraft): IngredientDraft => ({ ...draft, item: choice.item, name: choice.name });

/** The search a row offers: everything once an item is chosen, so another is easy to pick. */
export const rowQuery = (line: IngredientDraft) => (line.item === undefined ? line.name : "");

const hasItem = (line: IngredientDraft): boolean => line.item !== undefined && line.item !== "";

const sameDraftItem = (a: IngredientDraft, b: IngredientDraft): boolean => {
  if (hasItem(a) && hasItem(b)) return a.item === b.item;
  const key = searchKey(a.name);
  return key !== "" && key === searchKey(b.name);
};

/** Units already entered on other rows of the unsaved draft for the same item. */
export function rowExtraUnits(input: {
  readonly draft: RecipeDraft;
  readonly index: number;
}): readonly string[] {
  const current = input.draft.ingredients[input.index];
  if (current === undefined) return [];
  return Arr.flatMap(input.draft.ingredients, (line, at) =>
    at !== input.index && sameDraftItem(current, line) && !line.toTaste && line.unit !== ""
      ? [line.unit]
      : [],
  );
}

const filledRows = (draft: RecipeDraft) =>
  Arr.filter(draft.ingredients, (line) => Str.trim(line.name) !== "");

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
  units: UnitSource,
  unchangedUnit: string | undefined,
): Option.Option<Pick<IngredientLine, "amount" | "unit" | "toTaste">> {
  if (draft.toTaste) return Option.some({ amount: null, unit: "", toTaste: true });
  return Option.map(parseAmount(draft.amount), (amount) => {
    const typed = Str.trim(draft.unit);
    const unit =
      amount === null
        ? ""
        : unchangedUnit !== undefined && typed === unchangedUnit
          ? unchangedUnit
          : resolveUnit(units)(draft.unit);
    return { amount, unit };
  });
}

interface LineContext {
  readonly catalog: ReadonlyMap<string, string>;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
  /** New names minted during this save, keyed by normalized search key so duplicates share one id. */
  readonly minted: Map<string, { readonly item: string; readonly name: string }>;
  readonly id: () => string;
  readonly units: UnitSource;
  readonly previous: readonly Ingredient[];
}

const staleError = staleIngredient(t);
const nameMessage = ingredientNameMessage(t);

/** Resolves a typed ingredient name to an existing household item or mints one per name. */
function typedIngredient(
  typed: string,
  context: LineContext,
): Checked<{ readonly item: string; readonly name: string }> {
  const check = checkIngredientName(context)(typed);
  if (check.kind === "existing") return { ok: true, value: { item: check.item, name: check.name } };
  if (check.kind !== "ok") return { ok: false, error: nameMessage(check) };
  const key = searchKey(check.name);
  const existing = context.minted.get(key);
  if (existing !== undefined) return { ok: true, value: existing };
  const minted = { item: context.id(), name: check.name };
  context.minted.set(key, minted);
  return { ok: true, value: minted };
}

/** A line names its chosen household item, or resolves a typed name against the catalog or a new id. */
function ingredient(
  draft: IngredientDraft,
  index: number,
  context: LineContext,
): Checked<IngredientLine> {
  const typed = Str.trim(draft.name);
  const prior = context.previous[index];
  const unchangedUnit = prior !== undefined && prior.item === draft.item ? prior.unit : undefined;
  const measured = measure(draft, context.units, unchangedUnit);
  if (Option.isNone(measured)) return { ok: false, error: amountError(typed) };
  if (draft.item !== undefined) {
    const household = context.catalog.get(draft.item);
    if (household === undefined) return { ok: false, error: staleError(typed) };
    return { ok: true, value: { item: draft.item, name: household, ...measured.value } };
  }
  const resolved = typedIngredient(typed, context);
  if (!resolved.ok) return resolved;
  return { ok: true, value: { ...resolved.value, ...measured.value } };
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
      x.itemPhoto === undefined,
  );

/**
 * Saves a recipe locally. A new recipe has base "". An edit names the version it
 * started from and submits only changed fields so independent edits merge.
 */
export function recipeIntent(input: {
  readonly recipe: Recipe | undefined;
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly id: () => string;
  /** Household unit names or options; typed units resolve to them ignoring case and diacritics. */
  readonly units?: UnitSource;
}): Checked<Option.Option<RecipeIntent>> {
  const { recipe, draft, catalog, id, units = [] } = input;
  const name = Str.trim(draft.name);
  if (name === "") return { ok: false, error: t("Zadejte název jídla.", "Введіть назву страви.") };
  const context: LineContext = {
    catalog,
    aliases: input.aliases,
    minted: new Map(),
    id,
    units,
    previous: recipe?.ingredients ?? [],
  };
  const parsed = Arr.map(filledRows(draft), (line, index) => ingredient(line, index, context));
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
  (units: UnitSource) =>
  (result: Checked<readonly Intent[]>): Checked<readonly Intent[]> => {
    if (!result.ok) return result;
    const used = Arr.flatMap(result.value, (intent) =>
      intent.kind === "recipe" ? Arr.map(intent.ingredients ?? [], (i) => i.unit) : [],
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
    if (line === undefined) return draft;
    const edited = change.edit(line);
    const next =
      edited.name === line.name && edited.item === line.item ? edited : { ...edited, nameEdit: {} };
    return withIngredient({ index: change.index, next })(draft);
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
