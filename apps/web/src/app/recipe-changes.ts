import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { ingredientNamed } from "../../../../packages/core/src/ingredient-lookup";
import { type Projection, parseAmount, type Recipe } from "../present";
import type { Action, DraftIngredient, RecipeDraft } from "./messages";

/** A queued item photo travels with the intent only when one was chosen. */
export const withItemPhoto = (photo: string) => (photo === "" ? {} : { itemPhoto: photo });

interface Parsed {
  readonly item: string;
  readonly name: string;
  readonly unit: string;
  readonly amount: number | null;
  readonly toTaste?: boolean;
  readonly itemPhoto?: string;
}

/** A line's amount as saved: to taste drops what was typed, and a unit needs an amount. */
const parseQuantity = (line: DraftIngredient) => {
  if (line.toTaste) return { unit: "", amount: null, toTaste: true };
  const amount = parseAmount(line.amount);
  if (amount === "invalid") return null;
  return { unit: amount === null ? "" : Str.trim(line.unit), amount };
};

export const parseIngredients =
  (draft: RecipeDraft) =>
  (catalog: ReadonlyMap<string, string>): Parsed[] | null => {
    const parsed: Parsed[] = [];
    for (const line of draft.ingredients) {
      const name = Str.trim(line.name);
      if (name === "") continue;
      const quantity = parseQuantity(line);
      if (quantity === null) return null;
      const item = line.item || (ingredientNamed(name)(catalog) ?? "");
      parsed.push({
        item,
        name: catalog.get(item) ?? name,
        ...quantity,
        ...withItemPhoto(line.photo),
      });
    }
    return parsed;
  };

const same = (a: readonly Parsed[], b: readonly Parsed[] | Recipe["ingredients"]) =>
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

type Save = Extract<Action, { _tag: "SaveRecipe" }>;

/** Re-resolve new names and advance the base only across compatible saves in the queue. */
export function rebaseRecipe(input: {
  readonly action: Save;
  readonly previous: RecipeDraft;
  readonly shop: Projection;
}): Save | null {
  const { action, previous, shop } = input;
  const current = Option.getOrUndefined(
    Arr.findFirst(shop.recipes, (r) => r.recipe === action.recipe),
  );
  if (current === undefined) return null;
  const before = parseIngredients(previous)(shop.catalog) ?? [];
  const nameSafe = action.name === null || current.name === Str.trim(previous.name);
  const linesSafe = action.ingredients === null || same(before, current.ingredients);
  const ingredients =
    action.ingredients === null
      ? null
      : Arr.map(action.ingredients, (line) =>
          line.item !== ""
            ? line
            : { ...line, item: ingredientNamed(line.name)(shop.catalog) ?? "" },
        );
  return { ...action, base: nameSafe && linesSafe ? current.base : action.base, ingredients };
}

export function recipeChanges(input: {
  readonly editor: RecipeDraft;
  readonly savedRecipe: RecipeDraft;
  readonly shop: Projection;
  readonly ingredients: readonly Parsed[];
}): Save | null {
  const { editor, savedRecipe, shop, ingredients } = input;
  const before = parseIngredients(savedRecipe)(shop.catalog) ?? [];
  const renamed = Str.trim(editor.name) !== Str.trim(savedRecipe.name);
  const photos = new Set(Arr.map(before, (line) => line.itemPhoto));
  const lines = Arr.map(ingredients, (line): Parsed => {
    if (line.itemPhoto === undefined || !photos.has(line.itemPhoto)) return line;
    const { itemPhoto: _, ...rest } = line;
    return rest;
  });
  const edited = !same(lines, before) || Arr.some(lines, (line) => line.itemPhoto !== undefined);
  if (!(renamed || edited)) return null;
  return rebaseRecipe({
    previous: savedRecipe,
    shop,
    action: {
      _tag: "SaveRecipe",
      recipe: editor.recipe,
      base: savedRecipe.base,
      name: renamed ? Str.trim(editor.name) : null,
      photo: null,
      ingredients: edited ? lines : null,
    },
  });
}
