import type { Intent, Recipe } from "../core";
import { generationRequest, itemGenerationRequest } from "./photo-generation";
import { recipeDraft } from "./plan";

export type Target = { readonly recipe: Recipe } | { readonly item: string; readonly name: string };
export const attach =
  (id: string) =>
  (target: Target): Intent =>
    "recipe" in target
      ? { kind: "recipe", recipe: target.recipe.recipe, base: target.recipe.base, photo: id }
      : { kind: "set", item: target.item, unit: "", amount: null, photoOnly: true, itemPhoto: id };

export const requestFor = (membership: string) => (target: Target) =>
  "recipe" in target
    ? generationRequest(membership)(recipeDraft(target.recipe))
    : itemGenerationRequest(membership)(target.name);
