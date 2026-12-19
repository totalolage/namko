import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import {
  checkIngredientName,
  ingredientNameMessage,
  staleIngredient,
} from "../../../../packages/core/src/ingredient-creation";
import { ingredientNamed } from "../../../../packages/core/src/ingredient-lookup";
import type { UnitCatalog } from "../../../../packages/core/src/unit-catalog";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import { t } from "../locale";
import { type Projection, parseAmount, type Recipe } from "../present";
import { unitNamed } from "../units";
import type { Action, DraftIngredient, RecipeDraft } from "./messages";

/** A queued item photo travels with the intent only when one was chosen. */
export const withItemPhoto = (photo: string) => (photo === "" ? {} : { itemPhoto: photo });

export const invalidAmount = () =>
  t("Množství musí být nezáporné číslo.", "Кількість має бути невід’ємним числом.");

interface Parsed {
  readonly item: string;
  readonly name: string;
  readonly unit: string;
  readonly amount: number | null;
  readonly toTaste?: boolean;
}

type Aliases = ReadonlyMap<string, readonly string[]>;
type Shop = Pick<Projection, "catalog" | "units"> & { readonly aliases?: Aliases | undefined };

type Result<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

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

const parseLine = (line: DraftIngredient, shop: Shop): Result<Parsed> => {
  const name = Str.trim(line.name);
  const quantity = parseQuantity(line, shop.units);
  if (quantity === null) return { ok: false, error: invalidAmount() };
  if (line.item !== "") {
    const known = shop.catalog.get(line.item);
    if (known === undefined) return { ok: false, error: staleIngredient(t)(name) };
    return { ok: true, value: { item: line.item, name: known, ...quantity } };
  }
  const resolved = resolveTypedName(name, shop);
  return resolved.ok ? { ok: true, value: { ...resolved.value, ...quantity } } : resolved;
};

/** Parses filled lines, resolving chosen or typed names against the catalog or as new items. */
export const parseIngredients =
  (draft: RecipeDraft) =>
  (shop: Shop): Result<Parsed[]> => {
    const parsed: Parsed[] = [];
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

/** The lines a sent draft saved, read the same way as when it was sent. */
const savedLines = (saved: RecipeDraft, shop: Shop) => {
  const parsed = parseIngredients(saved)(shop);
  return parsed.ok ? parsed.value : [];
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
  readonly aliases?: Aliases | undefined;
}): Save | null {
  const { action, previous, shop, aliases } = input;
  const current = Option.getOrUndefined(
    Arr.findFirst(shop.recipes, (r) => r.recipe === action.recipe),
  );
  if (current === undefined) return null;
  const before = savedLines(previous, { ...shop, aliases });
  const nameSafe = action.name === null || current.name === Str.trim(previous.name);
  const linesSafe = action.ingredients === null || same(before, current.ingredients);
  const ingredients =
    action.ingredients === null
      ? null
      : Arr.map(action.ingredients, (line) =>
          line.item !== ""
            ? line
            : { ...line, item: ingredientNamed({ text: line.name, aliases })(shop.catalog) ?? "" },
        );
  return { ...action, base: nameSafe && linesSafe ? current.base : action.base, ingredients };
}

export function recipeChanges(input: {
  readonly editor: RecipeDraft;
  readonly savedRecipe: RecipeDraft;
  readonly shop: Projection;
  readonly aliases?: Aliases | undefined;
  readonly ingredients: readonly Parsed[];
}): Save | null {
  const { editor, savedRecipe, shop, aliases, ingredients } = input;
  const renamed = Str.trim(editor.name) !== Str.trim(savedRecipe.name);
  const edited = !same(ingredients, savedLines(savedRecipe, { ...shop, aliases }));
  if (!(renamed || edited)) return null;
  return rebaseRecipe({
    previous: savedRecipe,
    shop,
    aliases,
    action: {
      _tag: "SaveRecipe",
      recipe: editor.recipe,
      base: savedRecipe.base,
      name: renamed ? Str.trim(editor.name) : null,
      photo: null,
      ingredients: edited ? ingredients : null,
    },
  });
}
