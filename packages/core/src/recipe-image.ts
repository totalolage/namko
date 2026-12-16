import * as Arr from "effect/Array";
import * as Str from "effect/String";

export const dishLimits = { length: 256, ingredients: 64, instructions: 500 } as const;

interface Dish {
  readonly name: string;
  readonly ingredients: readonly string[];
}

export type DishCheck =
  | { readonly _tag: "Ready"; readonly dish: Dish }
  | { readonly _tag: "Unnamed" }
  | { readonly _tag: "TooLong" };

/**
 * The dish name and the distinct ingredient names a generation sends, trimmed, in recipe order and
 * at most the server's count. A name over the server's length is refused rather than cut.
 */
export const dishOf = (draft: {
  readonly name: string;
  readonly ingredients: ReadonlyArray<{ readonly name: string }>;
}): DishCheck => {
  const name = Str.trim(draft.name);
  if (name === "") return { _tag: "Unnamed" };
  const names = Arr.dedupe(
    Arr.filter(
      Arr.map(draft.ingredients, (line) => Str.trim(line.name)),
      (ingredient) => ingredient !== "",
    ),
  );
  const ingredients = Arr.take(names, dishLimits.ingredients);
  const tooLong = (text: string) => text.length > dishLimits.length;
  if (tooLong(name) || Arr.some(ingredients, tooLong)) return { _tag: "TooLong" };
  return { _tag: "Ready", dish: { name, ingredients } };
};
