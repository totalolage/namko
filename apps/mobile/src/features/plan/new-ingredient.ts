import * as Arr from "effect/Array";
import {
  checkIngredientName,
  ingredientNameMessage,
} from "../../../../../packages/core/src/ingredient-creation";
import {
  recipeIngredientMatches,
  searchKey,
} from "../../../../../packages/core/src/ingredient-lookup";
import { locale, t } from "../../locale";
import type { MenuOption } from "../../ui/select";
import type { Intent } from "../core";
import type { Checked } from "../shopping/purchase";

/** An ingredient match: a household item, or a new name already typed on another row. */
export interface IngredientMatch {
  readonly item: string | undefined;
  readonly name: string;
}

/**
 * Up to five items matching a search, ignoring case and accents: household items plus distinct
 * new names already typed on other rows of the same recipe.
 */
export const ingredientSuggestions = (input: {
  readonly query: string;
  readonly catalog: ReadonlyMap<string, string>;
  readonly draftNames?: readonly string[];
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
}): readonly IngredientMatch[] =>
  Arr.map(
    Arr.take(
      recipeIngredientMatches({
        text: input.query,
        locale: locale(),
        aliases: input.aliases,
        draftNames: input.draftNames ?? [],
      })(input.catalog),
      5,
    ),
    ({ item, name }): IngredientMatch => ({
      item: item === "" ? undefined : item,
      name,
    }),
  );

/** Matching household and draft items for the ingredient combobox. */
export function nameSuggestions(input: {
  readonly matches: readonly IngredientMatch[];
  readonly choose: (match: IngredientMatch) => void;
}): readonly MenuOption[] {
  return Arr.map(
    input.matches,
    (match): MenuOption => ({
      key: match.item ?? `\u0000${searchKey(match.name)}`,
      title: match.name,
      detail: match.item === undefined ? t("Nová", "Новий") : "",
      onPress: () => input.choose(match),
    }),
  );
}

export const freshNameMessage = ingredientNameMessage(t);

export interface SheetDraft {
  readonly name: string;
}

const otherItems = (catalog: ReadonlyMap<string, string>, item: string) =>
  new Map(Arr.filter([...catalog], ([id]) => id !== item));

/** Checks an edited household item's name against every other household item. */
export const editItemName = (input: {
  readonly item: string;
  readonly catalog: ReadonlyMap<string, string>;
}) => checkIngredientName({ catalog: otherItems(input.catalog, input.item) });

export interface PantryItemBaseline {
  readonly name: string;
}

export interface PantryItemContext {
  readonly item: string;
  readonly baseline: PantryItemBaseline;
  readonly catalog: ReadonlyMap<string, string>;
}

/**
 * Validates an edited household item and produces an intent only when its name changed.
 * Uses `photoOnly: true` so shopping quantities stay untouched.
 */
export const pantryItemIntents =
  (context: PantryItemContext) =>
  (draft: SheetDraft): Checked<readonly Intent[]> => {
    const check = editItemName(context)(draft.name);
    if (check.kind !== "ok") return { ok: false, error: freshNameMessage(check) };
    if (check.name === context.baseline.name) return { ok: true, value: [] };
    return {
      ok: true,
      value: [
        {
          kind: "set",
          item: context.item,
          unit: "",
          amount: null,
          photoOnly: true,
          name: check.name,
        },
      ],
    };
  };
