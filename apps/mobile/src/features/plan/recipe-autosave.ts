import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { type UnitSource, unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import type { AutosaveOutcome } from "../autosave";
import { type ClientState, type Ingredient, type Intent, project, type Recipe } from "../core";
import type { FreshItem } from "./new-ingredient";
import type { Photo } from "./photo";
import {
  queuedPhotos,
  type RecipeDraft,
  recipeDraft,
  recipeIntent,
  sameIngredients,
  withNewUnits,
} from "./plan";

type RecipeIntent = Extract<Intent, { kind: "recipe" }>;
type IntentIngredient = NonNullable<RecipeIntent["ingredients"]>[number];

/** Tracks what this editor opened from or last saved, per independently mergeable field. */
export interface RecipeBaseline {
  readonly name: string;
  readonly nameBase: string;
  readonly ingredients: readonly Ingredient[];
  readonly ingredientsBase: string;
}

export interface RecipeEditPlan {
  readonly intents: readonly Intent[];
  readonly changedName: string | undefined;
  readonly changedIngredients: readonly Ingredient[] | undefined;
}

export interface RecipeAutosavePorts<E, R> {
  readonly membership: string;
  readonly recipeId: string;
  readonly initialBaseline: RecipeBaseline;
  readonly draft: () => RecipeDraft;
  readonly id: () => string;
  readonly snapshot: () => { readonly client: Pick<ClientState, "membership" | "operations"> };
  readonly photo: (photo: Photo) => Effect.Effect<string, E, R>;
  readonly record: (intent: Intent) => Effect.Effect<void, E, R>;
  readonly remember: (id: string, photo: Photo) => void;
  /** The created items a save introduced, to drop from the draft. */
  readonly onFreshPersisted?: (persisted: ReadonlySet<FreshItem>) => void;
}

export const recipeBaseline = (recipe: Recipe): RecipeBaseline => ({
  name: recipe.name,
  nameBase: recipe.base,
  ingredients: recipe.ingredients,
  ingredientsBase: recipe.base,
});

/**
 * Drops the exact created items a save introduced to the household; their rows now name a
 * household item. A newer replacement staged meanwhile is a different object and stays.
 */
export const clearPersistedFresh =
  (persisted: ReadonlySet<FreshItem>) =>
  (draft: RecipeDraft): RecipeDraft => {
    if (persisted.size === 0 || draft.fresh === undefined) return draft;
    const fresh = Arr.filter(draft.fresh, (f) => !persisted.has(f));
    return fresh.length === draft.fresh.length ? draft : { ...draft, fresh };
  };

/** Creates a single-attempt autosaver for an existing recipe with baseline tracking. */
export function makeRecipeAutosaver<E, R>(ports: RecipeAutosavePorts<E, R>) {
  const state = { baseline: ports.initialBaseline };
  const run = Effect.fn("recipe.autosave")(function* (): Effect.fn.Return<
    AutosaveOutcome,
    never,
    R
  > {
    const draft = ports.draft();
    const checked = precheckRecipe(ports, state.baseline, draft);
    if (checked?.kind === "noop") return checked;
    const valid = checked === undefined ? draft : validRecipeFields(draft, state.baseline);
    if (checked !== undefined && precheckRecipe(ports, state.baseline, valid) !== undefined)
      return checked;
    return yield* commitRecipe(ports, state, valid).pipe(
      Effect.map((result) => checked ?? result),
      Effect.orElseSucceed(
        () =>
          ({
            kind: "failed",
            error: t("Recept se nepodařilo uložit.", "Не вдалося зберегти рецепт."),
          }) as const,
      ),
    );
  });
  return Effect.suspend(run);
}

function validRecipeFields(draft: RecipeDraft, baseline: RecipeBaseline): RecipeDraft {
  return Str.trim(draft.name) === ""
    ? { ...draft, name: baseline.name }
    : { ...recipeDraft(baseline), name: draft.name };
}

function precheckRecipe<E, R>(
  ports: RecipeAutosavePorts<E, R>,
  baseline: RecipeBaseline,
  draft: RecipeDraft,
): AutosaveOutcome | undefined {
  const client = ports.snapshot().client;
  if (client.membership !== ports.membership) return { kind: "noop" };
  const { list, current } = findRecipe(client.operations, ports.recipeId);
  if (Option.isNone(current)) return { kind: "noop" };
  const precheck = recipeEditPlan({
    current: current.value,
    baseline,
    draft,
    catalog: list.catalog,
    units: unitOptionsOf(list.units),
    id: placeholderIds(),
    photos: placeholderPhotos(draft),
  });
  if (!precheck.ok) return { kind: "invalid", error: precheck.error };
  return precheck.value.intents.length === 0 ? { kind: "noop" } : undefined;
}

function commitRecipe<E, R>(
  ports: RecipeAutosavePorts<E, R>,
  state: { baseline: RecipeBaseline },
  draft: RecipeDraft,
) {
  return Effect.gen(function* () {
    const before = findRecipe(ports.snapshot().client.operations, ports.recipeId).list.catalog;
    const queued = yield* queueStagedPhotos(draft, before, ports);
    const latest = ports.snapshot().client;
    if (latest.membership !== ports.membership) return { kind: "noop" } as const;
    const { list, current } = findRecipe(latest.operations, ports.recipeId);
    if (Option.isNone(current)) return { kind: "noop" } as const;
    const plan = recipeEditPlan({
      current: current.value,
      baseline: state.baseline,
      draft,
      catalog: list.catalog,
      units: unitOptionsOf(list.units),
      id: ports.id,
      photos: queued.ids,
    });
    if (!plan.ok) return { kind: "invalid", error: plan.error } as const;
    if (plan.value.intents.length === 0) return { kind: "noop" } as const;
    yield* Effect.forEach(plan.value.intents, ports.record, { discard: true, concurrency: 1 });
    finishCommit(ports, state, plan.value, current.value.base, introducedFresh(draft, plan.value));
    return { kind: "saved" } as const;
  });
}

function finishCommit<E, R>(
  ports: RecipeAutosavePorts<E, R>,
  state: { baseline: RecipeBaseline },
  plan: RecipeEditPlan,
  fallbackBase: string,
  introduced: ReadonlySet<FreshItem>,
) {
  const after = findRecipe(ports.snapshot().client.operations, ports.recipeId).current;
  const afterBase = Option.isSome(after) ? after.value.base : fallbackBase;
  state.baseline = advanceRecipeBaseline(state.baseline, plan, afterBase);
  if (introduced.size > 0) ports.onFreshPersisted?.(introduced);
}

/** Created items whose lines the save recorded, so they now exist in the household. */
const introducedFresh = (draft: RecipeDraft, plan: RecipeEditPlan): ReadonlySet<FreshItem> => {
  const saved = new Set(Arr.map(plan.changedIngredients ?? [], (line) => line.item));
  return new Set(Arr.filter(draft.fresh ?? [], (f) => saved.has(f.item)));
};

/**
 * Computes edit intents for an existing recipe against its latest state and this editor's
 * baseline. Untouched fields preserve concurrent edits; competing edits keep their original base.
 */
export function recipeEditPlan(input: {
  readonly current: Recipe;
  readonly baseline: RecipeBaseline;
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly units: UnitSource;
  readonly id: () => string;
  readonly photos?: ReadonlyMap<string, string>;
}):
  | { readonly ok: true; readonly value: RecipeEditPlan }
  | { readonly ok: false; readonly error: string } {
  // Only the explicit remove action deletes a saved row. An empty search is unfinished.
  if (
    Arr.some(
      input.draft.ingredients,
      (line) => line.replacing === true && line.item === undefined && Str.trim(line.name) === "",
    )
  )
    return { ok: false, error: t("Vyberte surovinu.", "Виберіть інгредієнт.") };
  const seenRecipe: Recipe = {
    ...input.current,
    name: input.baseline.name,
    ingredients: [...input.baseline.ingredients],
  };
  const checked = recipeIntent({
    recipe: seenRecipe,
    draft: input.draft,
    catalog: input.catalog,
    id: input.id,
    photos: input.photos ?? new Map<string, string>(),
    units: input.units,
  });
  if (!checked.ok) return checked;
  if (Option.isNone(checked.value)) {
    return {
      ok: true,
      value: { intents: [], changedName: undefined, changedIngredients: undefined },
    };
  }
  const intent = checked.value.value;
  const nameBase =
    input.current.name === input.baseline.name ? input.current.base : input.baseline.nameBase;
  const ingredientsBase = sameIngredients(input.current.ingredients)(input.baseline.ingredients)
    ? input.current.base
    : input.baseline.ingredientsBase;
  const recipeIntents = splitBases(intent, nameBase, ingredientsBase);
  const withUnits = withNewUnits(input.units)({ ok: true, value: recipeIntents });
  return {
    ok: true,
    value: {
      intents: withUnits.ok ? withUnits.value : recipeIntents,
      changedName: intent.name,
      changedIngredients:
        intent.ingredients === undefined ? undefined : Arr.map(intent.ingredients, toIngredient),
    },
  };
}

function advanceRecipeBaseline(
  baseline: RecipeBaseline,
  plan: RecipeEditPlan,
  afterBase: string,
): RecipeBaseline {
  return {
    name: plan.changedName ?? baseline.name,
    nameBase: plan.changedName !== undefined ? afterBase : baseline.nameBase,
    ingredients: plan.changedIngredients ?? baseline.ingredients,
    ingredientsBase: plan.changedIngredients !== undefined ? afterBase : baseline.ingredientsBase,
  };
}

function splitBases(
  intent: RecipeIntent,
  nameBase: string,
  ingredientsBase: string,
): readonly RecipeIntent[] {
  if (intent.name !== undefined && intent.ingredients !== undefined) {
    if (nameBase === ingredientsBase) return [{ ...intent, base: nameBase }];
    return [
      { kind: "recipe", recipe: intent.recipe, base: nameBase, name: intent.name },
      {
        kind: "recipe",
        recipe: intent.recipe,
        base: ingredientsBase,
        ingredients: intent.ingredients,
      },
    ];
  }
  const base = intent.name !== undefined ? nameBase : ingredientsBase;
  return [{ ...intent, base }];
}

function toIngredient(line: IntentIngredient): Ingredient {
  const base: Ingredient = {
    item: line.item,
    name: line.name,
    amount: line.amount,
    unit: line.unit,
  };
  return line.toTaste === true ? { ...base, toTaste: true } : base;
}

function placeholderIds() {
  let temp = 0;
  return () => {
    temp += 1;
    return `~${temp}`;
  };
}

const placeholderPhotos = (draft: RecipeDraft) =>
  new Map(Arr.map(queuedPhotos(draft), ({ item }) => [item, ""] as const));

function findRecipe(operations: ClientState["operations"], recipeId: string) {
  const list = project(operations);
  const current = Arr.findFirst(list.recipes, (r) => r.recipe === recipeId);
  return { list, current };
}

/** Queues photos of created items not yet in the household; a saved item never queues again. */
function queueStagedPhotos<E, R>(
  draft: RecipeDraft,
  catalog: ReadonlyMap<string, string>,
  ports: Pick<RecipeAutosavePorts<E, R>, "photo" | "remember">,
) {
  const staged = Arr.filter(queuedPhotos(draft), ({ item }) => !catalog.has(item));
  return Effect.forEach(
    staged,
    ({ item, photo }) =>
      ports.photo(photo).pipe(
        Effect.tap((id) => Effect.sync(() => ports.remember(id, photo))),
        Effect.map((id) => [item, id] as const),
      ),
    { concurrency: 1 },
  ).pipe(Effect.map((entries) => ({ ids: new Map(entries) })));
}
