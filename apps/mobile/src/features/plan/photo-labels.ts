import * as Str from "effect/String";
import { t } from "../../locale";

/** What a photo tile announces before and after a photo is chosen. */
export interface PhotoLabels {
  readonly add: string;
  readonly change: string;
}

export const recipePhotoLabels = (): PhotoLabels => ({
  add: t("Přidat fotku receptu", "Додати фото рецепта"),
  change: t("Změnit fotku receptu", "Змінити фото рецепта"),
});

/** How an ingredient's or shopping item's photo tile announces itself, by the item's name. */
export const itemPhotoLabels = (name: string): PhotoLabels => {
  const shown = Str.trim(name);
  if (shown === "")
    return {
      add: t("Přidat fotku suroviny", "Додати фото інгредієнта"),
      change: t("Změnit fotku suroviny", "Змінити фото інгредієнта"),
    };
  return {
    add: t(`Přidat fotku: ${shown}`, `Додати фото: ${shown}`),
    change: t(`Změnit fotku: ${shown}`, `Змінити фото: ${shown}`),
  };
};

/** A tile with a photo offers to change it; an empty one offers to add one. */
export const tileLabel = (tile: { readonly labels: PhotoLabels; readonly hasPhoto: boolean }) =>
  tile.hasPhoto ? tile.labels.change : tile.labels.add;

export const holdHint = () => t("Podržením přidáte fotku", "Утримуйте, щоб додати фото");
