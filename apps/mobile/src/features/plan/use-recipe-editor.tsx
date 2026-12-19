import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import { useContext, useRef, useState } from "react";
import { type UnitSource, unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Ingredient, Intent, Recipe } from "../core";
import { useItemAliases } from "../enrichment/hooks";
import { freshId } from "../ids";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { useAutosave } from "../use-autosave";
import { type Photo, photoUri, withPhoto } from "./photo";
import { photoBusy } from "./photo-choice";
import { PhotoField } from "./photo-field";
import { generationRequest } from "./photo-generation";
import { recipePhotoLabels } from "./photo-labels";
import { ownerOfTarget, recipeEditorPhoto } from "./photo-target";
import { type RecipeDraft, recipeChanges, recipeDraft, recipeIntent, withNewUnits } from "./plan";
import { bindPersistedItems, makeRecipeAutosaver, recipeBaseline } from "./recipe-autosave";
import type { createPhotoCache } from "./stored-photo";
import { usePersistPhoto, usePhotoChoice } from "./use-photo-choice";
import { PhotoCache } from "./use-stored-photo";

type Remember = (id: string, photo: Photo) => void;

interface SaveInput {
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly units: UnitSource;
  readonly photo: Photo | undefined;
  readonly remember: Remember;
}

/** Explicit create flow for a new recipe; stages its cover until saved. */
export function useRecipeCreate({
  draft,
  onSaved,
}: {
  readonly draft: RecipeDraft;
  readonly onSaved: () => void;
}) {
  const { list, membership } = useHousehold();
  const aliases = useItemAliases(list.catalog);
  const cache = useContext(PhotoCache);
  const [staged, setPhoto] = useState<Photo>();
  const [pending, setPending] = useState<boolean>(false);
  const [error, setError] = useState("");
  const choice = usePhotoChoice({
    request: () => generationRequest(membership)(draft),
    onPhoto: setPhoto,
  });
  const { current, photo } = recipeEditorPhoto({ recipe: undefined, staged });
  const busy = pending || photoBusy(choice.step);
  const save = () =>
    saveDraft(
      {
        draft,
        catalog: list.catalog,
        aliases,
        units: unitOptionsOf(list.units),
        photo,
        remember: rememberIn(cache),
      },
      { busy, setPending, setError, onSaved },
    );
  const picker = (
    <PhotoField
      choice={choice}
      current={current}
      disabled={pending}
      labels={recipePhotoLabels()}
      photo={photo}
    />
  );
  return { save, error, pending: busy, picker };
}

/** How an edit waits: a pause or the field losing focus. */
type EditTiming = "blur";

export type RecipeUpdate = (
  change: (draft: RecipeDraft) => RecipeDraft,
  timing?: EditTiming,
) => void;

/**
 * Debounced autosave for an existing recipe, closing with `onClose` after flushing. The cover
 * photo persists immediately; new typed ingredients save after leaving the field or closing.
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
  const onPersisted = useRef((saved: readonly Ingredient[]) => apply(bindPersistedItems(saved)));
  onPersisted.current = (saved) => apply(bindPersistedItems(saved));
  return { draft, draftRef, apply, onPersisted };
}

function buildRecipeAutosaver(input: {
  readonly recipe: Recipe;
  readonly membership: string;
  readonly aliasesRef: { readonly current: ReadonlyMap<string, readonly string[]> };
  readonly draftRef: { readonly current: RecipeDraft };
  readonly onPersisted: { readonly current: (saved: readonly Ingredient[]) => void };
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
    onItemsPersisted: (saved) => {
      if (mounted()) onPersisted.current(saved);
    },
  });
}

/** The cover choices of an existing recipe; a finished photo saves at once. */
export function useExistingRecipePhoto(props: {
  readonly recipe: Recipe;
  readonly draft: RecipeDraft;
}) {
  const { membership } = useHousehold();
  const persist = usePersistPhoto();
  const owner = ownerOfTarget({ recipe: props.recipe });
  const choice = usePhotoChoice({
    request: () => generationRequest(membership)(props.draft),
    onPhoto: Fn.constVoid,
    deliver: (chosen: Photo) =>
      ({ kind: "persist", run: persist({ membership, owner, photo: chosen }) }) as const,
  });
  const { current, photo } = recipeEditorPhoto({ recipe: props.recipe, staged: undefined });
  return (
    <PhotoField
      choice={choice}
      current={current}
      disabled={false}
      labels={recipePhotoLabels()}
      photo={photo}
    />
  );
}

function rememberIn(cache: ReturnType<typeof createPhotoCache>): Remember {
  return (id, queued) => cache.remember(id, { kind: "ready", uri: photoUri(queued) });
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

/** Queues the cover photo locally, then records the recipe edits, so saves work offline. */
const record = Effect.fn("recipe.save")(function* (input: SaveInput) {
  const result = withNewUnits(input.units)(
    recipeChanges(recipeIntent({ ...input, recipe: undefined, id: freshId })),
  );
  const edits = result.ok ? result.value : [];
  if (input.photo === undefined) return yield* recordAll(edits);
  const id = yield* queueRemembered(input.photo, input.remember);
  yield* recordAll(withPhoto({ id, recipe: undefined, edits }));
});

const queueRemembered = Effect.fn("recipe.queuePhoto")(function* (
  photo: Photo,
  remember: Remember,
) {
  const id = yield* host.photo(photo);
  remember(id, photo);
  return id;
});

const recordAll = (edits: readonly Intent[]) =>
  Effect.forEach(edits, host.record, { discard: true, concurrency: 1 });
