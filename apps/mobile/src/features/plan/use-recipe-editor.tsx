import * as Effect from "effect/Effect";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Button } from "../../ui/button";
import type { Intent, Recipe } from "../core";
import { freshId } from "../ids";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { selectedPhoto, withPhoto } from "./photo";
import { type RecipeDraft, recipeChanges, recipeIntent } from "./plan";

type Photo = NonNullable<ReturnType<typeof selectedPhoto>>;
const invalid = () =>
  t(
    "Vyberte fotku JPG, PNG, WebP nebo HEIC do 10 MB.",
    "Виберіть фото JPG, PNG, WebP або HEIC до 10 МБ.",
  );
function select(setPhoto: (photo: Photo) => void, fail: (message: string) => void) {
  ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], base64: true, quality: 0.85 })
    .then((result) => {
      if (result.canceled) return;
      const asset = result.assets[0];
      const photo = asset === undefined ? undefined : selectedPhoto(asset);
      if (photo === undefined) return fail(invalid());
      setPhoto(photo);
      fail("");
    })
    .catch(() => fail(invalid()));
}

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
  const { list } = useHousehold();
  const [photo, setPhoto] = useState<Photo>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const save = () =>
    saveDraft({ recipe, draft, catalog: list.catalog, photo }, setPending, setError);
  const picker = (
    <Button
      disabled={pending}
      label={
        photo === undefined
          ? t("Vybrat fotku", "Вибрати фото")
          : t("Změnit vybranou fotku", "Змінити вибране фото")
      }
      variant="plain"
      onPress={() => select(setPhoto, setError)}
    />
  );
  return { save, error, pending, picker };
}
