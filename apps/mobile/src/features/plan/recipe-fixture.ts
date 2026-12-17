import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { ingredientNamed } from "../../../../../packages/core/src/ingredient-lookup";
import { chosen, type RecipeDraft, withFresh, withIngredient } from "./plan";

/**
 * Chooses every typed, unchosen row the way a person would in the editor: the household or
 * draft item with that name, or a new item created for the recipe.
 */
export const chooseAll =
  ({ catalog, id }: { readonly catalog: ReadonlyMap<string, string>; readonly id: () => string }) =>
  (draft: RecipeDraft): RecipeDraft =>
    Arr.reduce(draft.ingredients, draft, (next, line, index) => {
      const name = Str.trim(line.name);
      if (line.item !== undefined || name === "") return next;
      const known = new Map([
        ...catalog,
        ...Arr.map(next.fresh ?? [], (f) => [f.item, f.name] as const),
      ]);
      const item = ingredientNamed(name)(known);
      if (item === null)
        return withFresh({ index, fresh: { item: id(), name, photo: undefined, packs: [] } })(next);
      return withIngredient({ index, next: chosen({ item, name: known.get(item) ?? name })(line) })(
        next,
      );
    });
