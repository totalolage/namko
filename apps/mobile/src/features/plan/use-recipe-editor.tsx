import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import { router } from "expo-router";
import { useContext, useRef, useState } from "react";
import { unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent, Recipe } from "../core";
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
import {
  clearItemPhoto,
  queuedPhotos,
  type RecipeDraft,
  recipeChanges,
  recipeDraft,
  recipeIntent,
  withItemPhoto,
  withNewUnits,
} from "./plan";
import { clearPersistedPhotos, makeRecipeAutosaver, recipeBaseline } from "./recipe-autosave";
import type { createPhotoCache } from "./stored-photo";
import { usePersistPhoto, usePhotoChoice } from "./use-photo-choice";
import { PhotoCache } from "./use-stored-photo";

interface SaveInput {
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly units: readonly string[];
  readonly photo: Photo | undefined;
  readonly remember: (id: string, photo: Photo) => void;
}

/** Explicit create flow for a new recipe; stages cover and new-item photos until saved. */
export function useRecipeCreate({ draft }: { readonly draft: RecipeDraft }) {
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
        units: unitNames(list.units),
        photo,
        remember: rememberIn(cache),
      },
      { busy, setPending, setError },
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
  return { save, error, saving: pending, pending: busy, picker };
}

/** Debounced autosave flow for an existing recipe; cover photos still persist immediately. */
export function useRecipeAutosave(recipe: Recipe) {
  const { membership } = useHousehold();
  const cache = useContext(PhotoCache);
  const { draft, draftRef, apply, onPersisted } = useRecipeDraftState(recipe);
  const autosave = useAutosave((mounted) =>
    buildRecipeAutosaver(recipe, membership, cache, draftRef, onPersisted, mounted),
  );
  const picker = useExistingRecipePhoto(recipe, draft, membership);
  return {
    draft,
    error: autosave.error,
    picker,
    edit: (next: RecipeDraft, timing?: "blur") => {
      apply(() => next);
      autosave.schedule(timing);
    },
    finishField: () => autosave.schedule(),
    stagePhoto: (index: number, name: string, photo: Photo) =>
      applyPhotoStage(draftRef, apply, { index, name, photo }, autosave.schedule),
    clearPhoto: (index: number) => apply(clearItemPhoto(index)),
    close: () => closeEditor(autosave.flush),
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
  const onPersisted = useRef((persisted: ReadonlyMap<number, Photo>) =>
    apply(clearPersistedPhotos(persisted)),
  );
  onPersisted.current = (persisted) => apply(clearPersistedPhotos(persisted));
  return { draft, draftRef, apply, onPersisted };
}

function applyPhotoStage(
  draftRef: { readonly current: RecipeDraft },
  apply: (update: (current: RecipeDraft) => RecipeDraft) => RecipeDraft,
  change: { readonly index: number; readonly name: string; readonly photo: Photo },
  schedule: (timing: "photo") => void,
) {
  const before = draftRef.current;
  if (apply(withItemPhoto(change)) !== before) schedule("photo");
}

function closeEditor(flush: () => void) {
  flush();
  router.back();
}

function buildRecipeAutosaver(
  recipe: Recipe,
  membership: string,
  cache: ReturnType<typeof createPhotoCache>,
  draftRef: { readonly current: RecipeDraft },
  onPersisted: { readonly current: (persisted: ReadonlyMap<number, Photo>) => void },
  mounted: () => boolean,
) {
  return makeRecipeAutosaver({
    membership,
    recipeId: recipe.recipe,
    initialBaseline: recipeBaseline(recipe),
    draft: () => draftRef.current,
    id: freshId,
    snapshot: host.snapshot,
    photo: host.photo,
    record: host.record,
    remember: rememberIn(cache),
    onPhotosPersisted: (persisted) => {
      if (mounted()) onPersisted.current(persisted);
    },
  });
}

function useExistingRecipePhoto(recipe: Recipe, draft: RecipeDraft, membership: string) {
  const persist = usePersistPhoto();
  const choice = usePhotoChoice({
    request: () => generationRequest(membership)(draft),
    onPhoto: Fn.constVoid,
    deliver: recipeDeliver(recipe, membership, persist),
  });
  const { current, photo } = recipeEditorPhoto({ recipe, staged: undefined });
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

function rememberIn(cache: ReturnType<typeof createPhotoCache>) {
  return (id: string, queued: Photo) =>
    cache.remember(id, { kind: "ready", uri: photoUri(queued) });
}

function recipeDeliver(
  recipe: Recipe,
  membership: string,
  persist: ReturnType<typeof usePersistPhoto>,
) {
  const owner = ownerOfTarget({ recipe });
  return (chosen: Photo) =>
    ({
      kind: "persist",
      run: persist({ membership, owner, photo: chosen }),
    }) as const;
}

function saveDraft(
  input: SaveInput,
  state: {
    readonly busy: boolean;
    readonly setPending: (value: boolean) => void;
    readonly setError: (error: string) => void;
  },
) {
  if (state.busy) return;
  // Checks the draft before any photo is queued; ids only fill in which lines carry one.
  const pending = new Map(Arr.map(queuedPhotos(input.draft), (index) => [index, ""] as const));
  const result = recipeIntent({ ...input, recipe: undefined, id: freshId, photos: pending });
  if (!result.ok) return state.setError(result.error);
  state.setPending(true);
  fork(
    record(input).pipe(
      Effect.match({
        onSuccess: () => router.back(),
        onFailure: () => {
          state.setPending(false);
          state.setError(t("Recept se nepodařilo uložit.", "Не вдалося зберегти рецепт."));
        },
      }),
    ),
  );
}

/** Queues staged photos for newly created entities, then records the edits naming them. */
const record = Effect.fn("recipe.save")(function* (input: SaveInput) {
  const photos = yield* queueLinePhotos(input.draft, input.remember);
  const result = withNewUnits(input.units)(
    recipeChanges(recipeIntent({ ...input, recipe: undefined, id: freshId, photos })),
  );
  const edits = result.ok ? result.value : [];
  if (input.photo === undefined) return yield* recordAll(edits);
  const id = yield* queueRemembered(input.photo, input.remember);
  yield* recordAll(withPhoto({ id, recipe: undefined, edits }));
});

const queueLinePhotos = Effect.fn("recipe.queueLines")(function* (
  draft: RecipeDraft,
  remember: (id: string, photo: Photo) => void,
) {
  const lines = queuedPhotos(draft);
  const ids = yield* Effect.forEach(
    lines,
    (index) => {
      const line = draft.ingredients[index]?.photo;
      return line === undefined ? Effect.succeed("") : queueRemembered(line, remember);
    },
    { concurrency: 1 },
  );
  return new Map(Arr.zip(lines, ids));
});

const queueRemembered = Effect.fn("recipe.queuePhoto")(function* (
  photo: Photo,
  remember: (id: string, photo: Photo) => void,
) {
  const id = yield* host.photo(photo);
  remember(id, photo);
  return id;
});

const recordAll = (edits: readonly Intent[]) =>
  Effect.forEach(edits, host.record, { discard: true, concurrency: 1 });
