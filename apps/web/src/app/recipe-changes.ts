import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import {
  checkIngredientName,
  ingredientNameMessage,
  staleIngredient,
} from "../../../../packages/core/src/ingredient-creation";
import { ingredientNamed, searchKey } from "../../../../packages/core/src/ingredient-lookup";
import type { UnitCatalog } from "../../../../packages/core/src/unit-catalog";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import { t } from "../locale";
import { type Projection, parseAmount, type Recipe } from "../present";
import { unitNamed } from "../units";
import type {
  Action,
  CommittedRecipe,
  DraftIngredient,
  RecipeBaseline,
  RecipeDraft,
  SavedIngredient,
} from "./messages";

/** A queued item photo travels with the intent only when one was chosen. */
export const withItemPhoto = (photo: string) => (photo === "" ? {} : { itemPhoto: photo });

export const invalidAmount = () =>
  t("Množství musí být nezáporné číslo.", "Кількість має бути невід’ємним числом.");

type Aliases = ReadonlyMap<string, readonly string[]>;
type Shop = Pick<Projection, "catalog" | "units"> & {
  readonly aliases?: Aliases | undefined;
  readonly pendingCatalog?: ReadonlyMap<string, string> | undefined;
};

type Result<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

interface IngredientLike {
  readonly item: string;
  readonly name: string;
  readonly unit: string;
  readonly amount: number | null;
  readonly toTaste?: boolean | undefined;
}

/** Normalizes an ingredient record to the persisted baseline shape. */
export const toSavedIngredient = (line: IngredientLike): SavedIngredient => {
  const base: SavedIngredient = {
    item: line.item,
    name: line.name,
    unit: line.unit,
    amount: line.amount,
  };
  return line.toTaste === true ? { ...base, toTaste: true } : base;
};

/** Captures the opened recipe state as independent per-field baselines. */
export const baselineOf = (recipe: Recipe): RecipeBaseline => ({
  recipe: recipe.recipe,
  name: Str.trim(recipe.name),
  nameBase: recipe.base,
  ingredients: Arr.map(recipe.ingredients, toSavedIngredient),
  ingredientsBase: recipe.base,
});

/** A line's amount as saved: to taste drops what was typed, and a unit needs an amount. */
const parseQuantity = (line: DraftIngredient, units: UnitCatalog) => {
  if (line.toTaste) return { unit: "", amount: null, toTaste: true };
  const amount = parseAmount(line.amount);
  if (amount === "invalid") return null;
  const typed = Str.trim(line.unit);
  return {
    unit: amount === null || unitKey(typed) === "" ? "" : (unitNamed(units)(typed) ?? typed),
    amount,
  };
};

const resolveTypedName = (
  name: string,
  shop: Shop,
): Result<{ readonly item: string; readonly name: string }> => {
  const check = checkIngredientName(shop)(name);
  if (check.kind === "existing") return { ok: true, value: { item: check.item, name: check.name } };
  if (check.kind !== "ok") return { ok: false, error: ingredientNameMessage(t)(check) };
  return { ok: true, value: { item: "", name: check.name } };
};

const parseLine = (line: DraftIngredient, shop: Shop): Result<SavedIngredient> => {
  const name = Str.trim(line.name);
  const quantity = parseQuantity(line, shop.units);
  if (quantity === null) return { ok: false, error: invalidAmount() };
  if (line.item !== "") {
    const known = shop.catalog.get(line.item) ?? shop.pendingCatalog?.get(line.item);
    if (known === undefined) return { ok: false, error: staleIngredient(t)(name) };
    return { ok: true, value: { item: line.item, name: known, ...quantity } };
  }
  const resolved = resolveTypedName(name, shop);
  return resolved.ok ? { ok: true, value: { ...resolved.value, ...quantity } } : resolved;
};

/** Parses filled lines, resolving chosen or typed names against the catalog or as new items. */
export const parseIngredients =
  (draft: RecipeDraft) =>
  (shop: Shop): Result<SavedIngredient[]> => {
    const parsed: SavedIngredient[] = [];
    for (const line of draft.ingredients) {
      if (Str.trim(line.name) === "") {
        if (line.replacing === true && draft.recipe !== "")
          return { ok: false, error: t("Vyberte surovinu.", "Виберіть інгредієнт.") };
        continue;
      }
      const checked = parseLine(line, shop);
      if (!checked.ok) return checked;
      parsed.push(checked.value);
    }
    return { ok: true, value: parsed };
  };

/** Compares two ingredient lists by canonical item identity when resolved, or name while unsaved. */
export const sameIngredients =
  (a: readonly SavedIngredient[]) => (b: readonly SavedIngredient[] | Recipe["ingredients"]) =>
    a.length === b.length &&
    Arr.every(a, (x, index) => {
      const y = b[index];
      return (
        y !== undefined &&
        x.item === y.item &&
        (x.item !== "" || x.name === y.name) &&
        x.unit === y.unit &&
        x.amount === y.amount &&
        (x.toTaste === true) === (y.toTaste === true)
      );
    });

const itemsByNameKey = (ingredients: readonly SavedIngredient[]) =>
  new Map(
    Arr.flatMap(ingredients, (line) =>
      line.item === "" ? [] : [[searchKey(line.name), line.item] as const],
    ),
  );

/** Binds already-existing catalog item IDs (including alias matches) onto unchosen draft lines. */
export const bindResolvedDraft = (input: {
  readonly editor: RecipeDraft;
  readonly catalog: Projection["catalog"];
  readonly aliases: Aliases;
}): RecipeDraft => {
  const { editor, catalog, aliases } = input;
  let changed = false;
  const ingredients = Arr.map(editor.ingredients, (line) => {
    if (line.item !== "" || Str.trim(line.name) === "") return line;
    const item = ingredientNamed({ text: line.name, aliases })(catalog);
    if (item === null) return line;
    changed = true;
    return { ...line, item };
  });
  return changed ? { ...editor, ingredients } : editor;
};

/** Binds committed household item IDs onto unchosen draft lines whose typed name still matches. */
export const bindDraftItems =
  (committed: readonly SavedIngredient[]) =>
  (editor: RecipeDraft): RecipeDraft => {
    const byKey = itemsByNameKey(committed);
    if (byKey.size === 0) return editor;
    let changed = false;
    const ingredients = Arr.map(editor.ingredients, (line) => {
      if (line.item !== "") return line;
      const item = byKey.get(searchKey(line.name));
      if (item === undefined) return line;
      changed = true;
      return { ...line, item };
    });
    return changed ? { ...editor, ingredients } : editor;
  };

const bindSavedLines = (
  lines: readonly SavedIngredient[],
  byKey: ReadonlyMap<string, string>,
): readonly SavedIngredient[] =>
  byKey.size === 0
    ? lines
    : Arr.map(lines, (line) => {
        if (line.item !== "") return line;
        const item = byKey.get(searchKey(line.name));
        return item === undefined ? line : { ...line, item };
      });

/** Advances the baseline's committed item IDs and per-field bases without losing newer queued edits. */
export const applyCommittedBaseline =
  (committed: CommittedRecipe) =>
  (saved: RecipeBaseline): RecipeBaseline => {
    const nameBase =
      committed.nameBase !== undefined && committed.name === saved.name
        ? committed.nameBase
        : saved.nameBase;
    if (committed.ingredients === undefined) return { ...saved, nameBase };
    const ingredients = bindSavedLines(saved.ingredients, itemsByNameKey(committed.ingredients));
    const ingredientsBase =
      committed.ingredientsBase !== undefined && sameIngredients(ingredients)(committed.ingredients)
        ? committed.ingredientsBase
        : saved.ingredientsBase;
    return { ...saved, nameBase, ingredients, ingredientsBase };
  };

/** Restores the pre-edit baseline on failure while keeping any item IDs already committed. */
export const restoreBaseline = (input: {
  readonly current: RecipeBaseline | null;
  readonly previous: RecipeBaseline;
}): RecipeBaseline => {
  const { current, previous } = input;
  if (current === null || current.recipe !== previous.recipe) return previous;
  const ingredients = bindSavedLines(previous.ingredients, itemsByNameKey(current.ingredients));
  return { ...previous, ingredients };
};

/** Only apply session-minted IDs for names that were still unresolved in this queued edit's baseline. */
const unresolvedMinted = (
  lines: readonly SavedIngredient[],
  minted: ReadonlyMap<string, string> | undefined,
): ReadonlyMap<string, string> | undefined => {
  if (minted === undefined || minted.size === 0) return;
  const scoped = new Map<string, string>();
  for (const line of lines) {
    if (line.item !== "") continue;
    const key = searchKey(line.name);
    const item = minted.get(key);
    if (item !== undefined) scoped.set(key, item);
  }
  return scoped.size > 0 ? scoped : undefined;
};

const resolveQueuedLine =
  (input: {
    readonly catalog: Projection["catalog"];
    readonly aliases?: Aliases | undefined;
    readonly minted?: ReadonlyMap<string, string> | undefined;
  }) =>
  <A extends SavedIngredient>(line: A): A => {
    if (line.item !== "") {
      const known = input.catalog.get(line.item);
      return known === undefined || known === line.name ? line : { ...line, name: known };
    }
    const fromMinted = input.minted?.get(searchKey(line.name));
    if (fromMinted !== undefined) {
      const known = input.catalog.get(fromMinted);
      if (known !== undefined) return { ...line, item: fromMinted, name: known };
    }
    const found = ingredientNamed({ text: line.name, aliases: input.aliases })(input.catalog);
    if (found === null) return line;
    return { ...line, item: found, name: input.catalog.get(found) ?? line.name };
  };

type Save = Extract<Action, { _tag: "SaveRecipe" }>;

export interface RecipeStep {
  readonly action: Save;
  readonly previous: RecipeBaseline;
  readonly next: RecipeBaseline;
}

const fallbackBaseOf = (action: Save, previous: RecipeBaseline) => {
  if (action.name !== null && action.ingredients === null) return previous.nameBase;
  if (action.ingredients !== null && action.name === null) return previous.ingredientsBase;
  return action.base;
};

/** Re-resolve queued names against catalog/minted IDs and advance base only across compatible saves. */
export function rebaseRecipe(input: {
  readonly action: Save;
  readonly previous: RecipeBaseline;
  readonly shop: Projection;
  readonly aliases?: Aliases | undefined;
  readonly minted?: ReadonlyMap<string, string> | undefined;
}): Save | null {
  const { action, previous, shop, aliases, minted } = input;
  const current = Option.getOrUndefined(
    Arr.findFirst(shop.recipes, (r) => r.recipe === action.recipe),
  );
  if (current === undefined) return null;
  const resolve = resolveQueuedLine({
    catalog: shop.catalog,
    aliases,
    minted: unresolvedMinted(previous.ingredients, minted),
  });
  const before = Arr.map(previous.ingredients, resolve);
  const nameSafe = action.name === null || current.name === previous.name;
  const linesSafe = action.ingredients === null || sameIngredients(before)(current.ingredients);
  const ingredients = action.ingredients === null ? null : Arr.map(action.ingredients, resolve);
  const fallback = fallbackBaseOf(action, previous);
  return { ...action, base: nameSafe && linesSafe ? current.base : fallback, ingredients };
}

const saveAction = (input: {
  readonly recipe: string;
  readonly base: string;
  readonly name: string | null;
  readonly ingredients: readonly SavedIngredient[] | null;
}): Save => ({
  _tag: "SaveRecipe",
  recipe: input.recipe,
  base: input.base,
  name: input.name,
  photo: null,
  ingredients: input.ingredients,
});

const splitSteps = (input: {
  readonly savedRecipe: RecipeBaseline;
  readonly name: string;
  readonly nameBase: string;
  readonly ingredients: readonly SavedIngredient[];
  readonly ingredientsBase: string;
}): readonly RecipeStep[] => {
  const { savedRecipe, name, nameBase, ingredients, ingredientsBase } = input;
  const afterName: RecipeBaseline = { ...savedRecipe, name, nameBase };
  const afterBoth: RecipeBaseline = { ...afterName, ingredients, ingredientsBase };
  return [
    {
      action: saveAction({
        recipe: savedRecipe.recipe,
        base: nameBase,
        name,
        ingredients: null,
      }),
      previous: savedRecipe,
      next: afterName,
    },
    {
      action: saveAction({
        recipe: savedRecipe.recipe,
        base: ingredientsBase,
        name: null,
        ingredients,
      }),
      previous: afterName,
      next: afterBoth,
    },
  ];
};

export function recipeChanges(input: {
  readonly name: string;
  readonly ingredients: readonly SavedIngredient[];
  readonly savedRecipe: RecipeBaseline;
  readonly shop: Projection;
  readonly aliases?: Aliases | undefined;
}): readonly RecipeStep[] {
  const { savedRecipe, shop, aliases, ingredients } = input;
  const trimmed = Str.trim(input.name);
  const renamed = trimmed !== savedRecipe.name;
  const resolve = resolveQueuedLine({ catalog: shop.catalog, aliases });
  const previousLines = Arr.map(savedRecipe.ingredients, resolve);
  const edited = !sameIngredients(ingredients)(previousLines);
  if (!(renamed || edited)) return [];
  const current = Option.getOrUndefined(
    Arr.findFirst(shop.recipes, (r) => r.recipe === savedRecipe.recipe),
  );
  if (current === undefined) return [];
  const nameBase = current.name === savedRecipe.name ? current.base : savedRecipe.nameBase;
  const ingredientsBase = sameIngredients(previousLines)(current.ingredients)
    ? current.base
    : savedRecipe.ingredientsBase;
  if (renamed && edited && nameBase !== ingredientsBase) {
    return splitSteps({ savedRecipe, name: trimmed, nameBase, ingredients, ingredientsBase });
  }
  const base = renamed ? nameBase : ingredientsBase;
  const next: RecipeBaseline = {
    recipe: savedRecipe.recipe,
    name: renamed ? trimmed : savedRecipe.name,
    nameBase: renamed ? base : savedRecipe.nameBase,
    ingredients: edited ? ingredients : savedRecipe.ingredients,
    ingredientsBase: edited ? base : savedRecipe.ingredientsBase,
  };
  return [
    {
      action: saveAction({
        recipe: savedRecipe.recipe,
        base,
        name: renamed ? trimmed : null,
        ingredients: edited ? ingredients : null,
      }),
      previous: savedRecipe,
      next,
    },
  ];
}
