import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent, Recipe } from "../core";
import { freshId } from "../ids";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { type Photo, withPhoto } from "./photo";
import { photoBusy } from "./photo-choice";
import { PhotoField } from "./photo-field";
import { type RecipeDraft, recipeChanges, recipeIntent } from "./plan";
import { usePhotoChoice } from "./use-photo-choice";

const record = Effect.fn("recipe.save")(function* (input: {
  readonly recipe: Recipe | undefined;
  readonly photo: Photo | undefined;
  readonly edits: readonly Intent[];
}) {
  const { recipe, photo, edits } = input;
  if (photo === undefined)
    return yield* Effect.forEach(edits, host.record, { discard: true, concurrency: 1 });
  const id = yield* host.photo(photo);
  yield* Effect.forEach(withPhoto({ id, recipe, edits }), host.record, {
    discard: true,
    concurrency: 1,
  });
});

function saveDraft(
  input: {
    readonly recipe: Recipe | undefined;
    readonly draft: RecipeDraft;
    readonly catalog: ReadonlyMap<string, string>;
    readonly photo: Photo | undefined;
  },
  setPending: (value: boolean) => void,
  setError: (error: string) => void,
) {
  const result = recipeChanges(recipeIntent({ ...input, id: freshId }));
  if (!result.ok) return setError(result.error);
  setPending(true);
  fork(
    record({ ...input, edits: result.value }).pipe(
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
  const choice = usePhotoChoice({ membership, draft, onPhoto: setPhoto });
  const save = () =>
    saveDraft({ recipe, draft, catalog: list.catalog, photo }, setPending, setError);
  const picker = (
    <PhotoField choice={choice} current={recipe?.photo ?? ""} disabled={pending} photo={photo} />
  );
  return { save, error, pending: photoBusy(choice.step) ? true : pending, picker };
}
