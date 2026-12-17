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
  const queued = queuedPhotos(draft);
  const ids = yield* Effect.forEach(queued, (line) => host.photo(line.photo), {
    concurrency: 1,
  });
  const photos = new Map(
    Arr.zip(
      Arr.map(queued, ({ item }) => item),
      ids,
    ),
  );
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
) {
  // Checks the draft before any photo is queued; ids only fill in which items carry one.
  const pending = new Map(Arr.map(queuedPhotos(input.draft), ({ item }) => [item, ""] as const));
  const result = recipeIntent({ ...input, id: freshId, photos: pending });
  if (!result.ok) return setError(result.error);
  setPending(true);
  fork(
    record(input).pipe(
      Effect.match({
        onSuccess: () => router.back(),
        onFailure: () => {
          setPending(false);
          setError(t("Recept se nepodařilo uložit.", "Не вдалося зберегти рецепт."));
        },
      }),
    ),
  );
}

export function useRecipeEditor({
  recipe,
  draft,
}: {
  readonly recipe: Recipe | undefined;
  readonly draft: RecipeDraft;
}) {
  const { list, membership } = useHousehold();
  const [photo, setPhoto] = useState<Photo>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const choice = usePhotoChoice({
    request: () => generationRequest(membership)(draft),
    onPhoto: setPhoto,
  });
  const save = () =>
    saveDraft(
      { recipe, draft, catalog: list.catalog, units: unitNames(list.units), photo },
      setPending,
      setError,
    );
  const picker = (
    <PhotoField
      choice={choice}
      current={recipe?.photo ?? ""}
      disabled={pending}
      labels={recipePhotoLabels()}
      photo={photo}
    />
  );
  return { save, error, pending: photoBusy(choice.step) ? true : pending, picker };
}
