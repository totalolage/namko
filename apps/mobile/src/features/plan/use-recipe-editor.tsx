import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import { useContext, useRef, useState } from "react";
import { type UnitSource, unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent, Recipe } from "../core";
import { freshId } from "../ids";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { useAutosave } from "../use-autosave";
import type { FreshItem } from "./new-ingredient";
import { type Photo, photoUri, withPhoto } from "./photo";
import { photoBusy } from "./photo-choice";
import { PhotoField } from "./photo-field";
import { generationRequest } from "./photo-generation";
import { recipePhotoLabels } from "./photo-labels";
import { ownerOfTarget, recipeEditorPhoto } from "./photo-target";
import {
  queuedPhotos,
  type RecipeDraft,
  recipeChanges,
  recipeDraft,
  recipeIntent,
  withNewUnits,
} from "./plan";
import { clearPersistedFresh, makeRecipeAutosaver, recipeBaseline } from "./recipe-autosave";
import type { createPhotoCache } from "./stored-photo";
import { usePersistPhoto, usePhotoChoice } from "./use-photo-choice";
import { PhotoCache } from "./use-stored-photo";

type Remember = (id: string, photo: Photo) => void;

interface SaveInput {
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly units: UnitSource;
  readonly photo: Photo | undefined;
  readonly remember: Remember;
}

/** Explicit create flow for a new recipe; stages its cover and created items until saved. */
export function useRecipeCreate({
  draft,
  onSaved,
}: {
  readonly draft: RecipeDraft;
  readonly onSaved: () => void;
}) {
  const { list, membership } = useHousehold();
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

/** How an edit waits: a pause, the field losing focus, or a photo finishing. */
type EditTiming = "blur" | "photo";

export type RecipeUpdate = (
  change: (draft: RecipeDraft) => RecipeDraft,
  timing?: EditTiming,
) => void;

/**
 * Debounced autosave for an existing recipe, closing with `onClose` after flushing. The cover
 * photo persists immediately; items created in the editor reach the household with the recipe.
 */
export function useRecipeAutosave({
  recipe,
  onClose,
}: {
  readonly recipe: Recipe;
  readonly onClose: () => void;
}) {
  const { membership } = useHousehold();
  const cache = useContext(PhotoCache);
  const { draft, draftRef, apply, onPersisted } = useRecipeDraftState(recipe);
  const autosave = useAutosave((mounted) =>
    buildRecipeAutosaver({ recipe, membership, cache, draftRef, onPersisted, mounted }),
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
  const onPersisted = useRef((persisted: ReadonlySet<FreshItem>) =>
    apply(clearPersistedFresh(persisted)),
  );
  onPersisted.current = (persisted) => apply(clearPersistedFresh(persisted));
  return { draft, draftRef, apply, onPersisted };
}

function buildRecipeAutosaver(input: {
  readonly recipe: Recipe;
  readonly membership: string;
  readonly cache: ReturnType<typeof createPhotoCache>;
  readonly draftRef: { readonly current: RecipeDraft };
  readonly onPersisted: { readonly current: (persisted: ReadonlySet<FreshItem>) => void };
  readonly mounted: () => boolean;
}) {
  const { recipe, draftRef, onPersisted, mounted } = input;
  return makeRecipeAutosaver({
    membership: input.membership,
    recipeId: recipe.recipe,
    initialBaseline: recipeBaseline(recipe),
    draft: () => draftRef.current,
    id: freshId,
    snapshot: host.snapshot,
    photo: host.photo,
    record: host.record,
    remember: rememberIn(input.cache),
    onFreshPersisted: (persisted) => {
      if (mounted()) onPersisted.current(persisted);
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
  // Checks the draft before any photo is queued; ids only fill in which items carry one.
  const pending = new Map(Arr.map(queuedPhotos(input.draft), ({ item }) => [item, ""] as const));
  const result = recipeIntent({ ...input, recipe: undefined, id: freshId, photos: pending });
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

/** Queues every new photo locally, then records the edits naming them, so saves work offline. */
const record = Effect.fn("recipe.save")(function* (input: SaveInput) {
  const queued = queuedPhotos(input.draft);
  const ids = yield* Effect.forEach(queued, (line) => queueRemembered(line.photo, input.remember), {
    concurrency: 1,
  });
  const photos = new Map(
    Arr.zip(
      Arr.map(queued, ({ item }) => item),
      ids,
    ),
  );
  const result = withNewUnits(input.units)(
    recipeChanges(recipeIntent({ ...input, recipe: undefined, id: freshId, photos })),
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
