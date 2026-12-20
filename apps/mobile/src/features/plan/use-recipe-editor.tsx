import * as Effect from "effect/Effect";
import { useRef, useState } from "react";
import { type UnitSource, unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Recipe } from "../core";
import { useItemAliases } from "../enrichment/hooks";
import { freshId } from "../ids";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { useAutosave } from "../use-autosave";
import { type RecipeDraft, recipeChanges, recipeDraft, recipeIntent, withNewUnits } from "./plan";
import { makeRecipeAutosaver, recipeBaseline } from "./recipe-autosave";

interface SaveInput {
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly units: UnitSource;
}

/** Explicit create flow for a new recipe. */
export function useRecipeCreate({
  draft,
  onSaved,
}: {
  readonly draft: RecipeDraft;
  readonly onSaved: () => void;
}) {
  const { list } = useHousehold();
  const aliases = useItemAliases(list.catalog);
  const [pending, setPending] = useState<boolean>(false);
  const [error, setError] = useState("");
  const save = () =>
    saveDraft(
      {
        draft,
        catalog: list.catalog,
        aliases,
        units: unitOptionsOf(list.units),
      },
      { busy: pending, setPending, setError, onSaved },
    );
  return { save, error, pending };
}

/** How an edit waits: a pause or the field losing focus. */
type EditTiming = "blur";

export type RecipeUpdate = (
  change: (draft: RecipeDraft) => RecipeDraft,
  timing?: EditTiming,
) => void;

/**
 * Debounced autosave for an existing recipe, closing with `onClose` after flushing. New typed ingredients save after leaving the field or closing.
 */
export function useRecipeAutosave({
  recipe,
  onClose,
}: {
  readonly recipe: Recipe;
  readonly onClose: () => void;
}) {
  const { membership, list } = useHousehold();
  const aliases = useItemAliases(list.catalog);
  const aliasesRef = useRef(aliases);
  aliasesRef.current = aliases;
  const { draft, draftRef, apply, onPersisted } = useRecipeDraftState(recipe);
  const autosave = useAutosave((mounted) =>
    buildRecipeAutosaver({ recipe, membership, aliasesRef, draftRef, onPersisted, mounted }),
  );
  const update: RecipeUpdate = (change, timing) => {
    const before = draftRef.current;
    if (apply(change) !== before) autosave.schedule(timing);
  };
  return {
    draft,
    error: autosave.error,
    update,
    finishField: () => autosave.schedule(),
    close: () => {
      autosave.flush();
      onClose();
    },
  };
}

function useRecipeDraftState(recipe: Recipe) {
  const [draft, setDraft] = useState<RecipeDraft>(() => recipeDraft(recipe));
  const draftRef = useRef(draft);
  const apply = (update: (current: RecipeDraft) => RecipeDraft) => {
    const next = update(draftRef.current);
    draftRef.current = next;
    setDraft(next);
    return next;
  };
  const onPersisted = useRef(apply);
  onPersisted.current = apply;
  return { draft, draftRef, apply, onPersisted };
}

function buildRecipeAutosaver(input: {
  readonly recipe: Recipe;
  readonly membership: string;
  readonly aliasesRef: { readonly current: ReadonlyMap<string, readonly string[]> };
  readonly draftRef: { readonly current: RecipeDraft };
  readonly onPersisted: { readonly current: (bind: (draft: RecipeDraft) => RecipeDraft) => void };
  readonly mounted: () => boolean;
}) {
  const { recipe, draftRef, onPersisted, mounted } = input;
  return makeRecipeAutosaver({
    membership: input.membership,
    recipeId: recipe.recipe,
    initialBaseline: recipeBaseline(recipe),
    draft: () => draftRef.current,
    aliases: () => input.aliasesRef.current,
    id: freshId,
    snapshot: host.snapshot,
    record: host.record,
    onItemsPersisted: (bind) => {
      if (mounted()) onPersisted.current(bind);
    },
  });
}

function saveDraft(
  input: SaveInput,
  state: {
    readonly busy: boolean;
    readonly setPending: (value: boolean) => void;
    readonly setError: (error: string) => void;
    readonly onSaved: () => void;
  },
) {
  if (state.busy) return;
  const result = recipeIntent({ ...input, recipe: undefined, id: freshId });
  if (!result.ok) return state.setError(result.error);
  state.setPending(true);
  fork(
    record(input).pipe(
      Effect.match({
        onSuccess: state.onSaved,
        onFailure: () => {
          state.setPending(false);
          state.setError(t("Recept se nepodařilo uložit.", "Не вдалося зберегти рецепт."));
        },
      }),
    ),
  );
}

const record = Effect.fn("recipe.save")(function* (input: SaveInput) {
  const result = withNewUnits(input.units)(
    recipeChanges(recipeIntent({ ...input, recipe: undefined, id: freshId })),
  );
  const edits = result.ok ? result.value : [];
  yield* Effect.forEach(edits, host.record, { discard: true, concurrency: 1 });
});
