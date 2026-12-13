import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { Batch, Ingredient, Intent, List } from "../core";
import { scaled } from "../plan/plan";

/** A batch in the cooking queue (C1) with its missing ingredient names. */
export interface CookingBatch {
  readonly batch: Batch;
  readonly missing: readonly { readonly item: string; readonly name: string }[];
}

export const cookingQueue = (list: Pick<List, "cooking" | "catalog">): CookingBatch[] =>
  Arr.map(list.cooking, (batch) => ({
    batch,
    missing: Arr.map(batch.missing, (item) => ({ item, name: list.catalog.get(item) ?? item })),
  }));

export const findBatch = (id: string) => (list: Pick<List, "cooking" | "catalog">) =>
  Arr.findFirst(cookingQueue(list), (entry) => entry.batch.batch === id);

/** The ingredients for this batch's size (C2). */
export const batchIngredients =
  (batch: Batch) =>
  (list: Pick<List, "recipes">): Ingredient[] => {
    const recipe = Arr.findFirst(list.recipes, (r) => r.recipe === batch.recipe);
    return Option.match(recipe, {
      onNone: () => [],
      onSome: (r) => scaled(batch.multiplier)(r.ingredients),
    });
  };

/** Marks only this batch cooked. Repeated dishes stay independent. */
export const cookIntent = (batch: Pick<Batch, "batch">): Intent => ({
  kind: "cook",
  batch: batch.batch,
});

/** Clears a missing flag without deleting the shopping need. */
export const dismissIntent =
  (batch: Pick<Batch, "batch">) =>
  (item: string): Intent => ({
    kind: "dismiss",
    batch: batch.batch,
    item,
  });
