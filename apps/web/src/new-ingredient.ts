import { recipeIngredientMatches } from "../../../packages/core/src/ingredient-lookup";
import { locale } from "./locale";

export interface IngredientMatch {
  /** Household item id, or "" for a new name already typed on another row. */
  readonly item: string;
  readonly name: string;
}

/**
 * Household items and distinct new names typed on other rows of the same recipe matching the
 * search.
 */
export const ingredientSuggestions = (input: {
  readonly text: string;
  readonly catalog: ReadonlyMap<string, string>;
  readonly draftNames?: readonly string[];
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
}): readonly IngredientMatch[] =>
  recipeIngredientMatches({
    text: input.text,
    locale,
    aliases: input.aliases,
    draftNames: input.draftNames ?? [],
  })(input.catalog);
