import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { useState } from "react";
import { unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent, Recipe } from "../core";
import { freshId } from "../ids";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { type Photo, withPhoto } from "./photo";
import { photoBusy } from "./photo-choice";
import { PhotoField } from "./photo-field";
import { generationRequest } from "./photo-generation";
import { recipePhotoLabels } from "./photo-labels";
import { queuedPhotos, type RecipeDraft, recipeChanges, recipeIntent, withNewUnits } from "./plan";
import { usePhotoChoice } from "./use-photo-choice";

interface SaveInput {
  readonly recipe: Recipe | undefined;
  readonly draft: RecipeDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly units: readonly string[];
  readonly photo: Photo | undefined;
}

const recordAll = (edits: readonly Intent[]) =>
  Effect.forEach(edits, host.record, { discard: true, concurrency: 1 });

/** Queues every new photo locally, then records the edits naming them, so saves work offline. */
const record = Effect.fn("recipe.save")(function* (input: SaveInput) {
  const { recipe, photo, draft } = input;
  const lines = queuedPhotos(draft);
  const ids = yield* Effect.forEach(
    lines,
    (index) => {
      const line = draft.ingredients[index]?.photo;
      return line === undefined ? Effect.succeed("") : host.photo(line);
    },
    { concurrency: 1 },
  );
  const photos = new Map(Arr.zip(lines, ids));
  const result = withNewUnits(input.units)(
    recipeChanges(recipeIntent({ ...input, id: freshId, photos })),
  );
  const edits = result.ok ? result.value : [];
  if (photo === undefined) return yield* recordAll(edits);
  const id = yield* host.photo(photo);
  yield* recordAll(withPhoto({ id, recipe, edits }));
});

function saveDraft(
  input: SaveInput,
  setPending: (value: boolean) => void,
  setError: (error: string) => void,
  onSuccess: () => void,
) {
  // Checks the draft before any photo is queued; ids only fill in which lines carry one.
  const pending = new Map(Arr.map(queuedPhotos(input.draft), (index) => [index, ""] as const));
  const result = recipeIntent({ ...input, id: freshId, photos: pending });
  if (!result.ok) return setError(result.error);
  setPending(true);
  fork(
    record(input).pipe(
      Effect.match({
        onSuccess,
        onFailure: () => {
          setPending(false);
          setError(t("Recept se nepodařilo uložit.", "Не вдалося зберегти рецепт."));
        },
      }),
    ),
  );
}

export function useRecipeSave(onSuccess: () => void) {
  const { list } = useHousehold();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const save = (input: Pick<SaveInput, "recipe" | "draft" | "photo">) =>
    saveDraft(
      { ...input, catalog: list.catalog, units: unitNames(list.units) },
      setPending,
      setError,
      onSuccess,
    );
  return { save, pending, error };
}

export function useRecipeEditor({
  recipe,
  draft,
}: {
  readonly recipe: Recipe | undefined;
  readonly draft: RecipeDraft;
}) {
  const { membership } = useHousehold();
  const [photo, setPhoto] = useState<Photo>();
  const { save: submit, pending, error } = useRecipeSave(router.back);
  const choice = usePhotoChoice({
    request: () => generationRequest(membership)(draft),
    onPhoto: setPhoto,
  });
  const save = () => submit({ recipe, draft, photo });
  const picker = (
    <PhotoField
      choice={choice}
      current={recipe?.photo ?? ""}
      disabled={pending}
      labels={recipePhotoLabels()}
      photo={photo}
    />
  );
  return { save, error, saving: pending, pending: photoBusy(choice.step) ? true : pending, picker };
}
