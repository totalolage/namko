import * as Str from "effect/String";
import { t } from "../../locale";
import type { SymbolName } from "../../ui/art";
import type { PhotoStep } from "./photo-choice";

/** What a photo tile announces before and after a photo is chosen. */
export interface PhotoLabels {
  readonly add: string;
  readonly change: string;
}

export interface PhotoAction {
  readonly key: "take" | "upload" | "askGenerate";
  readonly icon: Extract<SymbolName, "camera" | "gallery" | "sparkles">;
  readonly label: string;
}

/** The shared take, upload and generate actions shown in the photo drawer. */
export const photoActions = (): readonly PhotoAction[] => [
  { key: "take", icon: "camera", label: t("Vyfotit", "Сфотографувати") },
  { key: "upload", icon: "gallery", label: t("Nahrát obrázek", "Завантажити зображення") },
  { key: "askGenerate", icon: "sparkles", label: t("Vygenerovat obrázek", "Створити зображення") },
];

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

/** The title over the choices, or over the generation consent once it is asked for. */
export const choiceTitle = ({
  step,
  title,
}: {
  readonly step: PhotoStep;
  readonly title: string;
}) => (step.kind === "confirm" ? t("Vygenerovat obrázek?", "Створити зображення?") : title);

/** A tile with a photo offers to change it; an empty one offers to add one. */
export const tileLabel = (tile: { readonly labels: PhotoLabels; readonly hasPhoto: boolean }) =>
  tile.hasPhoto ? tile.labels.change : tile.labels.add;

const status = {
  picking: () => t("Nahrávám obrázek…", "Завантажую зображення…"),
  generating: () => t("Vytvářím obrázek…", "Створюю зображення…"),
  saving: () => t("Ukládám fotku…", "Зберігаю фото…"),
};

export function photoProgress(step: PhotoStep | { readonly kind: "saving" }) {
  if (step.kind === "generating")
    return { label: status.generating(), generating: true, preview: step.preview };
  return step.kind === "saving" || step.kind === "picking"
    ? { label: status[step.kind](), generating: false, preview: undefined }
    : undefined;
}

export const holdHint = () => t("Podržením přidáte fotku", "Утримуйте, щоб додати фото");
